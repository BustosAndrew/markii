import "server-only";
import { and, eq, isNotNull, isNull, type SQL } from "drizzle-orm";
import { ApiError } from "../api";
import { customerMemberships, customers, db, sites } from "../db";
import { getIntegration } from "../integrations";
import { accountToStop } from "../payments/accounts";
import { notOnAccount, stillRenewing } from "../payments/account-alerts";
import { endMembershipSubscription } from "./membership-billing";

/**
 * Ends the Stripe subscriptions behind memberships that are about to be taken
 * away (§18.9).
 *
 * **Everything that removes a membership calls this first** — `memberships.revoke`,
 * `memberships.deleteTier`, `customers.delete` and `DELETE /api/sites/:id`. A
 * membership row is not the subscription: until 2026-12-19 those four changed
 * the row and left Stripe charging the shopper every period, and after a revoke
 * the next `invoice.paid` handed the access back as well. Once the row is gone
 * nothing in Markii still knows the subscription id, so there is no later moment
 * to do this in.
 *
 * **Refuses unless Stripe confirms every one**, so nobody is told a membership
 * ended while the card behind it is still being charged.
 */

/** Stripe's test-mode limit is 25 requests a second; this stays well under it. */
const AT_ONCE = 5;

export async function endRenewals(
  orgId: string,
  which:
    | { membershipId: number }
    | { tierId: number }
    | { customerId: number }
    | { siteId: number }
    /** Every store's, before Stripe is disconnected (D138); all but those on the account Markii opened. */
    | { everyStoreExceptAccount: string | null },
  opts: { dryRun?: boolean } = {},
): Promise<{ renewalsEnded: number }> {
  const all = "everyStoreExceptAccount" in which;
  const scope: SQL | undefined =
    "everyStoreExceptAccount" in which
      ? and(eq(sites.orgId, orgId), stillRenewing(), notOnAccount(which.everyStoreExceptAccount))
      : "membershipId" in which
      ? eq(customerMemberships.id, which.membershipId)
      : "tierId" in which
        ? eq(customerMemberships.tierId, which.tierId)
        : "customerId" in which
          ? eq(customerMemberships.customerId, which.customerId)
          : eq(customers.siteId, which.siteId);

  const rows = await db
    .select({
      id: customerMemberships.id,
      subscriptionId: customerMemberships.stripeSubscriptionId,
      stripeAccountId: customerMemberships.stripeAccountId,
    })
    .from(customerMemberships)
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(
      and(
        scope,
        isNotNull(customerMemberships.stripeSubscriptionId),
        /** The member already stopped this one; Stripe will not bill it again. */
        isNull(customerMemberships.renewalCanceledAt),
      ),
    );

  /** A dry run says what would end and asks Stripe for nothing. */
  if (rows.length === 0 || opts.dryRun) return { renewalsEnded: rows.length };

  const connection = await getIntegration(orgId, "stripe");
  let ended = 0;
  const problems: string[] = [];

  for (let i = 0; i < rows.length && problems.length === 0; i += AT_ONCE) {
    await Promise.all(
      rows.slice(i, i + AT_ONCE).map(async (row) => {
        /** The account this one renews on, not the one in use now (D56). */
        const accountId = accountToStop(connection, row.stripeAccountId);
        if (!accountId) {
          problems.push("The Stripe account it renews on is no longer connected.");
          return;
        }
        const res = await endMembershipSubscription(accountId, row.subscriptionId as string);
        if (!res.ok) {
          problems.push(res.message);
          return;
        }
        ended += 1;
        /**
         * Written through `db`, not the caller's transaction, on purpose: Stripe
         * has already ended this subscription, and that stays true if a later
         * one fails and the caller rolls back. It is also what lets a retry skip
         * the ones already done.
         */
        const now = new Date();
        await db
          .update(customerMemberships)
          .set({ renewalCanceledAt: now, updatedAt: now })
          .where(eq(customerMemberships.id, row.id));
      }),
    );
  }

  if (problems.length > 0) {
    throw new ApiError(
      "CONFLICT",
      409,
      all
        ? "Stripe did not confirm that every member's renewals have stopped, so it is still connected. " +
          `${problems[0]} Try again to finish the rest.`
        : "Stripe did not confirm that this membership's renewals have stopped, so nothing was removed. " +
          `${problems[0]} Try again, or reconnect that account in Settings → Payments first.`,
      { reason: "renewal_not_stopped", renewalsEnded: ended, renewalsLeft: rows.length - ended },
    );
  }
  return { renewalsEnded: ended };
}
