/**
 * Storefront cart + checkout client (§18.4 / §23).
 *
 * Paths are relative to the storefront host. On `{slug}.localhost` / custom
 * domains, `proxy.ts` rewrites `/api/cart` → `/_sites/{slug}/api/cart`. A store
 * open at `/_sites/{slug}` itself (localhost, `*.vercel.app`) keeps that prefix.
 * Do not call platform `/api/*` from these helpers.
 */

import { REFERRER_HEADER } from "../traffic-source";
import { sanitizePublicCopy, sanitizePublicValue } from "./public-copy";
import { ApiClientError, type ApiErrorBody } from "./types";

const CART_COOKIE = "markii_cart";

/**
 * One component of a cart total, with **why it is what it is**.
 *
 * Corrected 2026-08-17. `state` was typed `"final" | "provisional" |
 * "not_applicable"` — none of which the server has ever returned. Those are
 * `totalState`'s values, copied onto the wrong type, so any screen that
 * branched on this union matched nothing and silently fell through its default
 * for every cart. The real values are below, and each one must be rendered:
 * `not_configured` is the one that blocks checkout, and a shopper who is not
 * told why sees a cart that simply refuses to proceed.
 */
export type MoneyComponent = {
  amountMinor: number;
  /** `calculated` from real config — `none` genuinely zero — `not_configured` blocks the sale. */
  state: "calculated" | "none" | "not_configured";
  note?: string | null;
};

/**
 * Tax, plus the jurisdictions that produced it (§18.6, live 2026-08-17).
 *
 * **Render the breakdown, not just the total.** A single "Tax $4.99" line on a
 * Colorado order hides a state rate, a city rate, and a district rate; several
 * jurisdictions require the itemisation on a receipt, and a merchant has to be
 * able to account for each separately. It was being computed and discarded
 * before Stripe Tax landed.
 *
 * On a **tax-inclusive** store `amountMinor` is zero by design — the tax is
 * already inside the listed prices — so the breakdown is the only place the
 * figure appears at all. Never infer "no tax" from a zero here without checking
 * `state` and the breakdown.
 *
 * Empty rather than absent when nothing was calculated, so it is always mappable.
 */
export type TaxComponent = MoneyComponent & {
  breakdown: { name: string; rateBps: number; amountMinor: number }[];
};

export type CartLine = {
  id: number;
  productId: number;
  variantId: number | null;
  title: string;
  quantity: number;
  unitPriceMinor: number;
  /**
   * Add-ons riding on this line — every required one, chosen or not — each at
   * `unitPriceMinor` per unit. `lineTotalMinor` already includes them, so a
   * line costs more than `unitPriceMinor × quantity` when there are any.
   */
  addOns?: {
    productId: number;
    /** The option picked; null when it has none, or several and none picked yet (`variants`). */
    variantId?: number | null;
    name: string;
    unitPriceMinor: number;
    mandatory: boolean;
    variants?: CartAddOnOption[];
  }[];
  /**
   * The optional add-ons this line could carry, chosen or not (a chosen one is
   * also in `addOns`). Change the choice with `patchCart(token, { setAddOns })`;
   * the same item with another choice is another line, so the server may merge
   * this one into it.
   */
  optionalAddOns?: { productId: number; name: string; unitPriceMinor: number; variants?: CartAddOnOption[] }[];
  lineTotalMinor: number;
  requiresShipping?: boolean;
  /** It, or an add-on on it, gives a one-time membership. Bought signed out, it goes to the email given (D89). */
  grantsMembership?: boolean;
  imageUrl?: string | null;
  /** What the shopper must be told about this line (see `CartIssue`). */
  issues?: CartIssue[];
};

/** One option of an add-on. `sellable: false` is sold out. */
export type CartAddOnOption = { id: number; title: string; priceMinor: number; sellable: boolean };

/**
 * A problem with one line. `reason` is English; a storefront words the issue
 * from `code`, `cause` and the numbers, in the shopper's language.
 */
export type CartIssue =
  | { code: "price_changed"; wasMinor: number; nowMinor: number }
  | { code: "unavailable"; reason: string; cause?: "removed" | "not_for_sale" | "option_gone" | "option_needed" | "currency_changed" }
  | { code: "unavailable"; reason: string; cause: "add_on_currency"; addOnId: number }
  /** `addOnId` is the add-on that ran out, when it is not the item itself: name that one. */
  | { code: "insufficient_stock"; available: number; requested: number; addOnId?: number }
  /** An add-on that comes in several options, with none picked: checkout is refused until one is. */
  | { code: "add_on_option"; addOnId: number };

/** Send all of it: saving replaces the whole address. `province` is a code where there is one ("CA"). */
export type CartAddress = {
  name?: string | null;
  line1: string;
  line2?: string | null;
  city: string;
  province?: string | null;
  postalCode?: string | null;
  country: string;
  phone?: string | null;
};

export type StorefrontCart = {
  token: string;
  storeId: number;
  status: string;
  customerId: number | null;
  email: string | null;
  discountCodes: string[];
  shippingAddress: CartAddress | null;
  /** A string, as every rate id is: the server refuses a number. */
  shippingRateId: string | null;
  currency: string;
  lines: CartLine[];
  subtotalMinor: number;
  discount: MoneyComponent;
  tax: TaxComponent;
  shipping: MoneyComponent;
  shippingRates: { id: string; name: string; priceMinor: number }[];
  /** `not_required`: nothing in the cart is delivered. */
  shippingState: "not_required" | "no_zone" | "no_address" | "not_configured" | "quoted";
  discounts: unknown[];
  /** For a membership that renews: what each later payment is, before any tax added to it. */
  renewal?: { interval: "month" | "year"; amountMinor: number } | null;
  /** Codes on the cart that take nothing off, and why, in the shopper's language. */
  rejectedCodes: { code: string; reason: { code: string; message: string } }[];
  totalMinor: number;
  totalState: "final" | "provisional";
  /** Blocking problems across the cart — never `price_changed`. */
  issues: CartIssue[];
  expiresAt: string;
  updatedAt: string;
};

export type CheckoutSession = {
  id: string;
  status: string;
  rail: "stripe" | "x402" | "free";
  currency: string;
  totalMinor: number;
  amountsAreFinal: boolean;
  /** The address a guest's membership waits for (D89). Null when signed in, or when there is none. */
  membershipHeldFor?: string | null;
  payment: {
    paymentIntentId?: string;
    clientSecret?: string;
    publishableKey?: string;
    accountId?: string;
    payTo?: string;
  };
  /** Set when nothing was due (D96): the order is already placed, and `payment` is empty. */
  orderId?: number | null;
  /** The number to show the shopper (D167). `orderId` is not it. */
  orderNumber?: number | null;
  expiresAt: string;
};

async function parseError(res: Response): Promise<ApiClientError> {
  let code = "INTERNAL";
  let message = res.statusText || "Request failed";
  let details: unknown;
  try {
    const body = (await res.json()) as ApiErrorBody & {
      codeResult?: { reason?: { code?: string; message?: string } };
    };
    // A refused discount code answers 422 with the cart and `codeResult.reason`
    // rather than an `error` — the reason is what the shopper should read.
    const refused = body?.codeResult?.reason;
    if (!body?.error && refused?.message) {
      code = refused.code || code;
      message = sanitizePublicCopy(refused.message) || message;
    }
    if (body?.error) {
      code = body.error.code || code;
      message = sanitizePublicCopy(body.error.message || message) || message;
      details =
        body.error.details !== undefined
          ? sanitizePublicValue(body.error.details)
          : undefined;
    }
  } catch {
    // non-JSON
  }
  return new ApiClientError(res.status, code, message, details);
}

/**
 * The storefront language these calls are made in (D55) — `/fr/api/cart`
 * rather than `/api/cart`, so the proxy tells the route which language the
 * shopper is reading and cart lines come back named in it. Empty for the
 * store's own language. One island per page, so one value per page.
 */
let languagePrefix = "";

/** Called by the cart island with the page's content language (`contentLanguage`), or null for the store's own. */
export function setCartLanguage(code: string | null | undefined) {
  languagePrefix = code && /^[a-z]{2}$/.test(code) ? `/${code}` : "";
}

/** `/_sites/{slug}` when the store is open by path (`tenantBaseUrl`), where `/api` is Markii's own. */
function storePath(): string {
  if (typeof window === "undefined") return "";
  return /^\/_sites\/[^/]+/.exec(window.location.pathname)?.[0] ?? "";
}

async function sfFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path.startsWith("/api/") ? `${storePath()}${languagePrefix}${path}` : path, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function readCartToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${CART_COOKIE}=`));
  return match ? decodeURIComponent(match.split("=").slice(1).join("=")) : null;
}

export function writeCartToken(token: string) {
  if (typeof document === "undefined") return;
  const maxAge = 14 * 24 * 60 * 60;
  document.cookie = `${CART_COOKIE}=${encodeURIComponent(token)}; path=/; max-age=${maxAge}; samesite=lax`;
}

export function clearCartToken() {
  if (typeof document === "undefined") return;
  document.cookie = `${CART_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * The site that linked to this page, for the store's own count of where sales come
 * from (D161). Its host only, never the page, and nothing is kept in the browser.
 */
function arrivedFrom(): Record<string, string> {
  try {
    const { host } = new URL(document.referrer);
    return host && host !== window.location.host ? { [REFERRER_HEADER]: host } : {};
  } catch {
    return {};
  }
}

export function createCart(body?: {
  productId?: number;
  variantId?: number | null;
  quantity?: number;
  /** Optional add-ons chosen (`optionalAddOns` on the product). Required ones are added by the cart itself. */
  addOnIds?: number[];
  /** The option of each add-on that comes in several (`variants[].id`). Naming one chooses its add-on. */
  addOnVariantIds?: number[];
}) {
  return sfFetch<StorefrontCart>("/api/cart", {
    method: "POST",
    headers: arrivedFrom(),
    body: JSON.stringify(body ?? {}),
  });
}

export function getCart(token: string) {
  return sfFetch<StorefrontCart>(`/api/cart/${encodeURIComponent(token)}`);
}

export function patchCart(
  token: string,
  body: {
    add?: { productId: number; variantId?: number | null; quantity?: number; addOnIds?: number[]; addOnVariantIds?: number[] };
    setQuantity?: { lineId: number; quantity: number };
    /** The line's whole new choice of add-ons and their options; `[]` removes every optional one. */
    setAddOns?: { lineId: number; addOnIds: number[]; addOnVariantIds?: number[] };
    email?: string;
    shippingAddress?: CartAddress;
    shippingRateId?: string | null;
  },
) {
  return sfFetch<StorefrontCart>(`/api/cart/${encodeURIComponent(token)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function applyDiscount(token: string, code: string) {
  return sfFetch<StorefrontCart>(`/api/cart/${encodeURIComponent(token)}/discount`, {
    method: "POST",
    body: JSON.stringify({ code, action: "apply" }),
  });
}

export function removeDiscount(token: string, code: string) {
  return sfFetch<StorefrontCart>(`/api/cart/${encodeURIComponent(token)}/discount`, {
    method: "POST",
    body: JSON.stringify({ code, action: "remove" }),
  });
}

export function quoteShippingRates(
  token: string,
  body?: { address?: CartAddress; save?: boolean },
) {
  return sfFetch<{
    state: string;
    rates: { id: string; name: string; priceMinor: number }[];
    selectedRateId: string | null;
    reason?: string;
  }>(`/api/cart/${encodeURIComponent(token)}/shipping-rates`, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
}

export function createCheckoutSession(body: {
  cartToken: string;
  rail: "stripe" | "x402";
  email?: string;
}) {
  return sfFetch<CheckoutSession>("/api/checkout/session", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Recurring membership checkout — separate from one-off PaymentIntent sessions. */
export type SubscriptionCheckout = {
  /** Null while a free first payment waits for a card: nothing has been made yet. */
  subscriptionId: string | null;
  status: string;
  /**
   * The first payment is free (D114). `clientSecret` saves a card and pays nothing;
   * once it is saved, send the same request again with `setupIntentId`.
   */
  saveCard: boolean;
  /** Null when there is nothing left to confirm: the membership has started. */
  clientSecret: string | null;
  publishableKey: string;
  stripeAccount: string;
  tier: { id: number; productId: number; name: string };
  interval: "month" | "year";
  /** The first payment, after discounts and before any tax added to it. */
  amountMinor: number;
  /** Each payment after it, likewise. */
  renewalAmountMinor: number;
  currency: string;
  membershipGranted: false;
  note: string;
};

export function createSubscriptionCheckout(body: {
  cartToken: string;
  email?: string;
  setupIntentId?: string;
}) {
  return sfFetch<SubscriptionCheckout>("/api/checkout/subscription", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type CheckoutConflictDetails = {
  useEndpoint?: string;
  productId?: number;
  interval?: string;
  resolution?: string;
};

/** True when one-off checkout refused because the cart is a recurring membership. */
export function isSubscriptionCheckoutRequired(error: unknown): error is ApiClientError {
  if (!(error instanceof ApiClientError) || error.status !== 409) return false;
  const details = error.details as CheckoutConflictDetails | undefined;
  return typeof details?.useEndpoint === "string" && details.useEndpoint.includes("subscription");
}

/**
 * The subscription checkout refused because nobody is signed in — read from
 * `details.reason`, never from the message, which is worded in the shopper's
 * language (D55) and so cannot be matched on.
 */
export function isSignInRequired(error: unknown): error is ApiClientError {
  if (!(error instanceof ApiClientError)) return false;
  return (error.details as { reason?: unknown } | undefined)?.reason === "sign_in_required";
}

export function completeCheckoutSession(
  sessionId: string,
  body: { paymentReference: string; payerReference?: string },
) {
  /** `membershipHeldFor`: as on `CheckoutSession`, for a shopper who comes back from paying elsewhere. */
  return sfFetch<{ ok: true; orderId: number; orderNumber: number; alreadyCompleted?: boolean; membershipHeldFor?: string | null }>(
    `/api/checkout/session/${encodeURIComponent(sessionId)}/complete`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

/** Ensure a cart token exists, optionally seeding the first line. */
export async function ensureCart(seed?: {
  productId: number;
  variantId?: number | null;
  quantity?: number;
  addOnIds?: number[];
  addOnVariantIds?: number[];
}): Promise<StorefrontCart> {
  const existing = readCartToken();
  if (existing && !seed) {
    try {
      return await getCart(existing);
    } catch {
      clearCartToken();
    }
  }
  if (existing && seed) {
    try {
      const cart = await patchCart(existing, {
        add: {
          productId: seed.productId,
          variantId: seed.variantId,
          quantity: seed.quantity ?? 1,
          addOnIds: seed.addOnIds,
          addOnVariantIds: seed.addOnVariantIds,
        },
      });
      writeCartToken(cart.token);
      return cart;
    } catch {
      clearCartToken();
    }
  }
  const cart = await createCart(seed);
  writeCartToken(cart.token);
  return cart;
}
