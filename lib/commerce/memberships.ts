import "server-only";

import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { conflict, shopperConflict } from "../api";
import {
  blogPosts,
  customerMemberships,
  customers,
  db,
  membershipTiers,
  orderEvents,
  orderLines,
  products,
  siteDocuments,
  sites,
  type DbHandle,
} from "../db";
import { endsAtAfterRefund, grantsIn, type MembershipGrant } from "./membership-grants";

/**
 * Membership gating (§18.9).
 *
 * A tier is an entitlement a store sells. A product may **require** one (only
 * members may view or buy it) and/or **grant** one (buying it confers the tier).
 *
 * Two rules shape everything here:
 *
 * 1. **Status is derived, never stored.** Nothing in this deployment schedules
 *    jobs, so a written `"expired"` would depend on a sweeper that does not
 *    exist — memberships would keep granting access after they lapsed. Every
 *    answer is computed from `startsAt` / `endsAt` / `revokedAt` at read time.
 * 2. **The gate resolves through the `customers` row, never the auth user.**
 *    D32 mitigation 1: staff and shoppers share one Supabase project, so
 *    "signed in" is not "entitled". Access requires a customer record *of this
 *    store* holding an active membership.
 */

export type MembershipStatus = "active" | "scheduled" | "expired" | "revoked";

export type MembershipRow = {
  startsAt: Date;
  /** The end of what has been paid for. When access stops is `accessEndsAt`. */
  endsAt: Date | null;
  revokedAt: Date | null;
  stripeSubscriptionId: string | null;
  renewalCanceledAt: Date | null;
  renewalFailedAt: Date | null;
  /** The tier's. */
  graceDays: number;
};

/** Everything a membership's status is worked out from. The query must join `membershipTiers`. */
export const membershipColumns = {
  startsAt: customerMemberships.startsAt,
  endsAt: customerMemberships.endsAt,
  revokedAt: customerMemberships.revokedAt,
  stripeSubscriptionId: customerMemberships.stripeSubscriptionId,
  renewalCanceledAt: customerMemberships.renewalCanceledAt,
  renewalFailedAt: customerMemberships.renewalFailedAt,
  graceDays: membershipTiers.graceDays,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When access really stops (D74). Null never stops.
 *
 * For a membership that is still renewing, that is after the paid period, not at
 * its end:
 *
 * - **a day while the charge is on its way.** Stripe bills about an hour after a
 *   period ends, so without it every paying member was locked out for that hour;
 * - **the tier's grace days while a payment is owed**, which the merchant sets.
 *
 * A renewal that was stopped has nothing left to wait for, so it ends with the
 * period. Bounded either way, so a subscription Stripe forgot never means access
 * for good.
 */
export function accessEndsAt(row: MembershipRow): Date | null {
  if (row.endsAt === null) return null;
  if (row.stripeSubscriptionId === null || row.renewalCanceledAt !== null) return row.endsAt;
  const days = row.renewalFailedAt !== null ? row.graceDays : Math.max(1, row.graceDays);
  return new Date(row.endsAt.getTime() + days * DAY_MS);
}

/**
 * The effective status of one membership, at a moment.
 *
 * Order matters: a revoked membership is revoked even if its period is still
 * running, because the merchant's decision outranks the clock. `scheduled` is
 * reported rather than folded into `expired` — "not yet" and "no longer" send a
 * shopper to different places.
 */
export function membershipStatus(row: MembershipRow, now: Date = new Date()): MembershipStatus {
  if (row.revokedAt !== null && row.revokedAt <= now) return "revoked";
  if (row.startsAt > now) return "scheduled";
  const ends = accessEndsAt(row);
  if (ends !== null && ends <= now) return "expired";
  return "active";
}

export function isMembershipActive(row: MembershipRow, now: Date = new Date()): boolean {
  return membershipStatus(row, now) === "active";
}

/**
 * Extend a membership from whichever is later: now, or its current expiry.
 *
 * Renewing early must not cost the member the time they already paid for, and
 * renewing after a lapse must not back-date the new period into the gap — the
 * first is theft, the second grants access for days already missed.
 * A null `days` means no expiry, and a lifetime grant is never shortened back
 * into a finite one by a later purchase.
 */
export function extendedEndsAt(
  current: { endsAt: Date | null; revokedAt: Date | null } | null,
  days: number | null,
  now: Date = new Date(),
): Date | null {
  if (days === null) return null;
  // An existing lifetime membership outranks any finite extension.
  if (current && current.revokedAt === null && current.endsAt === null) return null;

  const base =
    current && current.revokedAt === null && current.endsAt !== null && current.endsAt > now
      ? current.endsAt
      : now;

  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

/** The tier ids this customer currently holds an active membership in. */
export async function activeTierIds(
  customerId: number,
  handle: DbHandle = db,
  now: Date = new Date(),
): Promise<Set<number>> {
  const rows = await handle
    .select({ tierId: customerMemberships.tierId, ...membershipColumns })
    .from(customerMemberships)
    .innerJoin(membershipTiers, eq(membershipTiers.id, customerMemberships.tierId))
    .where(eq(customerMemberships.customerId, customerId));

  return new Set(rows.filter((r) => isMembershipActive(r, now)).map((r) => r.tierId));
}

export type GateSubject = { requiresTierId: number | null };

/**
 * Whether this viewer may see and buy a product.
 *
 * `customerId: null` is an anonymous shopper — refused for anything gated. That
 * is the whole point: before shopper accounts existed there was no one to check,
 * which is why gating could not be enforced at all.
 */
export async function canAccess(
  product: GateSubject,
  customerId: number | null,
  handle: DbHandle = db,
  now: Date = new Date(),
): Promise<boolean> {
  if (product.requiresTierId === null) return true;
  if (customerId === null) return false;
  const tiers = await activeTierIds(customerId, handle, now);
  return tiers.has(product.requiresTierId);
}

/**
 * Refuse a gated product the viewer does not hold the tier for.
 *
 * A `409` with the tier named, not a bare 403: the shopper's next step is to buy
 * the membership, and a refusal that does not say which one is unactionable.
 */
export async function assertAccess(
  product: GateSubject,
  customerId: number | null,
  handle: DbHandle = db,
): Promise<void> {
  if (await canAccess(product, customerId, handle)) return;

  const tier = product.requiresTierId
    ? (
        await handle
          .select({ name: membershipTiers.name })
          .from(membershipTiers)
          .where(eq(membershipTiers.id, product.requiresTierId))
          .limit(1)
      )[0]
    : undefined;

  throw tier ? shopperConflict("membersOnlyTier", { tier: tier.name }) : shopperConflict("membersOnly");
}

/**
 * Filter a product list to what this viewer may access.
 *
 * One query for the whole list rather than one per product — a category page
 * with fifty products would otherwise issue fifty membership lookups.
 */
export async function accessibleProducts<T extends GateSubject>(
  products: T[],
  customerId: number | null,
  handle: DbHandle = db,
  now: Date = new Date(),
): Promise<T[]> {
  const gated = products.filter((p) => p.requiresTierId !== null);
  if (gated.length === 0) return products;
  if (customerId === null) return products.filter((p) => p.requiresTierId === null);

  const tiers = await activeTierIds(customerId, handle, now);
  return products.filter((p) => p.requiresTierId === null || tiers.has(p.requiresTierId));
}

/**
 * Refuse a cart containing anything the shopper may not access.
 *
 * Add-on product ids are checked alongside the line's own product: an add-on is
 * a product, so a members-only add-on attached to an open product would
 * otherwise be a way through the gate.
 */
export async function assertCartAccess(
  siteId: number,
  lines: { productId: number; addOns?: { productId: number }[] }[],
  customerId: number | null,
  handle: DbHandle = db,
): Promise<void> {
  const ids = [
    ...new Set(lines.flatMap((l) => [l.productId, ...(l.addOns ?? []).map((a) => a.productId)])),
  ];
  if (ids.length === 0) return;

  const gated = await handle
    .select({ id: products.id, name: products.name, requiresTierId: products.requiresTierId })
    .from(products)
    .where(and(inArray(products.id, ids), eq(products.siteId, siteId), isNotNull(products.requiresTierId)));

  if (gated.length === 0) return;

  const tiers = customerId === null ? new Set<number>() : await activeTierIds(customerId, handle);
  const blocked = gated.filter((p) => !tiers.has(p.requiresTierId as number));
  if (blocked.length === 0) return;

  throw shopperConflict(blocked.length === 1 ? "membershipInactiveOne" : "membershipInactiveMany", {
    products: blocked.map((p) => `"${p.name}"`).join(", "),
  });
}

/**
 * A recurring membership in the cart, if there is one.
 *
 * **A subscription cannot share a basket, and this is what enforces it.** Stripe
 * settles a subscription through its own invoice, not through the one-off
 * PaymentIntent the rest of checkout uses, so a cart holding both would need two
 * payments for one basket: two authorisations on the shopper's card, two things
 * that can fail independently, and a half-paid order if one does. Quantity is
 * capped for the same reason — two of one membership is one membership billed
 * twice.
 *
 * Refusing is not a limitation being papered over; it is the only version of
 * this that cannot half-succeed. The shopper is told to check out separately.
 */
export async function recurringMembershipInCart(
  siteId: number,
  lines: { productId: number; quantity: number }[],
  handle: DbHandle = db,
): Promise<{
  productId: number;
  name: string;
  tierId: number;
  interval: "month" | "year";
} | null> {
  const ids = [...new Set(lines.map((l) => l.productId))];
  if (ids.length === 0) return null;

  const recurring = await handle
    .select({
      id: products.id,
      name: products.name,
      tierId: products.grantsTierId,
      interval: products.grantsRenewalInterval,
    })
    .from(products)
    .where(
      and(
        inArray(products.id, ids),
        eq(products.siteId, siteId),
        ne(products.grantsRenewalInterval, "none"),
      ),
    );

  if (recurring.length === 0) return null;

  if (recurring.length > 1) {
    throw shopperConflict("oneSubscriptionOnly");
  }

  const sub = recurring[0];
  const otherLines = lines.filter((l) => l.productId !== sub.id);
  if (otherLines.length > 0) {
    throw shopperConflict("subscriptionAlone", { product: sub.name });
  }

  /** Over every line: two options of one membership are two lines, and only one could be charged. */
  const quantity = lines.reduce((n, l) => n + l.quantity, 0);
  if (quantity > 1) {
    throw shopperConflict("subscriptionQuantity", { product: sub.name, quantity });
  }

  return {
    productId: sub.id,
    name: sub.name,
    tierId: sub.tierId as number,
    interval: sub.interval as "month" | "year",
  };
}

/**
 * Extend a membership that a Stripe subscription just renewed (§18.9).
 *
 * Called from the Connect `invoice.paid` webhook, which is the **only** thing
 * that grants recurring access — never subscription creation, because a
 * subscription exists before its first invoice is paid.
 *
 * Idempotent on the invoice: Stripe redelivers for three days, and a second
 * delivery must not extend a member by another period for one payment. The
 * caller passes the invoice id and this refuses a repeat.
 */
export async function extendRenewedMembership(
  handle: DbHandle,
  input: {
    subscriptionId: string;
    /** Days of access this payment buys, from `intervalDays`. */
    days: number;
    /** Stripe's invoice id — the idempotency key. */
    invoiceId: string;
    /** When this invoice was for nothing: the end of the period it covers (D116). */
    freeUntil?: Date | null;
  },
  now: Date = new Date(),
): Promise<
  | {
      ok: true;
      membershipId: number;
      endsAt: Date | null;
      alreadyApplied: boolean;
      /** Who to meter the renewal against (§17). Resolved here so the caller never guesses. */
      orgId: string;
      siteId: number;
    }
  | { ok: false; reason: string }
> {
  /**
   * Joined out to the store rather than trusting anything on the event. The
   * subscription id is the only thing Stripe gives us, and the org it meters
   * against has to come from Markii's own rows — a merchant controls the
   * metadata on their own account.
   */
  const [membership] = await handle
    .select({
      ...membershipColumns,
      id: customerMemberships.id,
      lastRenewalInvoiceId: customerMemberships.lastRenewalInvoiceId,
      firstChargeAt: customerMemberships.firstChargeAt,
      siteId: customers.siteId,
      orgId: sites.orgId,
    })
    .from(customerMemberships)
    .innerJoin(membershipTiers, eq(membershipTiers.id, customerMemberships.tierId))
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(eq(customerMemberships.stripeSubscriptionId, input.subscriptionId))
    .limit(1);

  if (!membership) {
    return { ok: false, reason: `No membership for subscription ${input.subscriptionId}.` };
  }

  /**
   * The last invoice that extended this membership, kept on the row so a
   * redelivery is recognisable. Without it, Stripe's three-day retry window
   * would hand a member up to three extra periods for one payment.
   */
  if (membership.lastRenewalInvoiceId === input.invoiceId) {
    return {
      ok: true,
      membershipId: membership.id,
      endsAt: membership.endsAt,
      alreadyApplied: true,
      orgId: membership.orgId,
      siteId: membership.siteId,
    };
  }

  /**
   * A renewal paid while they still had access continues from where the last
   * period ended: the days of grace were part of the one now paid for. Counting
   * from today would give those days away, and again every time a payment is late.
   */
  const unbroken =
    membership.endsAt !== null && membership.endsAt < now && membershipStatus(membership, now) === "active";
  const endsAt = extendedEndsAt(
    { endsAt: membership.endsAt, revokedAt: membership.revokedAt },
    input.days,
    unbroken ? (membership.endsAt as Date) : now,
  );

  await handle
    .update(customerMemberships)
    .set({
      endsAt,
      /**
       * A successful renewal reinstates a revoked membership, matching the
       * one-off purchase path: taking the money and leaving access revoked is
       * the worse failure.
       */
      revokedAt: null,
      lastRenewalInvoiceId: input.invoiceId,
      renewalFailedAt: null,
      renewalFailedInvoiceId: null,
      /** Charged now, unless this one was free as well: then the first charge is still to come. */
      firstChargeAt: membership.firstChargeAt && input.freeUntil ? input.freeUntil : null,
      firstChargeRemindedAt: null,
      updatedAt: now,
    })
    .where(eq(customerMemberships.id, membership.id));

  return {
    ok: true,
    membershipId: membership.id,
    endsAt,
    alreadyApplied: false,
    orgId: membership.orgId,
    siteId: membership.siteId,
  };
}

/**
 * Confer a membership from a subscription's **first** paid invoice (§18.9).
 *
 * Checkout deliberately writes no membership row — there is no honest state for
 * "exists but not yet paid" — so the first `invoice.paid` is what creates it.
 * Later invoices find the row by `stripe_subscription_id` and go through
 * `extendRenewedMembership` instead.
 *
 * **The ids come from Stripe metadata and are re-checked here, not trusted.** A
 * merchant can edit metadata on their own connected account, so this verifies
 * the product really belongs to the customer's store and really grants a tier.
 * Without that, a merchant could mint a membership on somebody else's store by
 * writing another store's customer id into their own subscription.
 */
export async function grantSubscriptionMembership(
  handle: DbHandle,
  input: {
    customerId: number;
    productId: number;
    subscriptionId: string;
    /** The connected account the subscription is on. */
    stripeAccountId: string;
    days: number;
    invoiceId: string;
    /** Set when it started free or at a lower first price: the first full charge is due then (D117). */
    firstChargeAt?: Date | null;
  },
  now: Date = new Date(),
): Promise<
  | { ok: true; membershipId: number; tierId: number; endsAt: Date | null; orgId: string; siteId: number }
  | { ok: false; reason: string }
> {
  const [customer] = await handle
    .select({ id: customers.id, siteId: customers.siteId, orgId: sites.orgId })
    .from(customers)
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(eq(customers.id, input.customerId))
    .limit(1);
  if (!customer) return { ok: false, reason: `No customer ${input.customerId}.` };

  /**
   * Scoped to the customer's own site. This is the check that makes the metadata
   * safe to read at all.
   */
  const [product] = await handle
    .select({ id: products.id, tierId: products.grantsTierId })
    .from(products)
    .where(and(eq(products.id, input.productId), eq(products.siteId, customer.siteId)))
    .limit(1);
  if (!product) {
    return {
      ok: false,
      reason: `Product ${input.productId} is not on customer ${input.customerId}'s store.`,
    };
  }
  if (product.tierId === null) {
    return { ok: false, reason: `Product ${input.productId} grants no membership tier.` };
  }
  const tierId = product.tierId;

  const [current] = await handle
    .select({ endsAt: customerMemberships.endsAt, revokedAt: customerMemberships.revokedAt })
    .from(customerMemberships)
    .where(
      and(
        eq(customerMemberships.customerId, input.customerId),
        eq(customerMemberships.tierId, tierId),
      ),
    )
    .limit(1);

  const endsAt = extendedEndsAt(current ?? null, input.days, now);

  const [row] = await handle
    .insert(customerMemberships)
    .values({
      customerId: input.customerId,
      tierId,
      startsAt: now,
      endsAt,
      source: "purchase",
      stripeSubscriptionId: input.subscriptionId,
      stripeAccountId: input.stripeAccountId,
      lastRenewalInvoiceId: input.invoiceId,
      firstChargeAt: input.firstChargeAt ?? null,
      joinMailDueAt: now,
    })
    .onConflictDoUpdate({
      /**
       * A shopper who already holds this tier from a one-off purchase and then
       * subscribes keeps their remaining time — `extendedEndsAt` builds on it —
       * and the row gains the subscription that will now renew it.
       *
       * `renewalCanceledAt` belonged to the *previous* subscription. Left set,
       * this one would read as already cancelled, and the member could never
       * stop it. `orderId` goes for the same reason: refunding that older order
       * must not revoke access this subscription pays for.
       */
      target: [customerMemberships.customerId, customerMemberships.tierId],
      set: {
        endsAt,
        revokedAt: null,
        stripeSubscriptionId: input.subscriptionId,
        stripeAccountId: input.stripeAccountId,
        lastRenewalInvoiceId: input.invoiceId,
        renewalCanceledAt: null,
        renewalFailedAt: null,
        renewalFailedInvoiceId: null,
        firstChargeAt: input.firstChargeAt ?? null,
        firstChargeRemindedAt: null,
        joinMailDueAt: now,
        orderId: null,
        updatedAt: now,
      },
    })
    .returning({ id: customerMemberships.id });

  return {
    ok: true,
    membershipId: row.id,
    tierId,
    endsAt,
    orgId: customer.orgId,
    siteId: customer.siteId,
  };
}

/** The store's customer record for an address, made if there is none. */
async function customerByEmail(handle: DbHandle, siteId: number, email: string): Promise<number> {
  const [row] = await handle
    .insert(customers)
    .values({ siteId, email })
    // Touched rather than skipped: `do nothing` returns no row to grant to.
    .onConflictDoUpdate({ target: [customers.siteId, customers.email], set: { updatedAt: new Date() } })
    .returning({ id: customers.id });
  return row.id;
}

export type HeldMembershipMove = {
  /** Tiers that went with the order. */
  moved: string[];
  /** Tiers left with the old address, and why. */
  stayed: { tierName: string; why: "in_use" | "already_has" | "other_purchase" }[];
};

/**
 * A guest order's email address was corrected (D103), so the membership held for
 * the old one goes to the record of the new one.
 *
 * **Only a membership that is this order's and nobody else's moves.** Left alone,
 * and reported, are one whose old address somebody has signed in with, one that
 * also holds time from another purchase, and one the new address has already: its
 * dates and its refund record cannot be split or merged without guessing.
 */
export async function moveHeldMemberships(
  handle: DbHandle,
  input: { orderId: number; siteId: number; from: string; to: string },
): Promise<HeldMembershipMove> {
  const out: HeldMembershipMove = { moved: [], stayed: [] };
  const events = await handle
    .select({ data: orderEvents.data })
    .from(orderEvents)
    .where(and(eq(orderEvents.orderId, input.orderId), eq(orderEvents.type, "placed")))
    .orderBy(asc(orderEvents.id));
  const grants = events.flatMap((e) => grantsIn(e.data));

  for (const tierId of [...new Set(grants.map((g) => g.tierId))]) {
    const first = grants.find((g) => g.tierId === tierId)!;
    const [held] = await handle
      .select({ row: customerMemberships, authUserId: customers.authUserId })
      .from(customerMemberships)
      .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
      .where(
        and(
          eq(customerMemberships.tierId, tierId),
          eq(customers.siteId, input.siteId),
          eq(customers.email, input.from),
          isNull(customerMemberships.revokedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!held) continue;
    const stay = (why: HeldMembershipMove["stayed"][number]["why"]) => out.stayed.push({ tierName: first.tierName, why });

    if (held.authUserId) stay("in_use");
    else if (held.row.orderId !== input.orderId || first.previous || held.row.stripeSubscriptionId) stay("other_purchase");
    else {
      const customerId = await customerByEmail(handle, input.siteId, input.to);
      const [has] = await handle
        .select({ id: customerMemberships.id })
        .from(customerMemberships)
        .where(and(eq(customerMemberships.customerId, customerId), eq(customerMemberships.tierId, tierId)))
        .limit(1);
      if (has) stay("already_has");
      else {
        await handle
          .update(customerMemberships)
          .set({ customerId, updatedAt: new Date() })
          .where(eq(customerMemberships.id, held.row.id));
        out.moved.push(first.tierName);
      }
    }
  }
  return out;
}

/**
 * Confer every membership this order's lines grant.
 *
 * Runs inside the order's own transaction — a paid order must never exist
 * without the access it was sold.
 *
 * Renewal is an **upsert that extends**, never a second row: buying a one-month
 * membership twice, or two of them at once, leaves one membership with two
 * months on it. Two rows would
 * make "is this person a member?" a question with two answers.
 */
export async function grantMembershipsForOrder(
  handle: DbHandle,
  input: {
    orderId: number;
    siteId: number;
    customerId: number | null;
    /** The checkout's address: whose membership it is when nobody was signed in. */
    email: string | null;
    /** From `order_lines`, the frozen record of what was sold (§18.7). */
    lines: { orderLineId: number; productId: number; quantity: number }[];
  },
  now: Date = new Date(),
): Promise<{
  granted: MembershipGrant[];
  /** Set when a guest bought them: the address whose account they wait for. */
  heldFor: string | null;
  /** No account and no address, so nobody to give them to. */
  unclaimed: { tierId: number; tierName: string }[];
}> {
  const ids = [...new Set(input.lines.map((l) => l.productId))];
  if (ids.length === 0) return { granted: [], heldFor: null, unclaimed: [] };

  const granting = await handle
    .select({
      productId: products.id,
      tierId: products.grantsTierId,
      durationDays: products.grantsDurationDays,
      tierName: membershipTiers.name,
    })
    .from(products)
    .innerJoin(membershipTiers, eq(membershipTiers.id, products.grantsTierId))
    .where(
      and(
        inArray(products.id, ids),
        eq(products.siteId, input.siteId),
        isNotNull(products.grantsTierId),
      ),
    );

  if (granting.length === 0) return { granted: [], heldFor: null, unclaimed: [] };

  /**
   * A guest's membership is held by the store's record for the address they
   * bought with (D89). `ensureCustomerForShopper` hands that record to whoever
   * signs in having **confirmed** the address, so typing someone else's gives
   * them a membership and nobody else access to it.
   */
  const heldFor = input.customerId === null ? (input.email?.trim().toLowerCase() || null) : null;
  const customerId = input.customerId ?? (heldFor && (await customerByEmail(handle, input.siteId, heldFor)));
  if (!customerId) {
    return {
      granted: [],
      heldFor: null,
      unclaimed: granting.map((g) => ({ tierId: g.tierId as number, tierName: g.tierName })),
    };
  }

  const granted: MembershipGrant[] = [];

  for (const line of input.lines) {
    const g = granting.find((x) => x.productId === line.productId);
    if (!g) continue;
    const tierId = g.tierId as number;

    const [current] = await handle
      .select({
        endsAt: customerMemberships.endsAt,
        revokedAt: customerMemberships.revokedAt,
        orderId: customerMemberships.orderId,
        source: customerMemberships.source,
      })
      .from(customerMemberships)
      .where(
        and(
          eq(customerMemberships.customerId, customerId),
          eq(customerMemberships.tierId, tierId),
        ),
      )
      .limit(1)
      .for("update");

    const running =
      current && current.revokedAt === null && (current.endsAt === null || current.endsAt > now)
        ? current
        : null;
    /** Every unit is paid for, so every unit adds its period. */
    const endsAt = extendedEndsAt(
      current ?? null,
      g.durationDays == null ? null : g.durationDays * line.quantity,
      now,
    );
    /**
     * A membership that already never expires gains nothing here, so it stays
     * with the purchase that made it permanent: that is the refund that ends it.
     */
    const owner =
      running?.endsAt === null
        ? { orderId: running.orderId, source: running.source }
        : { orderId: input.orderId, source: "purchase" as const };

    await handle
      .insert(customerMemberships)
      .values({
        customerId,
        tierId,
        startsAt: now,
        endsAt,
        source: "purchase",
        orderId: input.orderId,
      })
      .onConflictDoUpdate({
        target: [customerMemberships.customerId, customerMemberships.tierId],
        set: {
          endsAt,
          /**
           * Paying again reinstates a revoked membership. The alternative —
           * taking the money and leaving it revoked — is the worse failure.
           */
          revokedAt: null,
          ...owner,
          updatedAt: now,
        },
      });

    granted.push({
      tierId,
      tierName: g.tierName,
      orderLineId: line.orderLineId,
      quantity: line.quantity,
      startsAt: (running?.endsAt ?? now).toISOString(),
      endsAt: endsAt?.toISOString() ?? null,
      previous: running
        ? {
            endsAt: running.endsAt?.toISOString() ?? null,
            orderId: running.orderId,
            source: running.source,
          }
        : null,
    });
  }

  return { granted, heldFor, unclaimed: [] };
}

/**
 * Resolve one product's gate for a storefront page: the tier's name, and
 * whether the current viewer holds it.
 *
 * Kept separate from `canAccess` so a page can *say* which membership is
 * required. A locked page that will not name the thing to buy is a dead end.
 */
export async function membershipGateFor(
  siteId: number,
  requiresTierId: number,
): Promise<{ tierName: string; tierHandle: string; unlocked: boolean } | null> {
  const [tier] = await db
    .select({ id: membershipTiers.id, name: membershipTiers.name, handle: membershipTiers.handle })
    .from(membershipTiers)
    .where(and(eq(membershipTiers.id, requiresTierId), eq(membershipTiers.siteId, siteId)))
    .limit(1);
  if (!tier) return null;

  // Imported lazily: this module is pulled into order completion, and the auth
  // helper reaches for request-scoped cookies that do not exist there.
  const { currentCustomerId } = await import("../auth/shopper");
  const customerId = await currentCustomerId(siteId);
  const tiers = customerId === null ? new Set<number>() : await activeTierIds(customerId);

  return { tierName: tier.name, tierHandle: tier.handle, unlocked: tiers.has(tier.id) };
}

/** How a members-only page or post tells a visitor what to buy. */
export const JOIN_LINKS_MAX = 5;

export type ContentGate = {
  /** Null only if the tier vanished — which the schema prevents; the gate then stays shut. */
  tierName: string | null;
  /** True for a member, and in the builder preview — the merchant reads their own content. */
  unlocked: boolean;
  /** Products that confer the tier and that anyone may buy: where "Join" goes. */
  join: { name: string; slug: string }[];
};

/**
 * Resolve the gate on a members-only page or post (§18.9, migration 0054).
 *
 * The content counterpart of `membershipGateFor`, with one more answer: **how
 * to join**. A product page can show its own price; a locked article has
 * nothing to buy on it, so it names the products that grant the tier. A
 * product that itself requires a tier is left out — a non-member cannot buy a
 * renewal, so linking to one is a dead end.
 *
 * **Fails closed.** No tier, no customer, or a lapsed membership all read as
 * locked. The preview is the exception, because it is the merchant reading
 * their own draft; it is never a shopper (`loadSite` validates the token).
 */
export async function contentGateFor(siteId: number, requiresTierId: number, opts: { preview?: boolean } = {}): Promise<ContentGate> {
  const [[tier], join] = await Promise.all([
    db
      .select({ id: membershipTiers.id, name: membershipTiers.name })
      .from(membershipTiers)
      .where(and(eq(membershipTiers.id, requiresTierId), eq(membershipTiers.siteId, siteId)))
      .limit(1),
    db
      .select({ name: products.name, slug: products.slug })
      .from(products)
      .where(
        and(
          eq(products.siteId, siteId),
          eq(products.grantsTierId, requiresTierId),
          eq(products.enabled, true),
          isNull(products.requiresTierId),
        ),
      )
      .orderBy(asc(products.name))
      .limit(JOIN_LINKS_MAX),
  ]);
  if (!tier) return { tierName: null, unlocked: false, join: [] };
  if (opts.preview) return { tierName: tier.name, unlocked: true, join };

  // Lazily, as in `membershipGateFor`: the auth helper reads request cookies.
  const { currentCustomerId } = await import("../auth/shopper");
  const customerId = await currentCustomerId(siteId);
  const held = customerId === null ? new Set<number>() : await activeTierIds(customerId);
  return { tierName: tier.name, unlocked: held.has(tier.id), join };
}

/**
 * What still names a tier as its gate — posts, and pages in draft or live.
 * `memberships.deleteTier` refuses while any does: deleting the tier must not
 * be how paid content becomes public.
 */
export async function contentGatedByTier(tierId: number, handle: DbHandle = db): Promise<{ posts: number; pages: number }> {
  const [[posts], [pages]] = await Promise.all([
    handle.select({ n: count() }).from(blogPosts).where(eq(blogPosts.requiresTierId, tierId)),
    handle
      .select({ n: count() })
      .from(siteDocuments)
      .where(or(eq(siteDocuments.requiresTierId, tierId), eq(siteDocuments.publishedRequiresTierId, tierId))),
  ]);
  return { posts: Number(posts?.n ?? 0), pages: Number(pages?.n ?? 0) };
}

export type MembershipTakeBack = {
  /** Memberships that ended. */
  membershipsRevoked: number;
  tierNames: string[];
  /** Memberships that lost the refunded time and still run. */
  shortened: { tierName: string; endsAt: string | null }[];
};

/**
 * Take back the membership time a refunded order line bought (§18.9).
 *
 * The mirror of `revokeDeliveryForOrder`, and for the same reason: buy, use,
 * refund, keep the access is the whole digital-goods fraud pattern, and leaving
 * it open for memberships while closing it for downloads would just move the
 * hole.
 *
 * **It takes back what the refunded lines added and nothing else.** Until
 * 2026-12-22 it ended the whole membership, so refunding a one-month extension
 * also took the year bought before it. The grant recorded on the order's
 * timeline says what was added (`./membership-grants`).
 *
 * **Only the latest purchase is taken back**, which is what `orderId` on the
 * row names. Refunding an older order whose membership a newer purchase has
 * extended leaves it alone. Once an order is fully refunded the row goes back
 * to the purchase before it, so that one can be refunded in turn.
 *
 * **A membership Stripe is still renewing is shortened, never revoked.** The
 * subscription is paid for separately, and revoking access while Stripe goes on
 * charging for it is the fault `endRenewals` exists to prevent.
 */
export async function takeBackMembershipsForOrder(
  handle: DbHandle,
  input: {
    orderId: number;
    siteId: number;
    /** What this refund returns. `order_lines` must already count it as refunded. */
    lines: { orderLineId: number; productId: number | null; quantity: number }[];
    /** The order is being cancelled whole, so nothing is counted as refunded and none of it stays bought. */
    cancelled?: boolean;
  },
  now: Date = new Date(),
): Promise<MembershipTakeBack> {
  const out: MembershipTakeBack = { membershipsRevoked: 0, tierNames: [], shortened: [] };
  if (input.lines.length === 0) return out;

  const events = await handle
    .select({ data: orderEvents.data })
    .from(orderEvents)
    .where(and(eq(orderEvents.orderId, input.orderId), eq(orderEvents.type, "placed")))
    .orderBy(asc(orderEvents.id));
  const grants = events.flatMap((e) => grantsIn(e.data));
  if (grants.length === 0) return revokeUnrecordedGrants(handle, input, now);

  const units = new Map(input.lines.map((l) => [l.orderLineId, l.quantity]));
  const sold = await handle
    .select({ id: orderLines.id, refunded: input.cancelled ? orderLines.quantity : orderLines.quantityRefunded })
    .from(orderLines)
    .where(eq(orderLines.orderId, input.orderId));
  const refundedOf = new Map(sold.map((l) => [l.id, l.refunded]));

  const tierIds = [...new Set(grants.filter((g) => units.has(g.orderLineId)).map((g) => g.tierId))];
  for (const tierId of tierIds) {
    const [row] = await handle
      .select()
      .from(customerMemberships)
      .where(
        and(
          eq(customerMemberships.orderId, input.orderId),
          eq(customerMemberships.tierId, tierId),
          isNull(customerMemberships.revokedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) continue;

    const ofTier = grants.filter((g) => g.tierId === tierId);
    let endsAt = row.endsAt;
    // Newest first: each grant was stacked on the one before it.
    for (const grant of [...ofTier].reverse()) {
      const returned = units.get(grant.orderLineId);
      if (!returned) continue;
      endsAt = endsAtAfterRefund({
        endsAt,
        grant,
        units: returned,
        unitsBefore: Math.max(0, (refundedOf.get(grant.orderLineId) ?? returned) - returned),
        now,
      });
    }

    const nothingLeft = ofTier.every((g) => (refundedOf.get(g.orderLineId) ?? 0) >= g.quantity);
    const before = ofTier[0].previous;
    const renewing = row.stripeSubscriptionId !== null && row.renewalCanceledAt === null;
    const over = endsAt !== null && endsAt <= now;

    if (over && !renewing) {
      await handle
        .update(customerMemberships)
        .set({ revokedAt: now, updatedAt: now })
        .where(eq(customerMemberships.id, row.id));
      out.membershipsRevoked += 1;
      out.tierNames.push(ofTier[0].tierName);
      continue;
    }

    await handle
      .update(customerMemberships)
      .set({
        endsAt,
        ...(nothingLeft
          ? { orderId: before?.orderId ?? null, source: before?.source ?? row.source }
          : {}),
        updatedAt: now,
      })
      .where(eq(customerMemberships.id, row.id));
    if (endsAt?.getTime() !== row.endsAt?.getTime()) {
      out.shortened.push({ tierName: ofTier[0].tierName, endsAt: endsAt?.toISOString() ?? null });
    }
  }

  return out;
}

/**
 * Orders placed before grants were recorded (2026-12-22). What such an order
 * added is not known, so its membership ends whole, as it always has;
 * `memberships.grant` puts back time a merchant thinks is still owed. One that
 * Stripe is renewing is left alone, for the reason above.
 */
async function revokeUnrecordedGrants(
  handle: DbHandle,
  input: { orderId: number; siteId: number; lines: { productId: number | null }[] },
  now: Date,
): Promise<MembershipTakeBack> {
  const none: MembershipTakeBack = { membershipsRevoked: 0, tierNames: [], shortened: [] };
  const ids = [...new Set(input.lines.map((l) => l.productId).filter((id): id is number => id != null))];
  if (ids.length === 0) return none;

  const tiers = await handle
    .select({ tierId: products.grantsTierId, tierName: membershipTiers.name })
    .from(products)
    .innerJoin(membershipTiers, eq(membershipTiers.id, products.grantsTierId))
    .where(
      and(
        inArray(products.id, ids),
        eq(products.siteId, input.siteId),
        isNotNull(products.grantsTierId),
      ),
    );
  if (tiers.length === 0) return none;

  const revoked = await handle
    .update(customerMemberships)
    .set({ revokedAt: now, updatedAt: now })
    .where(
      and(
        eq(customerMemberships.orderId, input.orderId),
        inArray(
          customerMemberships.tierId,
          tiers.map((t) => t.tierId as number),
        ),
        isNull(customerMemberships.revokedAt),
        or(
          isNull(customerMemberships.stripeSubscriptionId),
          isNotNull(customerMemberships.renewalCanceledAt),
        ),
      ),
    )
    .returning({ tierId: customerMemberships.tierId });

  return {
    membershipsRevoked: revoked.length,
    tierNames: revoked
      .map((r) => tiers.find((t) => t.tierId === r.tierId)?.tierName)
      .filter((n): n is string => Boolean(n)),
    shortened: [],
  };
}

/** Tiers belonging to a store, for pickers and storefront copy. */
export async function tiersForSite(siteId: number, handle: DbHandle = db) {
  return handle
    .select()
    .from(membershipTiers)
    .where(eq(membershipTiers.siteId, siteId))
    .orderBy(membershipTiers.name);
}

/**
 * Confirm every referenced tier belongs to this store.
 *
 * Tier ids arrive from merchant input on product writes, and a tier from another
 * store would gate this store's catalog on an entitlement its customers could
 * never hold — a cross-tenant reference that reads as a broken product rather
 * than as the tenancy error it is.
 */
export async function assertTiersOwnedBySite(
  tierIds: number[],
  siteId: number,
  handle: DbHandle = db,
): Promise<void> {
  const ids = [...new Set(tierIds)];
  if (ids.length === 0) return;

  const found = await handle
    .select({ id: membershipTiers.id })
    .from(membershipTiers)
    .where(and(inArray(membershipTiers.id, ids), eq(membershipTiers.siteId, siteId)));

  if (found.length !== ids.length) {
    throw conflict("That membership tier does not belong to this store.");
  }
}
