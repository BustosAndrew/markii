import "server-only";
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { shopperConflict } from "../api";
import { checkoutSessions, db, discounts, type Cart, type DbHandle, type Site } from "../db";
import { getIntegration } from "../integrations";
import { accountForPayment } from "../payments/accounts";
import { cancelPaymentIntent } from "../payments/stripe-charges";
import { everyoneWhoIs, usesBy } from "./discounts";
import { endMembershipSubscription, readDiscountsNote, shopperSubscriptions } from "./membership-billing";
import { REPLACED, type ReplacedCheckouts } from "./replaced-checkouts";

/**
 * One person with several checkouts open on the same limited discount (D99).
 *
 * A use is only recorded once an order exists, and a paid order is never refused,
 * so a "once per customer" code worked in as many checkouts as were opened before
 * the first was paid. **The newest one wins**: the payments of the older ones are
 * called off at Stripe before it opens. Refusing the newest instead would lock
 * out a shopper who gave up on one device and went to another, and waiting for
 * the old one to expire is no protection, because its payment outlives it (D96).
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Limited = { id: number; siteId: number; each: number };

/** Unfinished checkouts, in this person's other carts, that could still be paid with this discount. Oldest first. */
async function openElsewhere(conn: DbHandle, d: Limited, cart: Cart, except: string[] = []) {
  const { ids, emails } = await everyoneWhoIs(conn, d.siteId, cart);
  if (ids.length === 0 && emails.length === 0) return [];
  const s = checkoutSessions;
  return conn
    .select({ id: s.id, provider: s.provider, paymentReference: s.paymentReference, stripeAccountId: s.stripeAccountId, expiresAt: s.expiresAt })
    .from(s)
    .where(
      and(
        eq(s.siteId, d.siteId),
        ne(s.cartId, cart.id),
        or(ids.length ? inArray(s.customerId, ids) : undefined, emails.length ? inArray(sql`lower(${s.email})`, emails) : undefined),
        sql`${s.appliedDiscounts} @> ${JSON.stringify([{ discountId: d.id }])}::jsonb`,
        or(
          // A card can be paid long after its checkout closed, unless it was called off.
          and(eq(s.provider, "stripe"), ne(s.status, "completed"), isNotNull(s.paymentReference), isNull(s.paymentProblemAt), sql`${s.failureReason} is distinct from ${REPLACED}`),
          and(eq(s.provider, "x402"), inArray(s.status, ["requires_payment", "processing"]), gt(s.expiresAt, sql`now()`)),
        ),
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
): Promise<ReplacedCheckouts & { settled: string[] }> {
  const out = { release: [] as string[], closed: [] as string[], settled: [] as string[] };
  const limited = await limitedAmong(db, discountIds);
  if (limited.length === 0) return out;

  const connection = await getIntegration(site.orgId, "stripe");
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
  return out;
}

/**
 * The same question again, inside the transaction that opens the checkout: of two
 * opened at the same moment, neither saw the other above. The lock on the discount
 * lets one through first. Call it before any stock is held or given back, or two
 * of these can deadlock.
 */
export async function assertDiscountsFree(tx: Tx, cart: Cart, discountIds: number[], settled: string[]): Promise<void> {
  const limited = await limitedAmong(tx, discountIds);
  if (limited.length === 0) return;
  await tx.select({ id: discounts.id }).from(discounts).where(inArray(discounts.id, limited.map((d) => d.id))).orderBy(discounts.id).for("no key update");
  for (const d of limited) {
    const others = await openElsewhere(tx, d, cart, settled);
    if ((await usesBy(tx, d, cart)) + others.length + 1 > d.each) throw shopperConflict("discountInUse");
  }
}
