import { invokeAction } from "./actions";
import { apiDelete, apiGet, apiPut } from "./client";

/**
 * Payment rails (§8) — the Payments screen.
 *
 * **Separate from `lib/api/integrations.ts` on purpose.** Rails decide where a
 * merchant's money is paid; catalog feeds publish products. They shared an
 * endpoint and an action until 2026-08-08, which meant connecting a Google
 * product feed required `billing.write` and a fresh MFA challenge — rules sized
 * for the wallet address sitting next to it.
 *
 * Changing a rail needs **owner or administrator** and a **step-up MFA
 * challenge**, so any screen calling `connectRail` / `disconnectRail` must be
 * ready to handle `403 MFA_REQUIRED` and retry after the code — see
 * `lib/api/mfa-errors.ts`.
 */

/** Stripe Connect OAuth kickoff — lives with Payments, not catalog integrations. */
export function startStripeConnect(init?: RequestInit) {
  return apiGet<{ url: string; mode: "connect_standard"; note: string }>(
    "/api/integrations/stripe/connect",
    undefined,
    init,
  );
}

export type PaymentRail = "x402" | "stripe";

export type RailStatus = {
  rail: PaymentRail;
  status: "connected" | "not_connected" | "error";
  /**
   * **Gate the storefront on this, not on `status`.** Stripe enables charges
   * only after verification, so a connected account can still be unable to take
   * a penny — and a store told it accepts cards in that window fails the shopper
   * at card entry.
   */
  canAcceptPayments: boolean;
  /** x402 only: Markii is not offering it yet (D87). Do not offer to connect it; a connected wallet can be removed. */
  onHold?: boolean;
  walletAddress?: string | null;
  accountId?: string | null;
  chargesEnabled?: boolean;
  payoutsEnabled?: boolean;
  requirementsDue?: string[];
  /** Stripe only. `managed`: the account in use is the one Markii opened (D56). */
  mode?: "connect_standard" | "managed";
  /**
   * Stripe only: the account Markii opened, in use or not. Still present after
   * a disconnect or a move to the merchant's own account, because their balance
   * may be in it — keep its screens reachable whenever this is set.
   */
  managed?: ManagedAccount | null;
  message?: string;
  /**
   * Stripe only: members whose membership renews on the merchant's **own** account.
   * Say the number before disconnecting, and while disconnected: Stripe goes on
   * charging them (D138). Ones on the account Markii opened are not counted.
   */
  renewingMembers?: number;
};

export type ManagedAccount = {
  accountId: string;
  country: string | null;
  /** True when new card payments go to this account. */
  active: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirementsDue: string[];
};

export type PaymentsResponse = {
  rails: RailStatus[];
  /** Per-store: a rail can be live at the org and switched off for one storefront. */
  stores: {
    id: number;
    slug: string;
    name: string;
    enabled: { x402: boolean; stripe: boolean };
    walletAddressOverride: string | null;
  }[];
  /**
   * **Always null, and that is the answer rather than a gap.** Markii never
   * holds merchant funds (D4), so balances and payouts belong to the
   * merchant's Stripe account — restating them here would
   * publish a number Markii does not own and cannot keep in step. x402 has no
   * balance at all; it settles on-chain to their wallet.
   *
   * Render `balancesNote` and link out. What Markii *does* own — orders, net
   * sales, refunds across every rail, the threshold meter — is under Orders →
   * Settlements and `getBillingUsage()`.
   */
  balances: null;
  balancesNote: string;
};

export function getPayments(init?: RequestInit) {
  return apiGet<PaymentsResponse>("/api/payments", undefined, init);
}

/**
 * Set where payments are received. **Requires step-up MFA** — expect
 * `403 MFA_REQUIRED`, prompt for the code, then retry.
 *
 * Stripe is not configured here; it connects through OAuth
 * (`startStripeConnect`), because Markii never accepts a merchant's secret key.
 */
export function connectRail(
  rail: "x402",
  config: { walletAddress: string },
  init?: RequestInit,
) {
  return apiPut<RailStatus>(`/api/integrations/${rail}`, config, init);
}

/**
 * Stop accepting payments on a rail. **Requires step-up MFA.** `renewals: "end"`
 * also stops every membership renewing on the merchant's own Stripe account, for
 * good; `409` with `details.reason: "renewal_not_stopped"` when Stripe did not
 * confirm all of them, and then Stripe is still connected. Safe to try again.
 */
export function disconnectRail(rail: PaymentRail, renewals: "keep" | "end" = "keep", init?: RequestInit) {
  return apiDelete<RailStatus & { renewalsEnded: number }>(`/api/integrations/${rail}?renewals=${renewals}`, init);
}

/**
 * Markii Payments (D56) — the Stripe account Markii opens for a merchant who
 * does not bring one. All three **require step-up MFA**.
 *
 * Opening is safe to repeat: with an account already open it re-reads Stripe, so
 * call it again when the merchant leaves the onboarding screen.
 */
export function openManagedAccount(country: string): Promise<StripeRail> {
  return resultOf<StripeRail>("payments.openManagedAccount", { country });
}

/** Moves new card payments to it. `409` until Stripe has enabled charges there. */
export function switchToManagedAccount(): Promise<StripeRail> {
  return resultOf<StripeRail>("payments.useManagedAccount", {});
}

/** A short-lived secret for Stripe's embedded screens. Never store it. */
export function openManagedSession() {
  return resultOf<{ clientSecret: string; publishableKey: string }>("payments.openManagedSession", {});
}

async function resultOf<T>(actionId: string, input: unknown): Promise<T> {
  const { result } = await invokeAction<T>(actionId, input);
  if (result == null) throw new Error(`${actionId} returned nothing`);
  return result;
}

/** A rail's status as an action returns it: without `rail` and `canAcceptPayments`. */
export type StripeRail = Omit<RailStatus, "rail" | "canAcceptPayments">;
