import "server-only";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { customerMemberships, db, products } from "../db";
import { paymentAccount } from "../payments/accounts";
import {
  endMembershipSubscription,
  readMembershipSubscription,
  shopperSubscriptions,
  type ExistingSubscription,
  type MembershipBillingFailure,
} from "./membership-billing";

/**
 * What to do about the subscriptions a shopper already has before opening
 * another for the same tier (§18.9).
 *
 * **Asked of Stripe, not of `customer_memberships`.** The row holds one
 * subscription id and a second purchase used to overwrite it, leaving the first
 * billing with nobody able to stop it. Nor can the row answer "is this still
 * renewing?": when Stripe gives up on a failing card, or the merchant cancels in
 * their own dashboard, nothing tells Markii, and trusting the row would lock a
 * lapsed member out for good.
 */

export type SubscriptionPlan =
  | { refuse: true }
  | { refuse: false; reuse: ExistingSubscription | null; end: string[] };

/** Pure, over the shopper's subscriptions **to this tier** only. */
export function planSubscription(
  existing: ExistingSubscription[],
  want: { priceId: string; automaticTax: boolean; discounts: string },
): SubscriptionPlan {
  const live = existing.filter((s) => s.status === "active" || s.status === "trialing");
  if (live.some((s) => !s.ending)) return { refuse: true };

  /** The checkout they already have open: the same one, not a second payment. */
  const reuse =
    existing.find(
      (s) =>
        s.status === "incomplete" &&
        s.clientSecret !== null &&
        s.priceId === want.priceId &&
        s.automaticTax === want.automaticTax &&
        s.discounts === want.discounts,
    ) ?? null;

  /**
   * Any other unpaid checkout could still be paid from an old tab, and a
   * `past_due` one is still being retried. Both would charge on top of this
   * purchase. Neither has been paid for, so ending it takes nothing away.
   *
   * One that is paid up and set to stop is left alone: it will not bill again,
   * and the new one's time is added after what is left of it.
   */
  const unpaid = ["incomplete", "past_due", "unpaid", "paused"];
  const end = existing.filter((s) => unpaid.includes(s.status) && s !== reuse).map((s) => s.id);

  return { refuse: false, reuse, end };
}

export async function prepareSubscription(input: {
  orgId: string;
  siteId: number;
  accountId: string;
  stripeCustomerId: string;
  customerId: number;
  tierId: number;
  priceId: string;
  automaticTax: boolean;
  /** `discountsNote` of the cart's. */
  discounts: string;
}): Promise<
  | { ok: true; refuse: true }
  /** `after` is their latest subscription — see `createMembershipSubscription`. */
  | { ok: true; refuse: false; reuse: ExistingSubscription | null; after: string | null }
  | MembershipBillingFailure
> {
  const listed = await shopperSubscriptions(input.accountId, input.stripeCustomerId);
  if (!listed.ok) return listed;

  const productIds = [...new Set(listed.subscriptions.flatMap((s) => s.productId ?? []))];
  const sameTier = new Set(
    productIds.length === 0
      ? []
      : (
          await db
            .select({ id: products.id })
            .from(products)
            .where(
              and(
                inArray(products.id, productIds),
                eq(products.siteId, input.siteId),
                eq(products.grantsTierId, input.tierId),
              ),
            )
        ).map((p) => p.id),
  );

  const [row] = await db
    .select({
      subscriptionId: customerMemberships.stripeSubscriptionId,
      stripeAccountId: customerMemberships.stripeAccountId,
      endsAt: customerMemberships.endsAt,
    })
    .from(customerMemberships)
    .where(
      and(
        eq(customerMemberships.customerId, input.customerId),
        eq(customerMemberships.tierId, input.tierId),
        isNotNull(customerMemberships.stripeSubscriptionId),
      ),
    )
    .limit(1);

  const plan = planSubscription(
    listed.subscriptions.filter(
      (s) => s.id === row?.subscriptionId || (s.productId !== null && sameTier.has(s.productId)),
    ),
    input,
  );
  if (plan.refuse) return { ok: true, refuse: true };

  const toEnd = plan.end.map((id) => ({ id, accountId: input.accountId }));

  /**
   * The one on record may sit on the store's *previous* Stripe account (D56),
   * which the list above cannot see.
   */
  if (row?.subscriptionId && !listed.subscriptions.some((s) => s.id === row.subscriptionId)) {
    const accountId = await paymentAccount(input.orgId, row.stripeAccountId);
    if (accountId) {
      const recorded = await readMembershipSubscription(accountId, row.subscriptionId);
      if (!recorded.ok) return recorded;
      const old = planSubscription([recorded.subscription], input);
      if (old.refuse) return { ok: true, refuse: true };
      toEnd.push(
        ...[...old.end, ...(old.reuse ? [old.reuse.id] : [])].map((id) => ({ id, accountId })),
      );
    } else if (row.endsAt === null || row.endsAt > new Date()) {
      /**
       * Disconnected, so nobody here can ask. While paid access is still running
       * it is assumed to renew; once that lapses the shopper may buy again.
       */
      return { ok: true, refuse: true };
    }
  }

  for (const { id, accountId } of toEnd) {
    const ended = await endMembershipSubscription(accountId, id);
    if (!ended.ok) return ended;
    const now = new Date();
    await db
      .update(customerMemberships)
      .set({ renewalCanceledAt: now, updatedAt: now })
      .where(eq(customerMemberships.stripeSubscriptionId, id));
  }

  return { ok: true, refuse: false, reuse: plan.reuse, after: listed.subscriptions[0]?.id ?? null };
}
