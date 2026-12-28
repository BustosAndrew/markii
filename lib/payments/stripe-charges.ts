import "server-only";

/**
 * Card charges via Stripe Connect Standard (§18.4).
 *
 * **Direct charges on the merchant's own account.** The PaymentIntent is created
 * with `Stripe-Account: acct_…`, so the charge belongs to the merchant, settles
 * into their balance, and pays out to their bank. Markii never holds their money
 * (`docs/PLAN.md` §3).
 *
 * **`application_fee_amount` carries Markii's sales fee, and nothing else** (D59,
 * which reversed D4's "never"). It is the marginal fee above the plan's threshold
 * worked out in `lib/billing/sale-fee.ts`: zero below the threshold, identical on
 * the merchant's own Stripe account and on Markii Payments, and paid by the
 * merchant out of their payout. The shopper's price never moves. Stripe's own
 * processing fee is separate and never marked up.
 *
 * Hand-rolled over `fetch`, like the OAuth and webhook-signature code. The
 * surface is one call; the SDK's value is in the parts of Stripe this codebase
 * does not touch.
 */

import { matchedPublishableKey } from "../stripe-mode";
import { READ_TIMEOUT_MS, stripeFetch } from "../http/outbound";
import { noteAfterAnswer } from "../server-errors";

const PAYMENT_INTENTS = "https://api.stripe.com/v1/payment_intents";

export type ChargeStart =
  | {
      ok: true;
      paymentIntentId: string;
      clientSecret: string;
      publishableKey: string | null;
      /** False when Stripe would not carry Markii's sales fee and the payment was opened without it. */
      salesFeeTaken: boolean;
    }
  | {
      ok: false;
      reason: string;
      /** Stripe takes no payment this small. The shopper is told so in their own language (D143). */
      tooSmall?: boolean;
    };

/** No shopper can pay by card while this lasts, on any store, so Markii hears at once (D151). */
const stripeIsDown = () =>
  noteAfterAnswer(new Error("Stripe did not answer when a shopper went to pay."), {
    method: "POST",
    path: "/_sites/[site]/api/checkout/session",
  });

/**
 * Opens a PaymentIntent for a checkout.
 *
 * `amountMinor` is passed through **unscaled**. Stripe expects the currency's
 * smallest unit, which is exactly what the rest of this codebase stores, so
 * there is no conversion here and must never be one — a `/100` would overcharge
 * a JPY shopper a hundredfold (D31).
 */
export async function createPaymentIntent(input: {
  accountId: string;
  amountMinor: number;
  /** Markii's sales fee on this payment (D59), out of `amountMinor` and never on top of it. */
  salesFeeMinor: number;
  currency: string;
  /** The checkout session this pays for. Doubles as the idempotency key. */
  sessionId: string;
  siteId: number;
  email: string | null;
}, retryingWithoutFee = false): Promise<ChargeStart> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return { ok: false, reason: "Markii has no Stripe credentials configured." };

  const body = new URLSearchParams({
    amount: String(input.amountMinor),
    currency: input.currency.toLowerCase(),
    /** Lets the merchant's own Stripe settings decide which methods are offered. */
    "automatic_payment_methods[enabled]": "true",
    /**
     * The link back from a Stripe event to a Markii checkout. The webhook also
     * matches on `checkout_sessions.payment_reference`; metadata is what makes
     * the connection legible from the *merchant's* Stripe dashboard, where they
     * will be looking when they ask why a payment exists.
     */
    "metadata[markii_session_id]": input.sessionId,
    "metadata[markii_site_id]": String(input.siteId),
  });
  if (input.email) body.set("receipt_email", input.email);
  if (input.salesFeeMinor > 0) body.set("application_fee_amount", String(input.salesFeeMinor));

  let res: Response;
  try {
    res = await stripeFetch(PAYMENT_INTENTS, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Bearer ${secret}`,
        /** Direct charge: this belongs to the merchant, not to Markii. */
        "Stripe-Account": input.accountId,
        /**
         * Keyed on the checkout session, so a retried session creation reuses
         * the same PaymentIntent instead of opening a second one. Two intents
         * for one basket is two authorisations on a shopper's card.
         */
        "Idempotency-Key": `markii_checkout_${input.sessionId}${retryingWithoutFee ? "_nofee" : ""}`,
      },
      body: body.toString(),
    });
  } catch (e) {
    await stripeIsDown();
    return { ok: false, reason: e instanceof Error ? e.message : "Could not reach Stripe." };
  }
  if (res.status >= 500) await stripeIsDown();

  const json = (await res.json().catch(() => ({}))) as {
    id?: string;
    client_secret?: string;
    error?: { message?: string; code?: string; param?: string };
  };

  /**
   * Some countries do not let a platform take a fee from an account there. That is
   * between Markii and Stripe: the merchant still gets their sale and Markii goes
   * without, rather than a shopper being turned away over a fee they never see.
   */
  if (!res.ok && input.salesFeeMinor > 0 && json.error?.param === "application_fee_amount") {
    console.error(`[sales-fee] checkout ${input.sessionId}: ${json.error.message ?? res.status}`);
    return createPaymentIntent({ ...input, salesFeeMinor: 0 }, true);
  }

  if (!res.ok || !json.id || !json.client_secret) {
    // Stripe's own wording. "Your account cannot currently make live charges"
    // is actionable; a generic failure is not.
    return {
      ok: false,
      reason: json.error?.message ?? `Stripe returned ${res.status}.`,
      tooSmall: json.error?.code === "amount_too_small",
    };
  }

  return {
    ok: true,
    paymentIntentId: json.id,
    clientSecret: json.client_secret,
    /**
     * Needed by Stripe-hosted Elements in the browser, which is the only place
     * card details may ever go (PCI SAQ-A). Null is a real state — the rail is
     * unusable without it, and saying so beats rendering an empty card form.
     *
     * **Null also covers a key from the other mode**, which is the more
     * dangerous case because it looks configured. A `pk_live_` cannot confirm a
     * PaymentIntent opened by an `sk_test_`, so the shopper's card would be
     * rejected by Stripe *after* stock was reserved for them — see
     * `lib/stripe-mode.ts`.
     */
    publishableKey: matchedPublishableKey(),
    salesFeeTaken: !retryingWithoutFee,
  };
}

/**
 * What became of a payment Markii tried to call off.
 *
 * - `canceled` — it can never be paid now;
 * - `paid` / `in_flight` — too late: the money moved, or may still;
 * - `unknown` — Stripe did not say, so it must be treated as still payable.
 */
export type CancelOutcome = "canceled" | "paid" | "in_flight" | "unknown";

/**
 * Cancels an unpaid PaymentIntent on the merchant's account, so a checkout the
 * shopper has replaced cannot be paid as well as its replacement.
 *
 * Stripe refuses to cancel one that has succeeded or is processing, and answers
 * an error for one already cancelled — three very different facts behind one
 * failure — so anything but a clean cancel is settled by reading the intent.
 */
export async function cancelPaymentIntent(
  accountId: string,
  paymentIntentId: string,
): Promise<CancelOutcome> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return "unknown";

  try {
    const res = await stripeFetch(`${PAYMENT_INTENTS}/${encodeURIComponent(paymentIntentId)}/cancel`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Bearer ${secret}`,
        "Stripe-Account": accountId,
      },
      body: "cancellation_reason=abandoned",
      // A shopper is waiting, and the read below settles a lost answer.
    }, READ_TIMEOUT_MS);
    const json = (await res.json().catch(() => ({}))) as { status?: string };
    if (res.ok && json.status === "canceled") return "canceled";
  } catch {
    // Unreachable, or a lost answer. The read below decides.
  }

  const intent = await retrievePaymentIntent(accountId, paymentIntentId);
  if (!intent.ok) return "unknown";
  if (intent.paid) return "paid";
  if (intent.status === "canceled") return "canceled";
  if (intent.status === "processing" || intent.status === "requires_capture") return "in_flight";
  return "unknown";
}

export type IntentStatus = {
  ok: true;
  status: string;
  amountMinor: number;
  currency: string;
  /** True only for `succeeded` — the one status that means money moved. */
  paid: boolean;
} | {
  ok: false;
  reason: string;
  /** Stripe has no such payment for us, or no longer lets us see it. Asking again will not help. */
  gone?: boolean;
};

/**
 * Reads a PaymentIntent back from Stripe.
 *
 * **Completion never trusts the caller.** A browser posting "it worked" is a
 * free-goods bug, exactly as it would be on the x402 rail where the transaction
 * hash is verified on-chain. The authority for whether money moved is Stripe,
 * and this is how we ask.
 *
 * Read against the **connected account**, because that is where a direct charge
 * lives — retrieving it with the platform key alone finds nothing.
 */
export async function retrievePaymentIntent(
  accountId: string,
  paymentIntentId: string,
): Promise<IntentStatus> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return { ok: false, reason: "Markii has no Stripe credentials configured." };

  try {
    const res = await stripeFetch(`${PAYMENT_INTENTS}/${encodeURIComponent(paymentIntentId)}`, {
      headers: { authorization: `Bearer ${secret}`, "Stripe-Account": accountId },
    });
    const json = (await res.json().catch(() => ({}))) as {
      status?: string;
      amount?: number;
      currency?: string;
      error?: { message?: string; code?: string };
    };
    if (!res.ok || !json.status) {
      return {
        ok: false,
        reason: json.error?.message ?? `Stripe returned ${res.status}.`,
        gone: json.error?.code === "resource_missing" || json.error?.code === "account_invalid",
      };
    }
    return {
      ok: true,
      status: json.status,
      amountMinor: json.amount ?? 0,
      currency: (json.currency ?? "").toUpperCase(),
      paid: json.status === "succeeded",
    };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Could not reach Stripe." };
  }
}
