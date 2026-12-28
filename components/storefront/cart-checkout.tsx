"use client";

import { Fragment, useEffect, useState } from "react";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { formatMinor as formatMinorIn, percentText } from "@markii/renderer/money";
import { languageInfo } from "@markii/renderer/languages";
import { fill, fillNodes, labelsFor, type StoreLabels } from "@markii/renderer/i18n";

type CartLabels = StoreLabels["cart"];
const ENGLISH = labelsFor(undefined).cart;
import {
  applyDiscount,
  clearCartToken,
  completeCheckoutSession,
  createCheckoutSession,
  createSubscriptionCheckout,
  ensureCart,
  getCart,
  isSignInRequired,
  isSubscriptionCheckoutRequired,
  patchCart,
  quoteShippingRates,
  readCartToken,
  writeCartToken,
  removeDiscount,
  type CartIssue,
  type StorefrontCart,
  setCartLanguage,
} from "@/lib/api/storefront-cart";
import { canDeliverTo } from "@/lib/address";
import { ApiClientError } from "@/lib/api/types";
import { AddOnOptionSelect, firstOption } from "./add-on-option";
import { AddressFields, addressDraft, draftComplete, draftSaved, type AddressDraft } from "./address-fields";
import { MEMBERSHIP_RETURN, clearPaymentReturn, paymentReturnUrl, readPaymentReturn, type PaymentReturn } from "./payment-return";
import "./cart-island.css";

/**
 * The cart's blocking problems in the shopper's language, one per line.
 *
 * Worded from each line's own issues so the item can be named — its title is
 * already in the shopper's language. `cart.issues` is the fallback for a
 * server that does not send them per line.
 */
export function issueMessages(cart: StorefrontCart, l: CartLabels): string[] {
  const out: string[] = [];
  for (const line of cart.lines) {
    for (const issue of line.issues ?? []) {
      const addOnId = "addOnId" in issue ? issue.addOnId : undefined;
      const addOn = line.addOns?.find((a) => a.productId === addOnId);
      const message = issueMessage(issue, addOn?.name ?? line.title, l);
      if (message) out.push(message);
    }
  }
  if (out.length > 0) return out;
  return cart.issues.map((issue) => issueMessage(issue, "", l) ?? "").filter(Boolean);
}

function issueMessage(issue: CartIssue, item: string, l: CartLabels): string | null {
  switch (issue.code) {
    case "price_changed":
      return null;
    case "insufficient_stock":
      return fill(l.issueStock, { item, available: issue.available, requested: issue.requested });
    case "add_on_option":
      return fill(l.issueAddOnOption, { item });
    case "unavailable":
      if (issue.cause === "removed" || !item) return l.issueRemoved;
      if (issue.cause === "option_needed") return fill(l.issueAddOnOption, { item });
      if (issue.cause === "option_gone") return fill(l.issueOptionGone, { item });
      if (issue.cause === "currency_changed") return fill(l.issueCurrencyChanged, { item });
      if (issue.cause === "add_on_currency") return fill(l.issueAddOnCurrency, { item });
      return fill(l.issueNotForSale, { item });
  }
}

type LineAddOn = NonNullable<StorefrontCart["lines"][number]["addOns"]>[number];

/**
 * A line's add-on choice as `setAddOns` takes it: the whole of it, so one change
 * must resend the rest. A required add-on is in it only for its option.
 */
function choiceOf(addOns: LineAddOn[], change: { productId: number; variantId?: number; remove?: boolean }) {
  const optional = addOns.filter((a) => !a.mandatory).map((a) => a.productId);
  const listed = optional.includes(change.productId);
  const required = addOns.some((a) => a.mandatory && a.productId === change.productId);
  const addOnIds = change.remove
    ? optional.filter((id) => id !== change.productId)
    : listed || required
      ? optional
      : [...optional, change.productId];
  const addOnVariantIds = [
    ...addOns.flatMap((a) => (a.productId !== change.productId && a.variants && a.variantId != null ? [a.variantId] : [])),
    ...(change.variantId !== undefined && !change.remove ? [change.variantId] : []),
  ];
  return { addOnIds, ...(addOnVariantIds.length ? { addOnVariantIds } : {}) };
}

const stripeCache = new Map<string, Promise<Stripe | null>>();

function stripeFor(publishableKey: string, accountId?: string) {
  const cacheKey = `${publishableKey}:${accountId ?? ""}`;
  let cached = stripeCache.get(cacheKey);
  if (!cached) {
    cached = loadStripe(
      publishableKey,
      accountId ? { stripeAccount: accountId } : undefined,
    );
    stripeCache.set(cacheKey, cached);
  }
  return cached;
}

/** Stripe's payment form in the shopper's language; Stripe takes these codes as they are, Portuguese as `pt-BR`. */
function stripeLocale(lang: string): "auto" | "en" | "es" | "fr" | "de" | "it" | "pt-BR" | "ja" {
  return lang === "pt" ? "pt-BR" : lang === "en" || lang === "es" || lang === "fr" || lang === "de" || lang === "it" || lang === "ja" ? lang : "auto";
}

/** Stripe's status for a payment the server would not turn into an order, or null when it could not say. */
function paymentStatusOf(err: unknown): string | null {
  const status = err instanceof ApiClientError ? (err.details as { paymentStatus?: unknown } | undefined)?.paymentStatus : null;
  return typeof status === "string" ? status : null;
}

type Settled =
  | { kind: "order"; number: number; heldFor: string | null }
  | { kind: "membership" }
  | { kind: "waiting"; message: string }
  | { kind: "not_paid" };

/**
 * Drops the cart that was just paid for, and only that one: a phone's payment app
 * can return to another browser, holding another cart. A paid cart no longer opens.
 */
async function forgetPaidCart() {
  const token = readCartToken();
  if (!token) return;
  await getCart(token).catch((err) => {
    if (err instanceof ApiClientError) clearCartToken();
  });
}

function StripePay({
  mode,
  sessionId,
  startWithCard,
  onOrderDone,
  onSubscriptionDone,
  onBusy,
  l,
}: {
  l: CartLabels;
  /** True while a payment is confirming, and for good once one has been taken. */
  onBusy: (busy: boolean) => void;
  mode: "order" | "subscription";
  sessionId: string | null;
  /** Set when the first payment is free: a card is saved, not charged, and this starts the membership on it (D114). */
  startWithCard?: (setupIntentId: string) => Promise<unknown>;
  onOrderDone: (orderNumber: number) => void;
  onSubscriptionDone: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The payment Stripe accepted, while its order is still unconfirmed. Pressing again must only ask, never pay (D96). */
  const [accepted, setAccepted] = useState<{ id: string; settled: boolean } | null>(null);
  /** The SetupIntent of a card already saved, while its membership has not started. Pressing again only asks for that. */
  const [saved, setSaved] = useState<string | null>(null);

  async function confirmOrder(payment: { id: string; settled: boolean }) {
    try {
      const done = await completeCheckoutSession(sessionId!, { paymentReference: payment.id });
      clearCartToken();
      onOrderDone(done.orderNumber);
    } catch (err) {
      // A bank debit has not arrived yet.
      setError(
        payment.settled
          ? l.paidNotConfirmed
          : paymentStatusOf(err) === "processing"
            ? l.paymentProcessing
            : err instanceof Error
              ? err.message
              : l.paymentFailed,
      );
    }
  }

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    // Once Stripe has the money, "Change cart" must stay off: it would lead to paying twice.
    let taken = accepted !== null;
    try {
      if (accepted) return await confirmOrder(accepted);
      if (startWithCard) {
        let card = saved;
        if (!card) {
          const result = await stripe.confirmSetup({
            elements,
            confirmParams: { return_url: paymentReturnUrl(MEMBERSHIP_RETURN) },
            redirect: "if_required",
          });
          if (result.error) {
            setError(result.error.message ?? l.paymentFailed);
            return;
          }
          card = result.setupIntent.id;
          setSaved(card);
        }
        await startWithCard(card);
        clearCartToken();
        onSubscriptionDone();
        return;
      }
      const result = await stripe.confirmPayment({
        elements,
        /**
         * Klarna, Cash App, bank payments and others finish on their own page and
         * send the shopper back here (D101). Without this Stripe refuses them.
         */
        confirmParams: { return_url: paymentReturnUrl(mode === "subscription" ? MEMBERSHIP_RETURN : (sessionId ?? "")) },
        redirect: "if_required",
      });
      if (result.error) {
        // Called off for a checkout opened since (D99). Stripe's own words for it mean nothing to a shopper.
        const replaced = result.error.payment_intent?.status === "canceled";
        setError(replaced ? l.checkoutReplaced : (result.error.message ?? l.paymentFailed));
        return;
      }
      taken = true;
      if (mode === "subscription") {
        // Membership is granted by invoice.paid — never claim access here.
        clearCartToken();
        onSubscriptionDone();
        return;
      }
      const pi =
        typeof result.paymentIntent?.id === "string"
          ? result.paymentIntent.id
          : null;
      if (!pi || !sessionId) {
        setError(l.noPaymentId);
        return;
      }
      const payment = { id: pi, settled: result.paymentIntent?.status === "succeeded" };
      setAccepted(payment);
      await confirmOrder(payment);
    } catch (err) {
      setError(err instanceof Error ? err.message : l.paymentFailed);
    } finally {
      setBusy(false);
      if (!taken) onBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void pay(e)} className="sf-checkout-pay">
      {accepted || saved ? null : <PaymentElement />}
      {error ? <p className="sf-error">{error}</p> : null}
      <button type="submit" className="sf-btn" disabled={!stripe || busy}>
        {busy ? l.paying : accepted ? l.checkAgain : mode === "subscription" ? l.subscribe : l.payNow}
      </button>
    </form>
  );
}

export function CartCheckout({
  homeHref,
  accountHref,
  rails,
  labels: l = ENGLISH,
  lang = "en",
  contentLanguage = null,
}: {
  homeHref: string;
  accountHref: string;
  rails: { stripe: boolean; x402: boolean };
  /** The storefront's language (`@markii/renderer/i18n`) — the page passes its own. */
  labels?: CartLabels;
  /** Also Stripe's payment form's language. */
  lang?: string;
  /**
   * The page's translated-content language (`contentLanguage(data)`), or null
   * for the store's own — the cart API is then called under `/{code}/` and
   * names its lines in that language (D55).
   */
  contentLanguage?: string | null;
}) {
  // Before any effect fetches: every cart call on this page goes out in the
  // page's language. Idempotent, so re-rendering is harmless.
  setCartLanguage(contentLanguage);
  /** Amounts in the page language's format — what the product page shows (`formatPrice`). */
  const locale = languageInfo(lang).locale;
  const words = labelsFor(lang);
  const formatMinor = (amountMinor: number, currency: string) => formatMinorIn(amountMinor, currency, locale);
  const [cart, setCart] = useState<StorefrontCart | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState<AddressDraft>(() => addressDraft(null));
  const [rail, setRail] = useState<"stripe" | "x402">(
    rails.stripe ? "stripe" : "x402",
  );
  const [stripePay, setStripePay] = useState<{
    mode: "order" | "subscription";
    sessionId: string | null;
    clientSecret: string;
    publishableKey: string;
    accountId?: string;
    note?: string;
    saveCard?: boolean;
  } | null>(null);
  const [x402Pay, setX402Pay] = useState<{
    sessionId: string;
    payTo?: string;
    totalMinor: number;
    currency: string;
  } | null>(null);
  const [txHash, setTxHash] = useState("");
  const [orderNumber, setOrderNumber] = useState<number | null>(null);
  const [membershipHeldFor, setMembershipHeldFor] = useState<string | null>(null);
  const [subscriptionStarted, setSubscriptionStarted] = useState<false | "paid" | "free">(false);
  /** Back from the payment's own page with no order to show yet: the reason, and what "Check again" asks about. */
  const [waiting, setWaiting] = useState<{ back: PaymentReturn; message: string } | null>(null);

  /** Said at the top of the cart, where someone who has just come back is looking. */
  const [notPaid, setNotPaid] = useState(false);

  /** What became of a payment the shopper has just come back from (D101). `not_paid` leaves the cart as it was. */
  async function settleReturn(back: PaymentReturn): Promise<Settled> {
    if (back.checkout === MEMBERSHIP_RETURN) {
      // Nothing here can ask about it: access starts when Stripe reports the invoice paid.
      return back.outcome === "failed" ? { kind: "not_paid" } : { kind: "membership" };
    }
    try {
      const done = await completeCheckoutSession(back.checkout, { paymentReference: back.paymentIntentId });
      return { kind: "order", number: done.orderNumber, heldFor: done.membershipHeldFor ?? null };
    } catch (err) {
      const status = paymentStatusOf(err);
      // Stripe was asked, and says no money can come of it. Any other answer might still, so it never says "not charged".
      if (status === "requires_payment_method" || status === "canceled") return { kind: "not_paid" };
      if (status !== "processing" && back.outcome === "failed") return { kind: "not_paid" };
      const paid = status === null && back.outcome === "succeeded";
      return { kind: "waiting", message: paid ? l.paidNotConfirmed : l.paymentProcessing };
    }
  }

  /** Shows it. False when the cart should be shown instead. */
  function showSettled(back: PaymentReturn, settled: Settled): boolean {
    setWaiting(settled.kind === "waiting" ? { back, message: settled.message } : null);
    if (settled.kind === "order") {
      setMembershipHeldFor(settled.heldFor);
      setOrderNumber(settled.number);
    }
    if (settled.kind === "membership") {
      clearCartToken();
      setSubscriptionStarted("paid");
    }
    setNotPaid(settled.kind === "not_paid");
    return settled.kind !== "not_paid";
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const back = readPaymentReturn();
      if (back) {
        const settled = await settleReturn(back);
        if (cancelled) return;
        // Only now: a reload before this point simply asks again.
        clearPaymentReturn();
        const shown = showSettled(back, settled);
        if (shown) {
          setLoading(false);
          if (settled.kind === "order") await forgetPaidCart();
          return;
        }
      }

      /**
       * `?recover=<token>` adopts a cart from an abandoned-cart email (§24).
       *
       * Without this the recovery link would land on an empty cart — the token
       * lives in a cookie, and a shopper opening the mail on their phone has a
       * different one. Adopting **overwrites** whatever is in the cookie: they
       * clicked a link asking for that specific cart, and silently showing them
       * a different one would be worse than the mail not working at all.
       *
       * The parameter is stripped from the URL afterwards so the cart token —
       * which is a bearer credential for the cart — does not sit in history, get
       * copy-pasted, or leak through a `Referer` header.
       */
      const recover = new URLSearchParams(window.location.search).get("recover");
      if (recover) {
        writeCartToken(recover);
        const clean = new URL(window.location.href);
        clean.searchParams.delete("recover");
        window.history.replaceState({}, "", clean.toString());
      }

      const token = readCartToken();
      if (!token) {
        if (!cancelled) {
          setCart(null);
          setLoading(false);
        }
        return;
      }
      try {
        const next = await getCart(token);
        if (!cancelled) {
          setCart(next);
          if (next.email) setEmail(next.email);
          setAddress(addressDraft(next.shippingAddress));
        }
      } catch {
        if (!cancelled) {
          clearCartToken();
          setCart(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Once, for the page as it was opened. The labels do not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(fn: () => Promise<StorefrontCart>) {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      setCart(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : l.somethingWrong);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="sf-muted">{l.loading}</p>;
  }

  if (subscriptionStarted) {
    return (
      <div className="sf-cart-island">
        <h1 className="sf-title">{l.subscriptionStarted}</h1>
        <p>{subscriptionStarted === "free" ? l.freeStartConfirming : l.subscriptionConfirming}</p>
        <p className="sf-muted">{l.membershipTermsEmailing}</p>
        <p className="sf-muted">{fillNodes(l.manageRenewals, { link: <a href={accountHref}>{l.accountLink}</a> })}</p>
        <a className="sf-btn" href={homeHref}>
          {l.backToStore}
        </a>
      </div>
    );
  }

  if (orderNumber != null) {
    return (
      <div className="sf-cart-island">
        <h1 className="sf-title">{l.thankYou}</h1>
        <p>{fill(l.orderConfirmed, { id: orderNumber })}</p>
        {membershipHeldFor ? (
          <p>
            {fill(l.membershipHeld, { email: membershipHeldFor })}{" "}
            <a href={accountHref}>{words.members.signInOrCreate}</a>
          </p>
        ) : null}
        <a className="sf-btn" href={homeHref}>
          {l.backToStore}
        </a>
      </div>
    );
  }

  if (waiting) {
    return (
      <div className="sf-cart-island">
        <h1 className="sf-title">{l.checkout}</h1>
        <p>{waiting.message}</p>
        <button
          type="button"
          className="sf-btn"
          disabled={busy}
          onClick={() =>
            void (async () => {
              setBusy(true);
              const settled = await settleReturn(waiting.back);
              if (settled.kind === "order") await forgetPaidCart();
              // Not paid after all, so the cart is theirs again.
              if (!showSettled(waiting.back, settled)) setCart(await getCart(readCartToken() ?? "").catch(() => null));
              setBusy(false);
            })()
          }
        >
          {l.checkAgain}
        </button>
      </div>
    );
  }

  if (!cart || cart.lines.length === 0) {
    return (
      <div className="sf-cart-island">
        <h1 className="sf-title">{l.yourCart}</h1>
        {notPaid ? <p className="sf-error" role="alert">{l.paymentNotTaken}</p> : null}
        <p className="sf-muted">{l.empty}</p>
        <a className="sf-btn" href={homeHref}>
          {l.continueShopping}
        </a>
      </div>
    );
  }

  const delivered = cart.shippingState !== "not_required";
  /**
   * Paying sends the parcel to the address the cart holds, so one that was typed
   * and not saved, or saved without a name, stops here rather than going to the
   * wrong place.
   */
  const addressReady =
    !delivered || (canDeliverTo(cart.shippingAddress) && draftComplete(address, true) && draftSaved(address, cart.shippingAddress));
  const rateChosen = cart.shippingRates.some((r) => r.id === cart.shippingRateId);

  /**
   * What the shopper is actually waiting on when the total is provisional.
   *
   * This used to read \"Complete shipping to continue\" for **every** provisional
   * total, but `totalState` goes provisional when shipping *or* tax cannot be
   * calculated. On a store whose tax provider cannot answer — Stripe Tax
   * selected but not connected, say — that sent the shopper back to an
   * address form that was already correct, with nothing they could do to make
   * the button work. Tax became a much more reachable blocker when Stripe Tax
   * shipped, which is what made the misdirection worth fixing.
   *
   * Tax is named first: a shopper can *act* on a missing shipping selection, and
   * cannot act on a store's tax configuration at all, so if both are unresolved
   * the one that needs the merchant is the honest thing to surface.
   */
  const blockedLabel =
    cart.tax.state === "not_configured"
      ? l.taxOnHold
      : l.completeShipping;

  /**
   * Tax that is already inside the listed prices, or null when it is added on top.
   *
   * On a tax-inclusive store `tax.amountMinor` is zero **by design** — the
   * money is in the line prices — so the only record of what was charged is
   * the breakdown. Showing the zero alone would tell a shopper no tax applied.
   */
  const includedTaxMinor =
    cart.tax.state === "calculated" &&
    cart.tax.amountMinor === 0 &&
    cart.tax.breakdown.length > 0
      ? cart.tax.breakdown.reduce((sum, row) => sum + row.amountMinor, 0)
      : null;

  /**
   * x402 settles in dollar-pegged USDC with no FX, so it is offered for USD
   * carts only — the server refuses the rest (`x402SettlesCurrency` in
   * `lib/x402.ts`, not imported here because it would ship viem to shoppers).
   */
  const x402Settles = ["USD", "USDC"].includes(cart.currency.toUpperCase());
  const availableRails = (
    [
      rails.stripe ? ("stripe" as const) : null,
      rails.x402 && x402Settles ? ("x402" as const) : null,
    ] as const
  ).filter(Boolean) as ("stripe" | "x402")[];

  /** Nothing due (D96): the order is placed as it is, whatever payments the store takes. */
  const free = cart.totalState === "final" && cart.totalMinor === 0 && !cart.renewal;

  /**
   * Opening payment freezes the quote on the server, so nothing that moves the
   * total may be edited beside it: ticking an add-on then showed a new total
   * over a payment form still charging the old one. "Change cart" closes the
   * payment; paying again opens a fresh quote.
   */
  const paymentOpen = stripePay != null || x402Pay != null;
  const locked = busy || paymentOpen;

  const setAddOn = (line: StorefrontCart["lines"][number], change: Parameters<typeof choiceOf>[1]) =>
    void run(() => patchCart(cart.token, { setAddOns: { lineId: line.id, ...choiceOf(line.addOns ?? [], change) } }));
  const optionPicker = (line: StorefrontCart["lines"][number], a: LineAddOn | undefined) =>
    a?.variants ? (
      <AddOnOptionSelect
        name={a.name}
        options={a.variants}
        value={a.variantId ?? null}
        placeholder={words.forms.choose}
        locale={locale}
        outOfStock={words.product.outOfStock}
        onChange={(variantId) => setAddOn(line, { productId: a.productId, variantId })}
        currency={cart.currency}
        disabled={locked}
      />
    ) : null;

  return (
    <div className="sf-cart-island sf-cart-layout">
      <div>
        <h1 className="sf-title">{l.yourCart}</h1>
        {notPaid ? <p className="sf-error" role="alert">{l.paymentNotTaken}</p> : null}
        <ul className="sf-list">
          {cart.lines.map((line) => (
            <li key={line.id}>
              <span>
                {line.title} × {line.quantity}
                {/*
                  The line total includes them, so they are named — it would
                  otherwise read dearer than the product page. One the line could
                  carry is a checkbox instead, so a choice can change without
                  removing the item and starting again.
                */}
                {(line.addOns ?? [])
                  .filter((a) => a.mandatory || !(line.optionalAddOns ?? []).some((o) => o.productId === a.productId))
                  .map((a) => (
                    <span key={a.productId} className="sf-muted sf-addon">
                      <br />+ {a.name} ({formatMinor(a.unitPriceMinor, cart.currency)}) {optionPicker(line, a)}
                    </span>
                  ))}
                {(line.optionalAddOns ?? []).map((o) => {
                  const added = (line.addOns ?? []).find((a) => !a.mandatory && a.productId === o.productId);
                  const on = added !== undefined;
                  return (
                    <Fragment key={o.productId}>
                      <label className="sf-muted sf-addon sf-addon-choice">
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={locked}
                          onChange={() =>
                            setAddOn(line, {
                              productId: o.productId,
                              remove: on,
                              variantId: o.variants ? firstOption(o.variants) : undefined,
                            })
                          }
                        />{" "}
                        {fill(l.addOn, { name: o.name, price: formatMinor(added?.unitPriceMinor ?? o.unitPriceMinor, cart.currency) })}
                      </label>
                      {optionPicker(line, added)}
                    </Fragment>
                  );
                })}
              </span>
              <span className="sf-price">
                {formatMinor(line.lineTotalMinor, cart.currency)}
              </span>
              <button
                type="button"
                className="sf-link"
                disabled={locked}
                onClick={() =>
                  void run(() =>
                    patchCart(cart.token, {
                      setQuantity: { lineId: line.id, quantity: 0 },
                    }),
                  )
                }
              >
                {l.remove}
              </button>
            </li>
          ))}
        </ul>

        <dl className="sf-totals">
          <div>
            <dt>{l.subtotal}</dt>
            <dd>{formatMinor(cart.subtotalMinor, cart.currency)}</dd>
          </div>
          <div>
            <dt>{l.discount}</dt>
            <dd>{formatMinor(cart.discount.amountMinor, cart.currency)}</dd>
          </div>
          <div>
            <dt>{l.shipping}</dt>
            <dd>
              {cart.shipping.state === "not_configured"
                ? "—"
                : formatMinor(cart.shipping.amountMinor, cart.currency)}
            </dd>
          </div>
          {cart.shipping.note ? (
            <div className="sf-component-note">
              <dt />
              <dd className="sf-muted">{cart.shipping.note}</dd>
            </div>
          ) : null}
          <div>
            {/*
              Tax-inclusive stores charge nothing extra, so `amountMinor` is zero
              by design and the real figure lives only in the breakdown. Printing
              the zero on its own would tell a shopper no tax was charged when it
              was — already inside the price they can see.
            */}
            <dt>{includedTaxMinor != null ? l.taxIncluded : l.tax}</dt>
            <dd>
              {cart.tax.state === "not_configured"
                ? "—"
                : formatMinor(includedTaxMinor ?? cart.tax.amountMinor, cart.currency)}
            </dd>
          </div>
          {/*
            One line per jurisdiction. A single "Tax" figure hides a state rate, a
            city rate, and a district rate that several jurisdictions require to
            be itemised on the receipt.
          */}
          {cart.tax.breakdown.map((row) => (
            <div key={`${row.name}-${row.rateBps}`} className="sf-component-note">
              <dt className="sf-muted">
                {row.name} ({percentText(row.rateBps)}%)
              </dt>
              <dd className="sf-muted">{formatMinor(row.amountMinor, cart.currency)}</dd>
            </div>
          ))}
          {/*
            `not_configured` is the state that refuses the sale, so the reason has
            to be visible — otherwise the shopper meets a checkout that simply
            will not proceed and cannot tell why.
          */}
          {cart.tax.state === "not_configured" && cart.tax.note ? (
            <div className="sf-component-note">
              <dt />
              <dd className="sf-muted">{cart.tax.note}</dd>
            </div>
          ) : null}
          <div className="sf-total">
            <dt>{l.total}</dt>
            <dd>
              {formatMinor(cart.totalMinor, cart.currency)}
              {cart.totalState !== "final" ? (
                <span className="sf-muted"> · {l.provisional}</span>
              ) : null}
            </dd>
          </div>
          {/* The total is the first payment only, so what follows it is said before they pay. */}
          {cart.renewal ? (
            <div className="sf-component-note">
              <dt />
              <dd className="sf-muted">
                {fill(cart.renewal.interval === "year" ? l.renewsYearly : l.renewsMonthly, {
                  amount: fill(cart.tax.amountMinor > 0 ? l.plusTax : "{amount}", {
                    amount: formatMinor(cart.renewal.amountMinor, cart.currency),
                  }),
                })}
                {cart.totalMinor === 0 ? <> {l.freeStart}</> : null}
                {cart.subtotalMinor - cart.discount.amountMinor < cart.renewal.amountMinor ? (
                  <> {l.firstFullPaymentReminder}</>
                ) : null}
              </dd>
            </div>
          ) : null}
        </dl>

        {cart.issues.length > 0 ? (
          <ul className="sf-error">
            {issueMessages(cart, l).map((message, i) => (
              <li key={i}>{message}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="sf-checkout">
        <h2>{l.checkout}</h2>

        <label className="sf-field">
          {l.email}
          <input
            type="email"
            value={email}
            disabled={paymentOpen}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        {cart.customerId === null && cart.lines.some((line) => line.grantsMembership) ? (
          <p className="sf-muted">{l.membershipNote}</p>
        ) : null}

        <fieldset className="sf-fieldset" disabled={paymentOpen}>
          <legend>{l.shippingAddress}</legend>
          <AddressFields
            value={address}
            onChange={setAddress}
            labels={l}
            chooseLabel={words.forms.choose}
            locale={locale}
          />
          <button
            type="button"
            className="sf-btn"
            disabled={busy || !draftComplete(address, delivered)}
            onClick={() =>
              void run(async () => {
                if (email) await patchCart(cart.token, { email });
                const quoted = await quoteShippingRates(cart.token, { address, save: true });
                // The rate picked for the old address may not be offered at the new one.
                const still = quoted.rates.some((r) => r.id === quoted.selectedRateId);
                if (quoted.rates[0] && !still) {
                  return patchCart(cart.token, { shippingRateId: quoted.rates[0].id });
                }
                return getCart(cart.token);
              })
            }
          >
            {l.updateShipping}
          </button>
        </fieldset>

        {cart.shippingRates.length > 0 ? (
          <label className="sf-field">
            {l.shippingRate}
            <select
              value={rateChosen ? (cart.shippingRateId ?? "") : ""}
              disabled={locked}
              onChange={(e) =>
                void run(() =>
                  patchCart(cart.token, {
                    shippingRateId: e.target.value,
                  }),
                )
              }
            >
              {rateChosen ? null : <option value="">{words.forms.choose}</option>}
              {cart.shippingRates.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} — {formatMinor(r.priceMinor, cart.currency)}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="sf-field-row">
          <input
            placeholder={l.discountCode}
            value={code}
            disabled={paymentOpen}
            onChange={(e) => setCode(e.target.value)}
          />
          <button
            type="button"
            className="sf-btn"
            disabled={locked || !code.trim()}
            onClick={() =>
              void run(() => applyDiscount(cart.token, code.trim()))
            }
          >
            {l.apply}
          </button>
        </div>
        {cart.discountCodes.map((c) => {
          const rejected = cart.rejectedCodes.find((r) => r.code === c);
          return (
            <Fragment key={c}>
              <button
                type="button"
                className="sf-link"
                disabled={locked}
                onClick={() => void run(() => removeDiscount(cart.token, c))}
              >
                {fill(l.removeCode, { code: c })}
              </button>
              {rejected ? <p className="sf-muted">{rejected.reason.message}</p> : null}
            </Fragment>
          );
        })}

        {free ? (
          <p className="sf-muted">{l.nothingToPay}</p>
        ) : availableRails.length > 1 ? (
          <fieldset className="sf-fieldset" disabled={locked}>
            <legend>{l.payment}</legend>
            {availableRails.map((r) => (
              <label key={r} className="sf-radio">
                <input
                  type="radio"
                  name="rail"
                  checked={rail === r}
                  onChange={() => setRail(r)}
                />
                {r === "stripe" ? l.card : l.usdc}
              </label>
            ))}
          </fieldset>
        ) : availableRails.length === 1 ? (
          <p className="sf-muted">{availableRails[0] === "stripe" ? l.payingWithCard : l.payingWithUsdc}</p>
        ) : (
          <p className="sf-muted">{fill(l.cannotTakePayment, { currency: cart.currency })}</p>
        )}

        {!stripePay && !x402Pay ? (
          <button
            type="button"
            className="sf-btn"
            disabled={
              busy ||
              !email ||
              cart.totalState !== "final" ||
              !addressReady ||
              cart.issues.length > 0 ||
              (availableRails.length === 0 && !free)
            }
            onClick={() =>
              void (async () => {
                setBusy(true);
                setError(null);
                setNotPaid(false);
                try {
                  await ensureCart();

                  let session;
                  try {
                    session = await createCheckoutSession({
                      cartToken: cart.token,
                      rail,
                      email,
                    });
                  } catch (err) {
                    if (isSubscriptionCheckoutRequired(err)) {
                      if (!rails.stripe) {
                        throw new Error(l.membershipsNeedCard);
                      }
                      let sub;
                      try {
                        sub = await createSubscriptionCheckout({
                          cartToken: cart.token,
                          email,
                        });
                      } catch (subErr) {
                        /**
                         * A membership needs an account, so point at it. On
                         * the code, not the wording: the message is in the
                         * shopper's language. (This check used to sit on the
                         * one-off session's errors, which never say it.)
                         */
                        if (isSignInRequired(subErr)) {
                          setError(`${subErr.message} ${l.signInThenReturn}`);
                          return;
                        }
                        throw subErr;
                      }
                      // Dearer than the page says, whatever the reason: show it before asking for a card.
                      if (cart.totalMinor === 0 && !sub.saveCard) throw new Error(l.totalChanged);
                      if (!sub.clientSecret) throw new Error(l.cardNotReady);
                      setStripePay({
                        mode: "subscription",
                        sessionId: null,
                        saveCard: sub.saveCard,
                        clientSecret: sub.clientSecret,
                        publishableKey: sub.publishableKey,
                        accountId: sub.stripeAccount,
                        note: sub.saveCard ? undefined : sub.note,
                      });
                      setRail("stripe");
                      return;
                    }
                    throw err;
                  }

                  setMembershipHeldFor(session.membershipHeldFor ?? null);
                  if (session.orderNumber != null) {
                    clearCartToken();
                    setOrderNumber(session.orderNumber);
                    return;
                  }
                  // Dearer than the page says, whatever the reason: show it before asking for a card.
                  if (session.totalMinor > cart.totalMinor) throw new Error(l.totalChanged);
                  if (rail === "stripe") {
                    if (
                      !session.payment.clientSecret ||
                      !session.payment.publishableKey
                    ) {
                      throw new Error(l.cardNotReady);
                    }
                    setStripePay({
                      mode: "order",
                      sessionId: session.id,
                      clientSecret: session.payment.clientSecret,
                      publishableKey: session.payment.publishableKey,
                      accountId: session.payment.accountId,
                    });
                  } else {
                    setX402Pay({
                      sessionId: session.id,
                      payTo: session.payment.payTo,
                      totalMinor: session.totalMinor,
                      currency: session.currency,
                    });
                  }
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : l.checkoutFailed,
                  );
                  // A refusal can change the total: the discount turned out to be used already (D99).
                  const now = await getCart(cart.token).catch(() => null);
                  if (now) setCart(now);
                } finally {
                  setBusy(false);
                }
              })()
            }
          >
            {cart.totalState !== "final" || !addressReady ? blockedLabel : free ? l.placeOrder : l.continueToPayment}
          </button>
        ) : null}

        {paymentOpen ? (
          <p className="sf-muted">
            {l.totalFixed}{" "}
            <button
              type="button"
              className="sf-link"
              disabled={busy}
              onClick={() => {
                setStripePay(null);
                setX402Pay(null);
                setTxHash("");
                setError(null);
              }}
            >
              {l.changeCart}
            </button>
          </p>
        ) : null}

        {stripePay ? (
          <div className="sf-checkout-pay">
            {stripePay.mode === "subscription" && stripePay.note ? (
              <p className="sf-muted">{stripePay.note}</p>
            ) : null}
            <Elements
              stripe={stripeFor(stripePay.publishableKey, stripePay.accountId)}
              options={{ clientSecret: stripePay.clientSecret, locale: stripeLocale(lang) }}
            >
              <StripePay
                l={l}
                mode={stripePay.mode}
                sessionId={stripePay.sessionId}
                startWithCard={
                  stripePay.saveCard
                    ? (setupIntentId) => createSubscriptionCheckout({ cartToken: cart.token, email, setupIntentId })
                    : undefined
                }
                onBusy={setBusy}
                onOrderDone={setOrderNumber}
                onSubscriptionDone={() => setSubscriptionStarted(stripePay.saveCard ? "free" : "paid")}
              />
            </Elements>
            {stripePay.mode === "subscription" ? (
              <p className="sf-muted">{fillNodes(l.needAccount, { link: <a href={accountHref}>{l.signInOrCreateOne}</a> })}</p>
            ) : null}
          </div>
        ) : null}

        {x402Pay ? (
          <div className="sf-checkout-pay">
            <p className="sf-muted">
              {x402Pay.payTo
                ? fill(l.sendUsdcTo, { amount: formatMinor(x402Pay.totalMinor, x402Pay.currency), address: x402Pay.payTo })
                : fill(l.sendUsdc, { amount: formatMinor(x402Pay.totalMinor, x402Pay.currency) })}
            </p>
            <label className="sf-field">
              {l.txHash}
              <input
                value={txHash}
                onChange={(e) => setTxHash(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="sf-btn"
              disabled={busy || !txHash.trim()}
              onClick={() =>
                void (async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const done = await completeCheckoutSession(x402Pay.sessionId, {
                      paymentReference: txHash.trim(),
                    });
                    clearCartToken();
                    setOrderNumber(done.orderNumber);
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : l.couldNotComplete,
                    );
                  } finally {
                    setBusy(false);
                  }
                })()
              }
            >
              {l.confirmPayment}
            </button>
          </div>
        ) : null}

        {error ? <p className="sf-error">{error}</p> : null}
      </div>
    </div>
  );
}
