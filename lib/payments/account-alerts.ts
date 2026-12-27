import "server-only";

import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { customerMemberships, customers, db, organizations, sites, type DbHandle } from "../db";
import { sendPlatformMail } from "../email";
import { cardPaymentsOff, cardPaymentsOn, stripeDisconnected } from "../email/templates/stripe-account";
import { isManaged } from "../integrations";
import { consumeRateLimit } from "../rate-limit-store";
import { describeRequirements } from "./requirements";

/**
 * Telling the merchant about their Stripe account: card payments switched off or
 * back on (D139), and Markii's access removed inside Stripe (D138). Until this,
 * they found out from a shopper who could not pay.
 */

/** An account flapping between states must not fill an inbox or the shared mail quota. */
const ALERT_LIMIT = { limit: 10, windowMs: 24 * 60 * 60_000 };

export type CardPaymentsChange = "off" | "on" | null;

/**
 * What changed for card payments between two readings of the account in use, and
 * the config to store. `chargesOffSince` marks an "off" we told them about, so
 * "back on" is only ever sent after it, and never to a new account that has just
 * been verified for the first time.
 */
export function cardPaymentsChange(
  before: Record<string, string>,
  after: Record<string, string>,
  now = new Date(),
): { change: CardPaymentsChange; config: Record<string, string> } {
  if (before.chargesEnabled === "true" && after.chargesEnabled === "false") {
    return { change: "off", config: { ...after, chargesOffSince: now.toISOString() } };
  }
  if (after.chargesEnabled === "true" && after.chargesOffSince) {
    const config = { ...after };
    delete config.chargesOffSince;
    return { change: "on", config };
  }
  return { change: null, config: after };
}

const paymentsUrl = () =>
  `${(process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "")}/dashboard/payments`;

async function recipient(orgId: string): Promise<string | null> {
  const [org] = await db
    .select({ to: organizations.billingEmail })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org?.to) return null;
  const budget = await consumeRateLimit(`stripe-account-alert:org:${orgId}`, ALERT_LIMIT);
  return budget.allowed ? org.to : null;
}

export async function tellCardPayments(
  orgId: string,
  change: "off" | "on",
  config: Record<string, string>,
  opts: { livemode: boolean },
): Promise<void> {
  const to = await recipient(orgId);
  if (!to) return;
  const shared = { livemode: opts.livemode, paymentsUrl: paymentsUrl() };
  const mail =
    change === "on"
      ? cardPaymentsOn(shared)
      : cardPaymentsOff({
          ...shared,
          managed: isManaged(config),
          needs: describeRequirements((config.requirementsDue ?? "").split(",").filter(Boolean)),
        });
  const sent = await sendPlatformMail({ to, ...mail });
  if (!sent.sent) console.error(`[stripe-account] could not tell org ${orgId} card payments are ${change}: ${sent.reason}`);
}

/**
 * Memberships Stripe is still renewing on an account that is **not** the one
 * Markii opened. Those are the ones a disconnect reaches: Markii keeps its access
 * to an account it opened.
 */
export function stillRenewing() {
  return and(
    isNotNull(customerMemberships.stripeSubscriptionId),
    isNull(customerMemberships.renewalCanceledAt),
    isNull(customerMemberships.revokedAt),
  );
}

export async function renewingOutsideManaged(
  orgId: string,
  managedAccountId: string | null | undefined,
  handle: DbHandle = db,
): Promise<number> {
  const [row] = await handle
    .select({ n: sql<number>`count(*)::int` })
    .from(customerMemberships)
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(and(eq(sites.orgId, orgId), stillRenewing(), notOnAccount(managedAccountId)));
  return row?.n ?? 0;
}

/** A membership from before accounts were recorded is on the merchant's own. */
export function notOnAccount(accountId: string | null | undefined) {
  return accountId ? sql`${customerMemberships.stripeAccountId} is distinct from ${accountId}` : undefined;
}

/** Every organization with members still renewing on this account, and how many. */
export async function renewingOnAccount(accountId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ orgId: sites.orgId, n: sql<number>`count(*)::int` })
    .from(customerMemberships)
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(sites, eq(sites.id, customers.siteId))
    .where(and(eq(customerMemberships.stripeAccountId, accountId), stillRenewing(), isNotNull(sites.orgId)))
    .groupBy(sites.orgId);
  return new Map(rows.map((r) => [r.orgId!, r.n]));
}

export async function tellStripeDisconnected(
  orgId: string,
  about: { accountId: string; takingCards: boolean; renewingMembers: number; livemode: boolean },
): Promise<void> {
  const to = await recipient(orgId);
  if (!to) return;
  const sent = await sendPlatformMail({ to, ...stripeDisconnected({ ...about, paymentsUrl: paymentsUrl() }) });
  if (!sent.sent) console.error(`[stripe-account] could not tell org ${orgId} about the disconnect: ${sent.reason}`);
}
