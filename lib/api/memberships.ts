import { dryRunAction, invokeAction } from "./actions";
import { apiGet } from "./client";
import { callWhenLive } from "./planned";
import { ApiClientError } from "./types";

const MEMBERSHIPS_SECTION = "API §18.9";

/** ✅ LIVE — tiers, customer memberships, and the five `memberships.*` actions. */
const MEMBERSHIPS_API_LIVE = true;

/**
 * Derived at read time, never stored (§18.9). Nothing schedules jobs here, so a
 * stored `"expired"` would keep claiming access after the date passed.
 *
 * `revoked` and `expired` are distinct on purpose: the merchant took it away, or
 * it ran out. `scheduled` has not started yet.
 */
export type MembershipStatus = "active" | "scheduled" | "expired" | "revoked";

export type MembershipTier = {
  id: number;
  siteId: number;
  name: string;
  /** Stable and not editable — it may already appear in storefront links. */
  handle: string;
  description: string | null;
  /** Days of access after a paid period ends while the renewal is still owed, 0 to 30 (D74). */
  graceDays: number;
  activeMemberCount: number;
  /** Everyone who ever held it, including lapsed and revoked. */
  totalMemberCount: number;
  /** Products only members can buy, and products that confer the tier. */
  gatedProductCount: number;
  grantingProductCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CustomerMembership = {
  id: number;
  tier: { id: number; name: string; handle: string };
  status: MembershipStatus;
  startsAt: string;
  endsAt: string | null;
  revokedAt: string | null;
  source: "purchase" | "manual";
  orderId: number | null;
  createdAt: string;
  /**
   * A Stripe subscription is recorded without a local cancellation. This is
   * not a live billing check: only subscription checkout queries Stripe (§18.9).
   * Access status is independent of billing.
   */
  renews: boolean;
  renewalCanceledAt: string | null;
  /** The renewal payment failed and is still owed (D73). Null once paid, or once nothing renews. */
  renewalFailedAt: string | null;
  /**
   * When access stops if nothing renews it. **Later than `endsAt` for a membership still renewing**: that
   * is the end of what was paid for, and this adds the tier's grace (D74).
   */
  accessEndsAt: string | null;
  /** Shopper cancel-renewal would apply; merchants revoke via `memberships.revoke`. */
  cancellable: boolean;
};

export function listMembershipTiers(query?: { siteId?: number }, init?: RequestInit) {
  return callWhenLive(MEMBERSHIPS_API_LIVE, MEMBERSHIPS_SECTION, () =>
    apiGet<{ items: MembershipTier[] }>("/api/memberships/tiers", query, init),
  );
}

export function listCustomerMemberships(customerId: number, init?: RequestInit) {
  return callWhenLive(MEMBERSHIPS_API_LIVE, MEMBERSHIPS_SECTION, () =>
    apiGet<{ items: CustomerMembership[] }>(
      `/api/customers/${customerId}/memberships`,
      undefined,
      init,
    ),
  );
}

export function createMembershipTier(
  body: { siteId: number; name: string; handle?: string; description?: string | null; graceDays?: number },
  init?: RequestInit,
) {
  return invokeAction<MembershipTier>("memberships.createTier", body, init);
}

export function updateMembershipTier(
  body: { tierId: number; name?: string; description?: string | null; graceDays?: number },
  init?: RequestInit,
) {
  return invokeAction<MembershipTier>("memberships.updateTier", body, init);
}

export type TierDeletion = {
  deleted: true;
  id: number;
  productsUngated: number;
  membershipsRemoved: number;
  renewalsEnded: number;
};

/** Counts affected subscriptions without calling Stripe. */
export function previewTierDeletion(tierId: number) {
  return dryRunAction<TierDeletion>("memberships.deleteTier", { tierId });
}

export function deleteMembershipTier(body: { tierId: number }, init?: RequestInit) {
  return invokeAction<TierDeletion>("memberships.deleteTier", body, init);
}

/** Stripe cancellations survive a failed bulk removal. A retry skips those already stopped. */
export function removalError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiClientError)) return fallback;
  const details = error.details as { reason?: string; renewalsEnded?: number; renewalsLeft?: number } | null;
  if (error.status !== 409 || details?.reason !== "renewal_not_stopped") return error.message;
  const { renewalsEnded, renewalsLeft } = details;
  if (!renewalsEnded || !renewalsLeft) return error.message;
  return `${error.message} Already cancelled: ${renewalsEnded}. Still to stop: ${renewalsLeft}. Retrying will only attempt the remaining subscriptions.`;
}

/**
 * Grant or extend. Extending starts from the customer's current expiry, so
 * renewing early never forfeits unused time; omit `durationDays` for a
 * membership that does not expire.
 */
export function grantMembership(
  body: { customerId: number; tierId: number; durationDays?: number | null },
  init?: RequestInit,
) {
  return invokeAction<CustomerMembership>("memberships.grant", body, init);
}

/** Ends access now. The record survives, so the history still shows they held it. */
export function revokeMembership(
  body: { customerId: number; tierId: number },
  init?: RequestInit,
) {
  return invokeAction<CustomerMembership & { alreadyRevoked: boolean }>(
    "memberships.revoke",
    body,
    init,
  );
}
