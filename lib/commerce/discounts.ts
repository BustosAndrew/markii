import { and, count, countDistinct, eq, gt, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import {
  checkoutSessions,
  collections,
  customers,
  db,
  discountRedemptions,
  discounts,
  orders,
  type Discount,
} from "../db";
import { chargeStep, roundToCharge } from "@markii/renderer/money";
import { spreadDiscounts } from "./allocation";
import { membersAmong } from "./collection-queries";
import { couldStillBePaid, pricedWith } from "./payable-checkouts";

/**
 * Discount evaluation (§18.5).
 *
 * Every amount here is derived from the catalog and the stored discount, never
 * from a request body — the §18.4 rule that a client-supplied amount is never
 * trusted applies most sharply to the field whose whole job is reducing what
 * someone pays.
 *
 * The engine is deliberately **explaining** rather than merely arithmetic: a
 * rejected code returns *why* it was rejected. "Invalid code" for an expired
 * one, a below-minimum cart, and a typo are three different problems, and only
 * one of them is the shopper's fault.
 */

/** Why a code did not apply. The shopper sees this, so it has to be true and useful. */
export type DiscountRejection =
  | { code: "not_found"; message: string }
  | { code: "disabled"; message: string }
  | { code: "not_started"; message: string; startsAt: string }
  | { code: "expired"; message: string; endsAt: string }
  | { code: "wrong_currency"; message: string; currency: string }
  | { code: "below_minimum"; message: string; minimumSubtotalMinor: number; subtotalMinor: number }
  | { code: "usage_limit_reached"; message: string }
  | { code: "usage_limit_held"; message: string }
  | { code: "customer_limit_reached"; message: string }
  | { code: "not_eligible"; message: string }
  | { code: "no_matching_items"; message: string }
  | { code: "does_not_combine"; message: string }
  | { code: "not_on_renewing"; message: string }
  | { code: "renewing_not_free"; message: string };

export type AppliedDiscount = {
  discountId: number;
  code: string | null;
  title: string;
  type: Discount["type"];
  /** What it takes off the subtotal. Zero for `free_shipping`, which acts on shipping. */
  amountMinor: number;
  /** True when this discount makes shipping free rather than reducing the subtotal. */
  freeShipping: boolean;
  /** On a membership that renews: only the first payment, or every one. */
  renewingMemberships: Discount["renewingMemberships"];
};

export type DiscountEvaluation = {
  applied: AppliedDiscount[];
  rejected: { code: string; reason: DiscountRejection }[];
  totalDiscountMinor: number;
  /** `totalDiscountMinor` by line, in the order the lines were given: a discount on one product comes off that product. */
  lineDiscountsMinor: number[];
  freeShipping: boolean;
};

/** `active` is the only status that can apply. The rest explain themselves. */
export function statusOf(d: Discount, now = new Date()): "active" | "scheduled" | "expired" | "disabled" {
  if (!d.enabled) return "disabled";
  if (d.startsAt && d.startsAt > now) return "scheduled";
  if (d.endsAt && d.endsAt < now) return "expired";
  return "active";
}

/** How many times a discount has been used. Derived — see the schema comment. */
export async function usedCount(discountId: number): Promise<number> {
  const [row] = await db
    .select({ c: count() })
    .from(discountRedemptions)
    .where(eq(discountRedemptions.discountId, discountId));
  return Number(row?.c ?? 0);
}

/** Who is buying, as far as anyone knows yet: an account, an email address, both or neither. */
export type Buyer = { customerId: number | null; email: string | null };

/**
 * How many times one person has used a discount (D99): the only answer to "once
 * per customer", for a cart and for a free order alike.
 *
 * Most shoppers never sign in, so a person is their account **or** their email
 * address, whichever way round they used them: a guest who joins afterwards, and
 * a member who checks out signed out, are each still one customer. Nobody known
 * counts as no uses; checkout asks for an address before that can matter.
 */
export async function usesBy(
  conn: Pick<typeof db, "select">,
  d: { id: number; siteId: number },
  who: Buyer,
): Promise<number> {
  const { ids, emails } = await everyoneWhoIs(conn, d.siteId, who);
  if (ids.length === 0 && emails.length === 0) return 0;
  const [row] = await conn
    .select({ c: count() })
    .from(discountRedemptions)
    .leftJoin(orders, eq(orders.id, discountRedemptions.orderId))
    .where(
      and(
        eq(discountRedemptions.discountId, d.id),
        or(
          ids.length ? inArray(discountRedemptions.customerId, ids) : undefined,
          emails.length ? inArray(sql`lower(${orders.email})`, emails) : undefined,
        ),
      ),
    );
  return Number(row?.c ?? 0);
}

/**
 * Other people's open checkouts with this discount, one per cart (D109).
 *
 * Each may still become a use, so a discount with a total limit counts them, as
 * stock does. Only while they are open: an abandoned one would otherwise keep a
 * discount from everybody for good. What an expired one could still do is settled
 * when a checkout opens (`discount-holds.ts`).
 */
export async function heldByOthers(
  conn: Pick<typeof db, "select">,
  d: { id: number; siteId: number },
  who: Buyer,
  cartId?: number,
): Promise<number> {
  const s = checkoutSessions;
  const { ids, emails } = await everyoneWhoIs(conn, d.siteId, who);
  const [row] = await conn
    .select({ c: countDistinct(s.cartId) })
    .from(s)
    .where(
      and(
        eq(s.siteId, d.siteId),
        gt(s.expiresAt, sql`now()`),
        cartId === undefined ? undefined : ne(s.cartId, cartId),
        ids.length ? or(isNull(s.customerId), notInArray(s.customerId, ids)) : undefined,
        emails.length ? or(isNull(s.email), notInArray(sql`lower(${s.email})`, emails)) : undefined,
        pricedWith(d.id),
        couldStillBePaid(),
      ),
    );
  return Number(row?.c ?? 0);
}

/** The accounts and the addresses, lower-cased, that are one buyer on a store. */
export async function everyoneWhoIs(
  conn: Pick<typeof db, "select">,
  siteId: number,
  who: Buyer,
): Promise<{ ids: number[]; emails: string[]; stripeCustomerIds: string[] }> {
  const typed = who.email?.trim().toLowerCase() || null;
  if (who.customerId === null && typed === null) return { ids: [], emails: [], stripeCustomerIds: [] };

  const people = await conn
    .select({ id: customers.id, email: customers.email, stripeCustomerId: customers.stripeCustomerId })
    .from(customers)
    .where(
      and(
        eq(customers.siteId, siteId),
        or(who.customerId === null ? undefined : eq(customers.id, who.customerId), typed === null ? undefined : eq(customers.email, typed)),
      ),
    );
  return {
    ids: [...new Set([who.customerId, ...people.map((p) => p.id)].filter((id) => id !== null))],
    emails: [...new Set([typed, ...people.map((p) => p.email.toLowerCase())].filter((e) => e !== null))],
    stripeCustomerIds: people.flatMap((p) => p.stripeCustomerId ?? []),
  };
}

/** Whether any discount on a store, or any of `ids`, is limited per customer: only then does it matter who is buying. */
export async function limitedPerCustomer(siteId: number, ids?: number[]): Promise<boolean> {
  if (ids?.length === 0) return false;
  const [row] = await db
    .select({ id: discounts.id })
    .from(discounts)
    .where(and(eq(discounts.siteId, siteId), isNotNull(discounts.usageLimitPerCustomer), ids ? inArray(discounts.id, ids) : undefined))
    .limit(1);
  return row !== undefined;
}

/** Whether a store has a discount that could make a membership's first payment free, which one person gets once. */
export async function mayStartFree(siteId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: discounts.id })
    .from(discounts)
    .where(and(eq(discounts.siteId, siteId), eq(discounts.enabled, true), eq(discounts.renewingMemberships, "first")))
    .limit(1);
  return row !== undefined;
}

/** Counts for a batch of discounts, so a list route is one query rather than N. */
export async function usedCounts(discountIds: number[]): Promise<Map<number, number>> {
  if (discountIds.length === 0) return new Map();
  const rows = await db
    .select({ id: discountRedemptions.discountId, c: count() })
    .from(discountRedemptions)
    .where(inArray(discountRedemptions.discountId, discountIds))
    .groupBy(discountRedemptions.discountId);
  return new Map(rows.map((r) => [r.id, Number(r.c)]));
}

export type PricedLineLite = {
  productId: number;
  lineTotalMinor: number;
  /** A renewing membership, which only a discount the merchant allowed on them applies to. */
  renews: boolean;
};

/**
 * The portion of a cart a discount applies to.
 *
 * An order-scoped discount sees the whole subtotal; a product- or
 * collection-scoped one sees only its own lines. Applying a percentage to the
 * wrong base is the difference between 20% off one item and 20% off the cart.
 */
async function applicableBase(
  d: Discount,
  lines: PricedLineLite[],
  cartId?: number,
): Promise<{ baseMinor: number; matched: boolean; applies: boolean[] }> {
  let productIds: Set<number>;
  if (d.appliesToScope === "order") {
    productIds = new Set(lines.map((l) => l.productId));
  } else if (d.appliesToScope === "products") {
    productIds = new Set(d.appliesToIds);
  } else {
    // Collection-scoped: resolve membership now rather than storing product ids,
    // so adding a product to a collection extends the sale automatically, and so
    // does one that starts to match a rule-based collection.
    const list = d.appliesToIds.length
      ? await db
          .select()
          .from(collections)
          .where(and(eq(collections.siteId, d.siteId), inArray(collections.id, d.appliesToIds)))
      : [];
    const members = await membersAmong(list, lines.map((l) => l.productId), cartId);
    productIds = new Set([...members.values()].flatMap((ids) => [...ids]));
  }

  const applies = lines.map((l) => productIds.has(l.productId) && (!l.renews || d.renewingMemberships !== "none"));
  const baseMinor = lines.reduce((s, l, i) => s + (applies[i] ? l.lineTotalMinor : 0), 0);
  return { baseMinor, matched: baseMinor > 0, applies };
}

/** What a discount takes off its applicable base. Integer, half-up, never a float, and an amount that can be charged (D136). */
export function amountOf(d: Discount, baseMinor: number, currency: string): number {
  if (d.type === "free_shipping") return 0;
  if (d.type === "percentage") {
    return roundToCharge(Math.floor((baseMinor * (d.percentageBps ?? 0) + 5000) / 10000), currency);
  }
  // A fixed discount never exceeds what it applies to — a £20 code on a £5 cart
  // takes off £5, not £20, and certainly never turns the order negative.
  return Math.min(d.valueMinor ?? 0, baseMinor);
}

/** Looks up a code on a store. Case-insensitive: codes are stored upper-cased. */
export async function findByCode(siteId: number, code: string): Promise<Discount | null> {
  const [row] = await db
    .select()
    .from(discounts)
    .where(and(eq(discounts.siteId, siteId), eq(discounts.code, code.trim().toUpperCase())))
    .limit(1);
  return row ?? null;
}

/** Automatic discounts on a store — applied without the shopper typing anything. */
export async function automaticFor(siteId: number): Promise<Discount[]> {
  return db
    .select()
    .from(discounts)
    .where(and(eq(discounts.siteId, siteId), isNull(discounts.code), eq(discounts.enabled, true)));
}

/** Every check that does not depend on what else is already applied. */
async function eligibility(
  d: Discount,
  ctx: { subtotalMinor: number; currency: string; customerId: number | null; email: string | null; lines: PricedLineLite[]; now: Date; cartId?: number },
): Promise<{ ok: true; baseMinor: number; applies: boolean[] } | { ok: false; reason: DiscountRejection }> {
  const status = statusOf(d, ctx.now);
  if (status === "disabled") {
    return { ok: false, reason: { code: "disabled", message: "This code is no longer active." } };
  }
  if (status === "scheduled") {
    return {
      ok: false,
      reason: {
        code: "not_started",
        message: `This code is not active yet.`,
        startsAt: d.startsAt!.toISOString(),
      },
    };
  }
  if (status === "expired") {
    return {
      ok: false,
      reason: {
        code: "expired",
        message: "This code has expired.",
        endsAt: d.endsAt!.toISOString(),
      },
    };
  }

  // Only one that names an amount is tied to a currency. 10% off is 10% off anywhere (D122).
  const inAmounts = d.type === "fixed" || d.minimumSubtotalMinor != null;
  if (inAmounts && d.currency.toUpperCase() !== ctx.currency.toUpperCase()) {
    return {
      ok: false,
      reason: { code: "wrong_currency", message: "This code is for prices in another currency.", currency: d.currency },
    };
  }

  if (d.minimumSubtotalMinor != null && ctx.subtotalMinor < d.minimumSubtotalMinor) {
    return {
      ok: false,
      reason: {
        code: "below_minimum",
        // Says what is needed, not just that something is wrong.
        message: "This cart is below the minimum for this code.",
        minimumSubtotalMinor: d.minimumSubtotalMinor,
        subtotalMinor: ctx.subtotalMinor,
      },
    };
  }

  if (d.customerEligibility === "specific") {
    if (ctx.customerId == null || !d.eligibleCustomerIds.includes(ctx.customerId)) {
      return {
        ok: false,
        reason: { code: "not_eligible", message: "This code is not available on this account." },
      };
    }
  }

  if (d.usageLimit != null) {
    // In this order: one paid for in between is then counted twice, never missed.
    const held = await heldByOthers(db, d, ctx, ctx.cartId);
    const used = await usedCount(d.id);
    if (used >= d.usageLimit) {
      return {
        ok: false,
        reason: { code: "usage_limit_reached", message: "This code has been fully redeemed." },
      };
    }
    if (used + held >= d.usageLimit) {
      return {
        ok: false,
        reason: {
          code: "usage_limit_held",
          message: "Other shoppers are checking out with the last uses of this discount. Try again in a few minutes.",
        },
      };
    }
  }
  if (d.usageLimitPerCustomer != null) {
    if ((await usesBy(db, d, ctx)) >= d.usageLimitPerCustomer) {
      return {
        ok: false,
        reason: {
          code: "customer_limit_reached",
          message: "You have already used this code the maximum number of times.",
        },
      };
    }
  }

  const { baseMinor, matched, applies } = await applicableBase(d, ctx.lines, ctx.cartId);
  if (!matched && d.type !== "free_shipping" && d.renewingMemberships === "none" && ctx.lines.some((l) => l.renews)) {
    return {
      ok: false,
      reason: { code: "not_on_renewing", message: "This code cannot be used on a membership that renews." },
    };
  }
  if (!matched && d.type !== "free_shipping") {
    return {
      ok: false,
      reason: {
        code: "no_matching_items",
        message: "This code does not apply to anything in your cart.",
      },
    };
  }

  return { ok: true, baseMinor, applies };
}

/** Which `combinesWith` flag governs a discount of this shape. */
function kindOf(d: Discount): "product" | "order" | "shipping" {
  if (d.type === "free_shipping") return "shipping";
  return d.appliesToScope === "order" ? "order" : "product";
}

/**
 * Evaluates the codes on a cart plus any automatic discounts.
 *
 * **Stacking is opt-in on both sides.** A second discount only joins the first
 * if *both* say they combine with the other's kind. Defaulting to combinable is
 * how a store wakes up having sold everything at 70% off, so a discount that has
 * not been told it stacks does not.
 */
export async function evaluateDiscounts(input: {
  siteId: number;
  codes: string[];
  lines: PricedLineLite[];
  subtotalMinor: number;
  /** What the amounts are in. */
  currency: string;
  customerId: number | null;
  /** What someone who is not signed in is recognised by. */
  email?: string | null;
  /** The cart being priced, if there is one, so its own held stock is not counted against it. */
  cartId?: number;
  now?: Date;
}): Promise<DiscountEvaluation> {
  const now = input.now ?? new Date();
  const applied: AppliedDiscount[] = [];
  const spread: { amountMinor: number; applies: boolean[] }[] = [];
  const rejected: { code: string; reason: DiscountRejection }[] = [];

  const candidates: { entered: string; discount: Discount }[] = [];
  for (const raw of input.codes) {
    const code = raw.trim().toUpperCase();
    const found = await findByCode(input.siteId, code);
    if (!found) {
      rejected.push({
        code,
        reason: { code: "not_found", message: "That code was not recognised." },
      });
      continue;
    }
    candidates.push({ entered: code, discount: found });
  }

  // Automatic discounts are evaluated after codes: a shopper who typed something
  // should see their own code considered first when the two cannot combine.
  for (const d of await automaticFor(input.siteId)) {
    candidates.push({ entered: d.title, discount: d });
  }

  for (const { entered, discount } of candidates) {
    const verdict = await eligibility(discount, {
      subtotalMinor: input.subtotalMinor,
      currency: input.currency,
      customerId: input.customerId,
      email: input.email ?? null,
      lines: input.lines,
      now,
      cartId: input.cartId,
    });
    if (!verdict.ok) {
      if (discount.code) rejected.push({ code: entered, reason: verdict.reason });
      continue;
    }

    if (applied.length > 0) {
      const incoming = kindOf(discount);
      const combinable = applied.every((a) => {
        const existing = candidates.find((c) => c.discount.id === a.discountId)!.discount;
        const existingKind = kindOf(existing);
        const existingAllows =
          incoming === "product"
            ? existing.combinesWithProduct
            : incoming === "order"
              ? existing.combinesWithOrder
              : existing.combinesWithShipping;
        const incomingAllows =
          existingKind === "product"
            ? discount.combinesWithProduct
            : existingKind === "order"
              ? discount.combinesWithOrder
              : discount.combinesWithShipping;
        return existingAllows && incomingAllows;
      });
      if (!combinable) {
        if (discount.code) {
          rejected.push({
            code: entered,
            reason: {
              code: "does_not_combine",
              message: "This code cannot be combined with the discount already on your cart.",
            },
          });
        }
        continue;
      }
    }

    const amountMinor = amountOf(discount, verdict.baseMinor, input.currency);
    if (amountMinor > 0 && input.lines.some((l) => l.renews)) {
      const all = [...applied, { discountId: discount.id, amountMinor, renewingMemberships: discount.renewingMemberships }];
      const reason = await freeMembershipRefusal(all, input);
      if (reason) {
        if (discount.code) rejected.push({ code: entered, reason });
        continue;
      }
    }

    spread.push({ amountMinor, applies: verdict.applies });
    applied.push({
      discountId: discount.id,
      code: discount.code,
      title: discount.title,
      type: discount.type,
      amountMinor,
      freeShipping: discount.type === "free_shipping",
      renewingMemberships: discount.renewingMemberships,
    });
  }

  const totalDiscountMinor = applied.reduce((s, a) => s + a.amountMinor, 0);
  return {
    applied,
    rejected,
    // Belt and braces: even with stacking, a discount can never exceed the cart.
    totalDiscountMinor: Math.min(totalDiscountMinor, input.subtotalMinor),
    lineDiscountsMinor: spreadDiscounts(spread, input.lines.map((l) => l.lineTotalMinor), chargeStep(input.currency)),
    freeShipping: applied.some((a) => a.freeShipping),
  };
}

/**
 * What stops a renewing membership from being free with these discounts, or null.
 *
 * A free **first** payment is allowed (D114): the shopper's card is saved before
 * the membership starts. Two things are not. Every payment free, which is no
 * renewing membership at all. And the same person starting free with one discount
 * twice, or cancelling and joining again each month would never cost anything. That
 * holds whatever the discount's own limits say; another discount can win them back.
 */
async function freeMembershipRefusal(
  all: Pick<AppliedDiscount, "discountId" | "amountMinor" | "renewingMemberships">[],
  cart: { siteId: number; subtotalMinor: number; customerId: number | null; email?: string | null },
): Promise<DiscountRejection | null> {
  const first = all.filter((d) => d.renewingMemberships === "first" && d.amountMinor > 0);
  const sum = (of: typeof all) => of.reduce((s, d) => s + d.amountMinor, 0);
  if (sum(all.filter((d) => d.renewingMemberships === "every")) >= cart.subtotalMinor) {
    return { code: "renewing_not_free", message: "This code would make every payment free, so it cannot be used on a membership that renews." };
  }
  if (sum(all) < cart.subtotalMinor) return null;
  const who = { customerId: cart.customerId, email: cart.email ?? null };
  for (const d of first) {
    if ((await usesBy(db, { id: d.discountId, siteId: cart.siteId }, who)) > 0) {
      return { code: "customer_limit_reached", message: "You have already used this code the maximum number of times." };
    }
  }
  return null;
}

/**
 * Records that a discount was used on an order.
 *
 * Idempotent by the unique key on `(discountId, orderId)`: the completion path
 * is retried by webhooks and agents, and burning a single-use code twice would
 * lock out the next customer.
 */
export async function recordRedemptions(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: {
    orderId: number;
    customerId: number | null;
    applied: { discountId: number; amountMinor: number }[];
  },
): Promise<void> {
  for (const a of input.applied) {
    await tx
      .insert(discountRedemptions)
      .values({
        discountId: a.discountId,
        orderId: input.orderId,
        customerId: input.customerId,
        amountMinor: a.amountMinor,
      })
      .onConflictDoNothing({
        target: [discountRedemptions.discountId, discountRedemptions.orderId],
      });
  }
}

/**
 * The same for a renewing membership, which has no order: once, when its first
 * payment arrives. The ids come back from Stripe, where the merchant can edit
 * them, so only this store's own discounts are recorded.
 */
export async function recordMembershipRedemptions(
  tx: Pick<typeof db, "select" | "insert">,
  input: {
    siteId: number;
    customerId: number;
    subscriptionId: string;
    applied: { discountId: number; amountMinor: number }[];
  },
): Promise<void> {
  if (input.applied.length === 0) return;
  const own = await tx
    .select({ id: discounts.id })
    .from(discounts)
    .where(and(eq(discounts.siteId, input.siteId), inArray(discounts.id, input.applied.map((a) => a.discountId))));
  const rows = input.applied.filter((a) => own.some((o) => o.id === a.discountId));
  if (rows.length === 0) return;
  await tx
    .insert(discountRedemptions)
    .values(
      rows.map((a) => ({
        discountId: a.discountId,
        customerId: input.customerId,
        stripeSubscriptionId: input.subscriptionId,
        amountMinor: a.amountMinor,
      })),
    )
    .onConflictDoNothing({
      target: [discountRedemptions.discountId, discountRedemptions.stripeSubscriptionId],
    });
}
