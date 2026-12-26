import "server-only";
import { and, asc, eq, inArray, isNotNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { shopperConflict } from "../api";
import { checkoutSessions, db, discountRedemptions, discounts, type Cart, type DbHandle, type Site } from "../db";
import { getIntegration } from "../integrations";
import { accountForPayment } from "../payments/accounts";
import { cancelPaymentIntent } from "../payments/stripe-charges";
import { everyoneWhoIs, usesBy } from "./discounts";
import {
  endMembershipSubscription,
  readDiscountsNote,
  readMembershipSubscription,
  shopperSubscriptions,
  unpaidSubscriptions,
} from "./membership-billing";
import { couldStillBePaid, pricedWith } from "./payable-checkouts";
import { lockReplaced, releaseReplaced, type ReplacedCheckouts } from "./replaced-checkouts";
import { RESERVATION_TTL_MS } from "./reservations";

/**
 * One person with several checkouts open on the same limited discount (D99).
 *
 * A use is only recorded once an order exists, and a paid order is never refused,
 * so a "once per customer" code worked in as many checkouts as were opened before
 * the first was paid. **The newest one wins**: the payments of the older ones are
 * called off at Stripe before it opens. Refusing the newest instead would lock
 * out a shopper who gave up on one device and went to another, and waiting for
 * the old one to expire is no protection, because its payment outlives it (D96).
 *
 * **A discount's total limit is held the same way, but never against anyone else's
 * open checkout** (D109). Each of those counts as a use while it is open, as it
 * does for stock, and the next shopper is asked to wait. What makes way is this
 * person's own, and any that ran out and could still be paid.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Limited = { id: number; siteId: number; each: number };
type Capped = { id: number; siteId: number; total: number; code: string | null; renewing: boolean };

/** Unfinished checkouts, in this person's other carts, that could still be paid with this discount. Oldest first. */
async function openElsewhere(conn: DbHandle, d: { id: number; siteId: number }, cart: Cart, except: string[] = []) {
  const { ids, emails } = await everyoneWhoIs(conn, d.siteId, cart);
  if (ids.length === 0 && emails.length === 0) return [];
  const s = checkoutSessions;
  return openWith(conn, d, cart, except, or(ids.length ? inArray(s.customerId, ids) : undefined, emails.length ? inArray(sql`lower(${s.email})`, emails) : undefined));
}

/** The same for everybody, or for those `whose` picks out. */
async function openWith(conn: DbHandle, d: { id: number; siteId: number }, cart: Cart, except: string[] = [], whose?: SQL) {
  const s = checkoutSessions;
  return conn
    .select({ id: s.id, provider: s.provider, paymentReference: s.paymentReference, stripeAccountId: s.stripeAccountId, expiresAt: s.expiresAt })
    .from(s)
    .where(
      and(
        eq(s.siteId, d.siteId),
        ne(s.cartId, cart.id),
        whose,
        pricedWith(d.id),
        couldStillBePaid(),
        except.length ? notInArray(s.id, except) : undefined,
      ),
    )
    .orderBy(asc(s.createdAt));
}

const limitedAmong = async (conn: DbHandle, ids: number[]): Promise<Limited[]> =>
  ids.length === 0
    ? []
    : (
        await conn
          .select({ id: discounts.id, siteId: discounts.siteId, each: discounts.usageLimitPerCustomer })
          .from(discounts)
          .where(and(inArray(discounts.id, ids), isNotNull(discounts.usageLimitPerCustomer)))
          .orderBy(discounts.id)
      ).map((d) => ({ ...d, each: d.each! }));

const cappedAmong = async (conn: DbHandle, ids: number[]): Promise<Capped[]> =>
  ids.length === 0
    ? []
    : (
        await conn
          .select({ id: discounts.id, siteId: discounts.siteId, total: discounts.usageLimit, code: discounts.code, renewing: discounts.renewingMemberships })
          .from(discounts)
          .where(and(inArray(discounts.id, ids), isNotNull(discounts.usageLimit)))
          .orderBy(discounts.id)
      ).map((d) => ({ ...d, total: d.total!, renewing: d.renewing !== "none" }));

const usesOf = (conn: DbHandle, id: number) => conn.$count(discountRedemptions, eq(discountRedemptions.discountId, id));

/** What {@link callOffOtherUses} settled, for {@link assertDiscountsFree} to count by. */
export type FreedDiscounts = ReplacedCheckouts & {
  /** Checkouts that no longer count. */
  settled: string[];
  /** By discount: memberships waiting for a first payment that still count toward its total. Only Stripe knows them. */
  memberships: Map<number, number>;
};

/**
 * Makes room for this checkout by calling off as many older ones as it takes.
 * Throws when one of them has been, or may be, paid. `settled` is every checkout
 * dealt with, for {@link assertDiscountsFree}.
 *
 * `keepSubscription`: the unpaid membership this checkout is carrying on with.
 */
export async function callOffOtherUses(
  site: Site,
  cart: Cart,
  discountIds: number[],
  keepSubscription?: string,
): Promise<FreedDiscounts> {
  const out: FreedDiscounts = { release: [], closed: [], settled: [], memberships: new Map() };
  const limited = await limitedAmong(db, discountIds);
  const capped = await cappedAmong(db, discountIds);
  if (limited.length === 0 && capped.length === 0) return out;

  const connection = await getIntegration(site.orgId, "stripe");
  if (limited.length > 0) await makeWayForThem(site, cart, limited, connection, keepSubscription, out);
  for (const d of capped) await makeWayInTotal(cart, d, connection, keepSubscription, out);
  return out;
}

type Connection = Awaited<ReturnType<typeof getIntegration>>;

/** "Once per customer": this person's older checkouts and unpaid memberships. */
async function makeWayForThem(
  site: Site,
  cart: Cart,
  limited: Limited[],
  connection: Connection,
  keepSubscription: string | undefined,
  out: FreedDiscounts,
): Promise<void> {
  const accountId = connection?.config.accountId;
  const { stripeCustomerIds } = await everyoneWhoIs(db, site.id, cart);
  /** Memberships waiting for their first payment are known only to Stripe. */
  const unpaid = accountId
    ? (await Promise.all(stripeCustomerIds.map((id) => shopperSubscriptions(accountId, id))))
        .flatMap((r) => (r.ok ? r.subscriptions : []))
        .filter((s) => s.status === "incomplete" && s.id !== keepSubscription)
        .map((s) => ({ id: s.id, discountIds: readDiscountsNote(s.discounts).map((d) => d.discountId) }))
    : [];
  const ended = new Set<string>();

  for (const d of limited) {
    const memberships = unpaid.filter((s) => !ended.has(s.id) && s.discountIds.includes(d.id));
    const checkouts = await openElsewhere(db, d, cart, out.settled);
    let over = (await usesBy(db, d, cart)) + memberships.length + checkouts.length + 1 - d.each;

    for (const m of memberships) {
      if (over-- <= 0) break;
      if (!(await endMembershipSubscription(accountId!, m.id)).ok) throw shopperConflict("discountInUse");
      ended.add(m.id);
    }
    for (const c of checkouts) {
      if (over-- <= 0) break;
      const live = c.expiresAt > new Date();
      // USDC on its way cannot be called back, and must still become an order.
      if (c.provider !== "stripe") throw shopperConflict("discountInUse");
      const on = accountForPayment(connection, c.stripeAccountId);
      const outcome = on ? await cancelPaymentIntent(on, c.paymentReference!) : "unknown";
      if (outcome === "canceled") {
        out.release.push(c.id);
        out.closed.push(c.id);
      } else if (outcome !== "unknown" || live) {
        throw shopperConflict("discountInUse");
      }
      // An old one Stripe can no longer be asked about must not lock them out for good.
      out.settled.push(c.id);
    }
  }
}

/** The most payments one shopper waits for us to call off. The rest are left for the next. */
const MOST_CALLED_OFF = 60;
const AT_ONCE = 10;

/**
 * The discount's total limit (D109). Throws when the uses left are all spoken for.
 *
 * What is called off is recorded at once, not with the new checkout: if this
 * shopper is refused all the same, the next does not have to do it again.
 *
 * **An automatic discount never stops a sale.** Nobody typed it, so nobody can take
 * it off: it is given once too often instead. The cart has already left it out
 * where other open checkouts hold the last of it.
 */
async function makeWayInTotal(
  cart: Cart,
  d: Capped,
  connection: Connection,
  keepSubscription: string | undefined,
  out: FreedDiscounts,
): Promise<void> {
  const now = new Date();
  const accountId = connection?.config.accountId;
  const listed = d.renewing && accountId ? await unpaidSubscriptions(accountId) : null;
  const memberships = (listed?.ok ? listed.subscriptions : []).filter(
    (s) => s.id !== keepSubscription && readDiscountsNote(s.discounts).some((n) => n.discountId === d.id),
  );
  const open = await openWith(db, d, cart, out.settled);
  const own = new Set((await openElsewhere(db, d, cart, out.settled)).map((c) => c.id));
  let over = (await usesOf(db, d.id)) + memberships.length + open.length + 1 - d.total;

  const ranOut = open.filter((c) => !own.has(c.id) && c.expiresAt <= now);
  const spare = [...open.filter((c) => own.has(c.id)), ...ranOut].filter((c) => c.provider === "stripe");
  const left = memberships.filter((s) => s.createdAt.getTime() <= now.getTime() - RESERVATION_TTL_MS);
  let standing = memberships.length;

  // Nothing is called off for a checkout that would be refused anyway.
  if (over > 0 && over <= spare.length + left.length) {
    for (const m of left) {
      if (over <= 0) break;
      // Asked again: it may have been paid since the list was made, and a member must not lose that.
      const is = await readMembershipSubscription(accountId!, m.id);
      if (!is.ok || is.subscription.status !== "incomplete") continue;
      if (!(await endMembershipSubscription(accountId!, m.id)).ok) continue;
      standing--;
      over--;
    }
    const closed: string[] = [];
    for (let i = 0; over > 0 && i < Math.min(spare.length, MOST_CALLED_OFF); ) {
      const batch = spare.slice(i, i + Math.min(AT_ONCE, over));
      i += batch.length;
      const outcomes = await Promise.all(
        batch.map((c) => {
          const on = accountForPayment(connection, c.stripeAccountId);
          return on ? cancelPaymentIntent(on, c.paymentReference!) : ("unknown" as const);
        }),
      );
      batch.forEach((c, n) => {
        if (outcomes[n] === "canceled") closed.push(c.id);
        // An old one Stripe can no longer be asked about must not use up the discount for good.
        else if (outcomes[n] !== "unknown" || c.expiresAt > now) return;
        out.settled.push(c.id);
        over--;
      });
    }
    if (closed.length > 0) {
      await db.transaction(async (tx) => {
        await lockReplaced(tx, closed);
        await releaseReplaced(tx, { release: closed, closed });
      });
    }
  }

  if (over > 0) {
    if (d.code !== null) throw shopperConflict("discountLimitHeld");
    out.settled.push(...open.map((c) => c.id));
    standing = 0;
  }
  out.memberships.set(d.id, standing);
}

/**
 * The same question again, inside the transaction that opens the checkout: of two
 * opened at the same moment, neither saw the other above. The lock on the discount
 * lets one through first. Call it before any stock is held or given back, or two
 * of these can deadlock.
 */
export async function assertDiscountsFree(tx: Tx, cart: Cart, discountIds: number[], freed: FreedDiscounts): Promise<void> {
  const { settled } = freed;
  const limited = await limitedAmong(tx, discountIds);
  const capped = await cappedAmong(tx, discountIds);
  const ids = [...new Set([...limited, ...capped].map((d) => d.id))];
  if (ids.length === 0) return;
  await tx.select({ id: discounts.id }).from(discounts).where(inArray(discounts.id, ids)).orderBy(discounts.id).for("no key update");
  for (const d of limited) {
    const others = await openElsewhere(tx, d, cart, settled);
    if ((await usesBy(tx, d, cart)) + others.length + 1 > d.each) throw shopperConflict("discountInUse");
  }
  for (const d of capped) {
    // Before the uses, so one paid for in between is counted twice rather than not at all.
    const others = (await openWith(tx, d, cart, settled)).length + (freed.memberships.get(d.id) ?? 0);
    const used = await usesOf(tx, d.id);
    if (used + others + 1 > d.total && (d.code !== null || used < d.total)) throw shopperConflict("discountLimitHeld");
  }
}
