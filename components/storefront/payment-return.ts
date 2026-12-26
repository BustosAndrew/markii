/**
 * Leaving the cart page to pay, and coming back (D101).
 *
 * Klarna, Cash App, bank payments and the like finish on their own page. Stripe
 * sends the shopper back to `paymentReturnUrl` and adds what happened to it.
 *
 * The checkout travels in the address, not in browser storage: a phone's payment
 * app may return to a different browser from the one that left. It gives nothing
 * away that Stripe's own parameters beside it do not.
 */

/** Stands in for a checkout id when a membership was being paid for, which has none. */
export const MEMBERSHIP_RETURN = "membership";

const PARAMS = ["checkout", "payment_intent", "payment_intent_client_secret", "redirect_status"];

export type PaymentReturn = {
  /** The checkout session's id, or `MEMBERSHIP_RETURN`. */
  checkout: string;
  paymentIntentId: string;
  /**
   * What Stripe put in the address. Anyone can type one, so it only picks the
   * words when nobody better can be asked; an order comes from the server.
   */
  outcome: "succeeded" | "failed" | "pending";
};

/** This page as the shopper sees it: their language, and the store's own domain if it has one. */
export function paymentReturnUrl(checkout: string): string {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set("checkout", checkout);
  return url.toString();
}

export function readPaymentReturn(): PaymentReturn | null {
  const query = new URLSearchParams(window.location.search);
  const checkout = query.get("checkout");
  const paymentIntentId = query.get("payment_intent");
  if (!checkout || !paymentIntentId) return null;
  const status = query.get("redirect_status");
  return { checkout, paymentIntentId, outcome: status === "succeeded" || status === "failed" ? status : "pending" };
}

/** Takes the parameters out of the address, so a reload or a shared link does not carry them. */
export function clearPaymentReturn() {
  const url = new URL(window.location.href);
  for (const name of PARAMS) url.searchParams.delete(name);
  window.history.replaceState({}, "", url.toString());
}
