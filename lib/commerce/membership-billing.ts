import "server-only";
import { createHash } from "node:crypto";
import type { MembershipInterval } from "../db";
import type { TaxAddress } from "../payments/stripe-tax";
import { stripeFetch } from "../http/outbound";

/**
 * Recurring memberships (§18.9) — a shopper subscribing to a **merchant's**
 * store.
 *
 * **Every call here carries `Stripe-Account`, and that is the whole point.**
 * This is the same direction of money as `lib/payments/stripe-charges.ts`: the
 * shopper pays the merchant, on the merchant's own account, into the merchant's
 * own balance. Markii's sales fee above the threshold (D59) is the only thing
 * taken from it, first payment and renewals alike — the same rule that governs
 * one-off card charges.
 *
 * It is the exact opposite of `lib/billing/stripe-billing.ts`, which never sends
 * that header because it is Markii charging the merchant. Confusing the two here
 * would subscribe a *shopper* to Markii's platform account, or bill a merchant's
 * customers for Markii's software.
 *
 * **Stripe is the scheduler.** Nothing in this deployment runs jobs — the
 * constraint that keeps membership status derived rather than stored, readiness
 * issues unstored, and the §4.5 rollup unbuilt. A renewal Markii had to fire
 * itself would therefore never fire. Handing the recurrence to Stripe puts it
 * somewhere that does have a clock, and each `invoice.paid` extends `ends_at`.
 */

const API = "https://api.stripe.com/v1";
/** Matches the version the webhook endpoints send; reasoning in
 *  `lib/billing/stripe-billing.ts`. */
const API_VERSION = "2026-07-29.dahlia";

export type MembershipBillingFailure = {
  ok: false;
  code: "configuration_required" | "unavailable";
  message: string;
  resolution?: string;
  rejected?: boolean;
  /** Which parameter Stripe refused, when it named one. */
  param?: string;
  /** Stripe's own code for the refusal. */
  stripeCode?: string;
};

/** A subscription takes Stripe a second or two to create; this waits about five. */
const IN_USE_RETRIES = 10;
const IN_USE_WAIT_MS = 500;

async function call<T>(
  accountId: string,
  path: string,
  init: { method: "GET" | "POST" | "DELETE"; body?: URLSearchParams; idempotencyKey?: string },
  retries = IN_USE_RETRIES,
): Promise<{ ok: true; data: T } | MembershipBillingFailure> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    return {
      ok: false,
      code: "configuration_required",
      message: "Card payments are not available on this platform yet.",
    };
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${secret}`,
    "Stripe-Version": API_VERSION,
    /**
     * Non-negotiable. Omitting it would create the object on **Markii's**
     * platform account instead of the merchant's — a shopper's subscription
     * landing in Markii's balance, which is precisely what D4 forbids.
     */
    "Stripe-Account": accountId,
  };
  if (init.body) headers["content-type"] = "application/x-www-form-urlencoded";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;

  let res: Response;
  try {
    res = await stripeFetch(`${API}${path}`, { method: init.method, headers, body: init.body?.toString() });
  } catch (e) {
    return {
      ok: false,
      code: "unavailable",
      message: e instanceof Error ? e.message : "Could not reach Stripe.",
    };
  }

  const json = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string; code?: string; param?: string };
  };
  /**
   * A double click: the other request holds this key and has not finished. Asking
   * again once it has returns the same object, so both get the one checkout
   * instead of one of them getting Stripe's note about idempotent keys.
   */
  if (json.error?.code === "idempotency_key_in_use" && retries > 0) {
    await new Promise((resolve) => setTimeout(resolve, IN_USE_WAIT_MS));
    return call(accountId, path, init, retries - 1);
  }
  if (!res.ok) {
    return {
      ok: false,
      code: "unavailable",
      message: json.error?.message ?? `Stripe returned ${res.status}.`,
      /** Stripe answered and said no, as opposed to failing to answer. */
      rejected: res.status >= 400 && res.status < 500 && res.status !== 429,
      param: json.error?.param,
      stripeCode: json.error?.code,
    };
  }
  return { ok: true, data: json };
}

/**
 * The shopper as a Customer on the merchant's account.
 *
 * Idempotency is keyed on the Markii customer id, so a double-submitted
 * checkout reuses one Stripe customer rather than creating two — two customers
 * means the saved card sits on the one that is not being billed.
 */
export async function ensureShopperCustomer(input: {
  accountId: string;
  customerId: number;
  existingStripeCustomerId: string | null;
  email: string;
  name: string | null;
  /**
   * Where the shopper is, for Stripe Tax (§18.6).
   *
   * A subscription's renewals are invoiced months later with no cart and no
   * request to read an address from, so the location has to live on the Stripe
   * customer or every renewal after the first is untaxed. Absent on stores that
   * do not use Stripe Tax, where Stripe needs no location at all.
   */
  address?: TaxAddress | null;
}): Promise<{ ok: true; stripeCustomerId: string } | MembershipBillingFailure> {
  const addressFields = (): URLSearchParams => {
    const fields = new URLSearchParams();
    const a = input.address;
    if (!a) return fields;
    fields.set("address[country]", a.country.toUpperCase());
    if (a.line1) fields.set("address[line1]", a.line1);
    if (a.city) fields.set("address[city]", a.city);
    if (a.province) fields.set("address[state]", a.province);
    if (a.postalCode) fields.set("address[postal_code]", a.postalCode);
    return fields;
  };

  if (input.existingStripeCustomerId) {
    const existing = await call<{ id?: string; deleted?: boolean }>(
      input.accountId,
      `/customers/${encodeURIComponent(input.existingStripeCustomerId)}`,
      { method: "GET" },
    );
    if (existing.ok && existing.data.id && !existing.data.deleted) {
      /**
       * The address is refreshed on an existing customer rather than set once.
       * A shopper who moved would otherwise keep being taxed where they used to
       * live, for as long as the membership renews — and nothing would report it.
       */
      const fields = addressFields();
      if ([...fields.keys()].length > 0) {
        await call(input.accountId, `/customers/${encodeURIComponent(existing.data.id)}`, {
          method: "POST",
          body: fields,
        });
      }
      return { ok: true, stripeCustomerId: existing.data.id };
    }
    // Anything other than a definite "gone" is left alone rather than replaced:
    // recreating on a transient error strands the shopper's saved card.
    if (!existing.ok) return existing;
  }

  const body = new URLSearchParams({
    email: input.email,
    "metadata[markii_customer_id]": String(input.customerId),
  });
  if (input.name) body.set("name", input.name);
  for (const [k, v] of addressFields()) body.set(k, v);

  const created = await call<{ id?: string }>(input.accountId, "/customers", {
    method: "POST",
    body,
    idempotencyKey: `markii_shopper_${input.customerId}`,
  });
  if (!created.ok) return created;
  if (!created.data.id) {
    return { ok: false, code: "unavailable", message: "Stripe created no customer id." };
  }
  return { ok: true, stripeCustomerId: created.data.id };
}

/** What a recurring Price charges. Any difference here needs a different Price. */
export type RecurringPriceTerms = {
  productId: number;
  /** The currency's smallest unit, passed through unscaled (D31). */
  amountMinor: number;
  currency: string;
  interval: Exclude<MembershipInterval, "none">;
  /** Whether the amount already contains the tax: Stripe adds it on top otherwise. */
  pricesIncludeTax: boolean;
  /** Null: the merchant's own default in Stripe. */
  taxCode: string | null;
};

function lookupKey(t: RecurringPriceTerms): string {
  const tax = `${t.pricesIncludeTax ? "incl" : "excl"}_${t.taxCode ?? "default"}`;
  return `markii_mem_${t.productId}_${t.interval}_${t.currency.toLowerCase()}_${t.amountMinor}_${tax}`;
}

/**
 * The recurring Price for exactly these terms on the merchant's account: the one
 * already there, or a new one.
 *
 * **Found by what it charges, never by an id kept on the product.** Until
 * 2026-12-25 the first Price made was stored and used for good, so after a price
 * change, or for a second option, new members paid the old amount every period.
 * Stripe keeps the terms as the Price's lookup key, so going back to an earlier
 * price finds that Price again instead of filling the merchant's dashboard with
 * copies. Members who already renew are untouched: theirs stays on their
 * subscription.
 *
 * What comes back is still compared, because the merchant can edit their own
 * Stripe account. One they archived, or whose product they did, cannot be sold.
 */
export async function recurringPrice(
  accountId: string,
  productName: string,
  terms: RecurringPriceTerms,
): Promise<{ ok: true; priceId: string } | MembershipBillingFailure> {
  const key = lookupKey(terms);
  const currency = terms.currency.toLowerCase();
  const query = new URLSearchParams({ "lookup_keys[]": key, "expand[]": "data.product" });
  const found = await call<{
    data?: {
      id: string;
      active?: boolean;
      unit_amount?: number | null;
      currency?: string;
      recurring?: { interval?: string; interval_count?: number } | null;
      product?: { active?: boolean };
    }[];
  }>(accountId, `/prices?${query}`, { method: "GET" });
  if (!found.ok) return found;

  const held = found.data.data?.[0];
  if (
    held?.active &&
    held.product?.active &&
    held.unit_amount === terms.amountMinor &&
    held.currency === currency &&
    held.recurring?.interval === terms.interval &&
    held.recurring.interval_count === 1
  ) {
    return { ok: true, priceId: held.id };
  }

  const body = new URLSearchParams({
    unit_amount: String(terms.amountMinor),
    currency,
    "recurring[interval]": terms.interval,
    tax_behavior: terms.pricesIncludeTax ? "inclusive" : "exclusive",
    lookup_key: key,
    /** Takes the key from an archived one; Stripe refuses a key already in use otherwise. */
    transfer_lookup_key: "true",
    /**
     * `product_data` rather than a pre-made product: this is the merchant's
     * catalogue item, and Stripe only needs enough to render a recognisable line
     * on the shopper's receipt and in the merchant's dashboard.
     */
    "product_data[name]": productName,
    "metadata[markii_product_id]": String(terms.productId),
  });
  if (terms.taxCode) body.set("product_data[tax_code]", terms.taxCode);

  const res = await call<{ id?: string }>(accountId, "/prices", {
    method: "POST",
    body,
    /**
     * Two checkouts at once share one Price. The key covers the whole request,
     * since Stripe refuses one replayed with a different body, and names the Price
     * being replaced, or a replay would hand back the archived one.
     */
    idempotencyKey: `markii_memprice_${createHash("sha256").update(body.toString()).digest("hex").slice(0, 32)}_${held?.id ?? "first"}`,
  });
  if (!res.ok) return res;
  if (!res.data.id) {
    return { ok: false, code: "unavailable", message: "Stripe created no price id." };
  }
  return { ok: true, priceId: res.data.id };
}

/** A discount as a subscription carries it: exactly what the cart took off, once or on every payment. */
export type MembershipDiscount = {
  discountId: number;
  name: string;
  amountMinor: number;
  every: boolean;
};

/** What the subscription's metadata says it was sold with. Also tells two open checkouts apart. */
export function discountsNote(discounts: MembershipDiscount[]): string {
  return discounts.map((d) => `${d.discountId}:${d.amountMinor}:${d.every ? "every" : "first"}`).join(",");
}

export function readDiscountsNote(note: string | undefined): { discountId: number; amountMinor: number; every: boolean }[] {
  return [...(note ?? "").matchAll(/(\d+):(\d+):(every|first)/g)].map((m) => ({
    discountId: Number(m[1]),
    amountMinor: Number(m[2]),
    every: m[3] === "every",
  }));
}

/**
 * The Stripe coupon for a discount, on the merchant's account.
 *
 * **An amount, never a percentage**, so Stripe takes off what the cart showed and
 * cannot round it differently. Named after its terms, so everyone using a code
 * shares one coupon and an edited discount gets another; members who joined with
 * the old one keep it, as they keep their price.
 */
async function membershipCoupon(
  accountId: string,
  currency: string,
  discount: MembershipDiscount,
): Promise<{ ok: true; id: string } | MembershipBillingFailure> {
  const duration = discount.every ? "forever" : "once";
  const id = `markii_${discount.discountId}_${duration}_${currency.toLowerCase()}_${discount.amountMinor}`;
  const res = await call(accountId, "/coupons", {
    method: "POST",
    body: new URLSearchParams({
      id,
      duration,
      amount_off: String(discount.amountMinor),
      currency: currency.toLowerCase(),
      /** Stripe's limit is 40. The member sees it on each invoice. */
      name: discount.name.slice(0, 40),
    }),
  });
  if (res.ok || res.stripeCode === "resource_already_exists") return { ok: true, id };
  return res;
}

/** A card the shopper has saved, and the SetupIntent they saved it with. */
export type SavedCard = { setupIntentId: string; paymentMethodId: string };

/**
 * Asks for a card without charging it, for a membership whose first payment is
 * free (D114).
 *
 * **The subscription is not made yet.** Stripe starts one with nothing to pay at
 * once, so making it first would give access to somebody who left no card, or had
 * only opened the page. Until the card is saved there is nothing to undo.
 *
 * Cards only. A bank account can take days to confirm, with nobody left on the
 * page to start the membership when it does.
 *
 * `terms` is what they are agreeing to, read back by `savedCard` so a changed cart
 * cannot start something else on this card.
 */
export async function askForCard(input: {
  accountId: string;
  stripeCustomerId: string;
  terms: string;
}): Promise<{ ok: true; clientSecret: string } | MembershipBillingFailure> {
  const res = await call<{ client_secret?: string }>(input.accountId, "/setup_intents", {
    method: "POST",
    body: new URLSearchParams({
      customer: input.stripeCustomerId,
      usage: "off_session",
      "payment_method_types[0]": "card",
      "metadata[markii_terms]": input.terms,
    }),
  });
  if (!res.ok) return res;
  if (!res.data.client_secret) return { ok: false, code: "unavailable", message: "Stripe returned no way to save a card." };
  return { ok: true, clientSecret: res.data.client_secret };
}

/** The card saved with a SetupIntent, if it is this shopper's, for these terms, and Stripe says it is saved. */
export async function savedCard(input: {
  accountId: string;
  stripeCustomerId: string;
  setupIntentId: string;
  terms: string;
}): Promise<{ ok: true; card: SavedCard | null; sameTerms: boolean } | MembershipBillingFailure> {
  const res = await call<{ status?: string; customer?: string | null; payment_method?: string | null; metadata?: Record<string, string> }>(
    input.accountId,
    `/setup_intents/${encodeURIComponent(input.setupIntentId)}`,
    { method: "GET" },
  );
  if (!res.ok) return res.rejected ? { ok: true, card: null, sameTerms: true } : res;
  const { status, customer, payment_method, metadata } = res.data;
  if (customer !== input.stripeCustomerId || status !== "succeeded" || !payment_method) return { ok: true, card: null, sameTerms: true };
  return {
    ok: true,
    card: { setupIntentId: input.setupIntentId, paymentMethodId: payment_method },
    sameTerms: metadata?.markii_terms === input.terms,
  };
}

export type MembershipSubscription = {
  subscriptionId: string;
  status: string;
  currentPeriodEnd: Date | null;
  /** Confirmed by Stripe Elements in the browser; card data never reaches Markii. */
  clientSecret: string | null;
};

/**
 * Opens the subscription.
 *
 * `payment_behavior=default_incomplete` for the same reason Markii's own
 * subscriptions use it: the subscription starts `incomplete` and becomes
 * `active` only once the first invoice is paid. **The membership is granted by
 * the `invoice.paid` webhook, never here** — granting on creation would hand a
 * shopper access before their card was charged, which is the free-goods bug in a
 * recurring costume.
 *
 * **`application_fee_percent` carries Markii's sales fee on the first invoice**
 * (D59), which Stripe finalises as it creates it and so accepts no exact amount.
 * Every later invoice starts as a draft, and `setInvoiceSalesFee` sets its fee to
 * the exact amount due then — including zero — before anything is charged.
 *
 * **`automatic_tax` is how a renewal gets taxed at all** (§18.6). Nothing in
 * Markii schedules a renewal — Stripe does — so there is no moment months from
 * now at which this codebase could calculate tax on one. Handing the whole
 * subscription to Stripe Tax at creation is the only arrangement where invoice
 * twelve is taxed on the same terms as invoice one.
 */
export async function createMembershipSubscription(input: {
  accountId: string;
  stripeCustomerId: string;
  priceId: string;
  customerId: number;
  productId: number;
  /** True only when the store's tax provider is `stripe`. */
  automaticTax: boolean;
  /** The shopper's latest subscription here, from `prepareSubscription`; null for their first. */
  after: string | null;
  /** 0 when no fee is due on the first payment. */
  salesFeePercent: number;
  currency: string;
  /** Those that take something off. When they take off the whole first payment, `card` is required. */
  discounts: MembershipDiscount[];
  /** What later payments are charged to, saved beforehand because the first one is free (D114). */
  card?: SavedCard;
}): Promise<{ ok: true; subscription: MembershipSubscription } | MembershipBillingFailure> {
  const body = new URLSearchParams({
    customer: input.stripeCustomerId,
    "items[0][price]": input.priceId,
    payment_behavior: "default_incomplete",
    "payment_settings[save_default_payment_method]": "on_subscription",
    "expand[]": "latest_invoice.confirmation_secret",
    "metadata[markii_customer_id]": String(input.customerId),
    "metadata[markii_product_id]": String(input.productId),
  });
  if (input.discounts.length > 0) {
    body.set("metadata[markii_discounts]", discountsNote(input.discounts));
    const coupons = await Promise.all(
      input.discounts.map((d) => membershipCoupon(input.accountId, input.currency, d)),
    );
    for (const [i, coupon] of coupons.entries()) {
      if (!coupon.ok) return coupon;
      body.set(`discounts[${i}][coupon]`, coupon.id);
    }
  }
  if (input.card) {
    body.set("default_payment_method", input.card.paymentMethodId);
    body.set("metadata[markii_setup_intent]", input.card.setupIntentId);
  }
  if (input.automaticTax) body.set("automatic_tax[enabled]", "true");
  if (input.salesFeePercent > 0) body.set("application_fee_percent", String(input.salesFeePercent));

  const res = await call<{
    id?: string;
    status?: string;
    items?: { data?: { current_period_end?: number | null }[] };
    latest_invoice?: { confirmation_secret?: { client_secret?: string } };
  }>(input.accountId, "/subscriptions", {
    method: "POST",
    body,
    /**
     * Two requests at once open one subscription, not two. Stripe replays a key
     * for about a day, so it names what came before: keyed on the shopper and
     * product alone, someone who cancelled and bought again the same day was
     * handed back the subscription they had just ended.
     *
     * It cannot stop a second purchase tomorrow — `prepareSubscription` does.
     */
    idempotencyKey:
      `markii_memsub_${input.stripeCustomerId}_${input.priceId}_${input.automaticTax ? "tax" : "notax"}` +
      `_${input.after ?? "first"}` +
      (input.discounts.length > 0
        ? `_d${createHash("sha256").update(discountsNote(input.discounts)).digest("hex").slice(0, 16)}`
        : "") +
      /** Stripe refuses a key replayed with a different body, and the fee moves as the store sells. */
      (input.salesFeePercent > 0 ? `_f${input.salesFeePercent}` : ""),
  });
  /** As with a one-off sale (`stripe-charges.ts`): Markii goes without its fee, not the merchant without a member. */
  if (!res.ok && input.salesFeePercent > 0 && res.param === "application_fee_percent") {
    console.error(`[sales-fee] membership for customer ${input.customerId}: ${res.message}`);
    return createMembershipSubscription({ ...input, salesFeePercent: 0 });
  }
  if (!res.ok) return res;
  if (!res.data.id) {
    return { ok: false, code: "unavailable", message: "Stripe created no subscription id." };
  }

  const periodEnd = res.data.items?.data?.[0]?.current_period_end;
  return {
    ok: true,
    subscription: {
      subscriptionId: res.data.id,
      status: res.data.status ?? "incomplete",
      /** Period bounds live on the item since the 2025-03-31 API version. */
      currentPeriodEnd:
        typeof periodEnd === "number" && Number.isFinite(periodEnd)
          ? new Date(periodEnd * 1000)
          : null,
      clientSecret: res.data.latest_invoice?.confirmation_secret?.client_secret ?? null,
    },
  };
}

/**
 * Sets Markii's sales fee on a renewal Stripe has drafted but not yet charged.
 *
 * `gone` is Stripe saying it has no such invoice, or that it is past changing —
 * nothing a retry can fix. Anything else is worth one.
 */
export async function setInvoiceSalesFee(
  accountId: string,
  invoiceId: string,
  feeMinor: number,
): Promise<{ ok: true } | { ok: false; gone: boolean; message: string }> {
  const res = await call<{ id?: string }>(accountId, `/invoices/${encodeURIComponent(invoiceId)}`, {
    method: "POST",
    body: new URLSearchParams({ application_fee_amount: String(feeMinor) }),
  });
  return res.ok ? { ok: true } : { ok: false, gone: res.rejected === true, message: res.message };
}

/**
 * The card statement line for the first full charge after a free or cheaper start
 * (D118): the store's own name, cut to the ten characters Stripe leaves it, then the
 * words. The form Stripe uses for its own trials, and exactly its limit of 22.
 *
 * Null when the account has no name to put first. What is set on an invoice replaces
 * the whole line, and a charge that does not say whose it is gets disputed.
 */
export function trialOverLine(name: string | null | undefined): string | null {
  const short = (name ?? "").slice(0, 10).trim();
  return short.length < 2 ? null : `${short}* TRIAL OVER`;
}

interface StatementNames {
  country?: string;
  settings?: {
    card_payments?: {
      statement_descriptor_prefix?: string | null;
      statement_descriptor_prefix_kanji?: string | null;
      statement_descriptor_prefix_kana?: string | null;
    };
    payments?: {
      statement_descriptor?: string | null;
      statement_descriptor_kanji?: string | null;
      statement_descriptor_kana?: string | null;
    };
  };
}

/**
 * "Trial over" in Japanese, for a Japanese business, or null for anyone else.
 *
 * A Visa or Mastercard issued in Japan shows such a business's Japanese name in place
 * of the Latin line, so the words have to be there too. Stripe puts the name in front.
 * It takes at most 10 characters and "* " two more, of 17 in kanji and 22 in kana, so
 * these are exactly the longest that always fit. Only for a script that has a name.
 */
export function trialOverInJapanese({ country, settings }: StatementNames): Record<string, string> | null {
  if (country !== "JP") return null;
  const { card_payments: cards, payments } = settings ?? {};
  const words: Record<string, string> = {};
  const option = "payment_method_options[card][statement_descriptor_suffix_";
  if (cards?.statement_descriptor_prefix_kanji || payments?.statement_descriptor_kanji) words[`${option}kanji]`] = "お試し終了";
  if (cards?.statement_descriptor_prefix_kana || payments?.statement_descriptor_kana) words[`${option}kana]`] = "オタメシシュウリョウ";
  return Object.keys(words).length ? words : null;
}

type Marked =
  | { ok: true; line: string; japanese?: "set" | "refused" }
  | { ok: false; gone: boolean; message: string };

/**
 * Puts that line on a drafted invoice. Visa asks for it on the first charge at the end
 * of a trial or introductory price. Stripe adds it only to trials of its own making,
 * and these start with a discount instead.
 *
 * `gone` is a refusal nothing can fix by asking again, as with `setInvoiceSalesFee`.
 */
export async function markTrialOver(accountId: string, invoiceId: string): Promise<Marked> {
  const failed = (res: MembershipBillingFailure) =>
    ({ ok: false, gone: res.rejected === true, message: res.message }) as const;
  const account = await call<StatementNames>(accountId, "/account", { method: "GET" });
  if (!account.ok) return failed(account);
  const { card_payments: cards, payments } = account.data.settings ?? {};
  const line = trialOverLine(cards?.statement_descriptor_prefix) ?? trialOverLine(payments?.statement_descriptor);
  if (!line) return { ok: false, gone: true, message: "the Stripe account has no statement name." };

  const path = `/invoices/${encodeURIComponent(invoiceId)}`;
  const setLine = () => call(accountId, path, { method: "POST", body: new URLSearchParams({ statement_descriptor: line }) });
  const words = trialOverInJapanese(account.data);
  if (!words) {
    const res = await setLine();
    return res.ok ? { ok: true, line } : failed(res);
  }

  /**
   * An invoice has no Japanese field, only its payment has, and Stripe makes that when it
   * finalizes the invoice. So finalize it now: Stripe still collects an hour later, as it
   * would have. Nothing on the invoice can change after this, so the sales fee goes first.
   * A repeat of the event finds it finalized and carries on from there.
   */
  type Invoice = { status?: string; auto_advance?: boolean; payments?: { data?: { payment?: { payment_intent?: string } }[] } };
  const found = await call<Invoice>(accountId, `${path}?expand[]=payments`, { method: "GET" });
  if (!found.ok) return failed(found);
  let invoice = found.data;
  if (invoice.status === "draft") {
    const res = await setLine();
    if (!res.ok) return failed(res);
    /** The merchant is holding this one back in Stripe. It is theirs to finalize. */
    if (!invoice.auto_advance) return { ok: true, line, japanese: "refused" };
    const finalized = await call<Invoice>(accountId, `${path}/finalize`, {
      method: "POST",
      body: new URLSearchParams({ auto_advance: "true", "expand[]": "payments" }),
    });
    if (!finalized.ok) return finalized.rejected ? { ok: true, line, japanese: "refused" } : failed(finalized);
    invoice = finalized.data;
  }
  const payment = invoice.payments?.data?.[0]?.payment?.payment_intent;
  if (!payment) return { ok: true, line, japanese: "refused" };
  const res = await call(accountId, `/payment_intents/${encodeURIComponent(payment)}`, {
    method: "POST",
    body: new URLSearchParams(words),
  });
  if (!res.ok && !res.rejected) return failed(res);
  return { ok: true, line, japanese: res.ok ? "set" : "refused" };
}

/**
 * What Stripe actually sent Markii out of a paid invoice, or null when it cannot
 * say. The invoice itself carries no fee field, so this reads its payment.
 */
export async function invoiceSalesFee(accountId: string, invoiceId: string): Promise<number | null> {
  const query = new URLSearchParams({ "expand[]": "payments.data.payment.payment_intent" });
  const res = await call<{
    payments?: { data?: { payment?: { payment_intent?: { application_fee_amount?: number | null } | string } }[] };
  }>(accountId, `/invoices/${encodeURIComponent(invoiceId)}?${query}`, { method: "GET" });
  if (!res.ok) return null;
  return (res.data.payments?.data ?? []).reduce((sum, p) => {
    const intent = p.payment?.payment_intent;
    return sum + (typeof intent === "object" ? (intent.application_fee_amount ?? 0) : 0);
  }, 0);
}

/**
 * Where a member pays an invoice that failed: Stripe's own page, on the
 * merchant's account. Asked for each time, because the address expires. Null
 * when there is nothing left to pay.
 */
export async function invoicePaymentPage(
  accountId: string,
  invoiceId: string,
): Promise<{ ok: true; url: string | null } | MembershipBillingFailure> {
  const res = await call<{ status?: string; hosted_invoice_url?: string | null }>(
    accountId,
    `/invoices/${encodeURIComponent(invoiceId)}`,
    { method: "GET" },
  );
  if (!res.ok) return res;
  return { ok: true, url: res.data.status === "open" ? (res.data.hosted_invoice_url ?? null) : null };
}

/** A subscription the shopper already has, as far as buying another is concerned. */
export type ExistingSubscription = {
  id: string;
  status: string;
  /** Which Markii product it was sold as; null for one the merchant made themselves. */
  productId: number | null;
  priceId: string | null;
  automaticTax: boolean;
  /** Set to stop when the period already paid for runs out. */
  ending: boolean;
  currentPeriodEnd: Date | null;
  clientSecret: string | null;
  /** `discountsNote` of what it was sold with; empty for none. */
  discounts: string;
  /** The SetupIntent its card was saved with, when it started free. */
  setupIntentId: string | null;
  createdAt: Date;
};

type RawSubscription = {
  id: string;
  status: string;
  created?: number;
  cancel_at_period_end?: boolean;
  cancel_at?: number | null;
  automatic_tax?: { enabled?: boolean };
  metadata?: Record<string, string>;
  items?: { data?: { current_period_end?: number | null; price?: { id?: string } }[] };
  latest_invoice?: { confirmation_secret?: { client_secret?: string } | null } | string | null;
};

function existingSubscription(raw: RawSubscription): ExistingSubscription {
  const item = raw.items?.data?.[0];
  const periodEnd = item?.current_period_end ?? null;
  const productId = Number(raw.metadata?.markii_product_id);
  const invoice = typeof raw.latest_invoice === "object" ? raw.latest_invoice : null;
  return {
    id: raw.id,
    status: raw.status,
    productId: Number.isInteger(productId) && productId > 0 ? productId : null,
    priceId: item?.price?.id ?? null,
    automaticTax: raw.automatic_tax?.enabled === true,
    /** A `cancel_at` after this period still bills until then. */
    ending:
      raw.cancel_at_period_end === true ||
      (raw.cancel_at != null && periodEnd !== null && raw.cancel_at <= periodEnd),
    currentPeriodEnd: periodEnd === null ? null : new Date(periodEnd * 1000),
    clientSecret: invoice?.confirmation_secret?.client_secret ?? null,
    discounts: raw.metadata?.markii_discounts ?? "",
    setupIntentId: raw.metadata?.markii_setup_intent ?? null,
    createdAt: new Date((raw.created ?? 0) * 1000),
  };
}

/** Everything the shopper has ever subscribed to on this account, newest first. */
export async function shopperSubscriptions(
  accountId: string,
  stripeCustomerId: string,
): Promise<{ ok: true; subscriptions: ExistingSubscription[] } | MembershipBillingFailure> {
  const query = new URLSearchParams({
    customer: stripeCustomerId,
    status: "all",
    limit: "100",
    "expand[]": "data.latest_invoice.confirmation_secret",
  });
  const res = await call<{ data?: RawSubscription[] }>(accountId, `/subscriptions?${query}`, {
    method: "GET",
  });
  if (!res.ok) return res;
  return { ok: true, subscriptions: (res.data.data ?? []).map(existingSubscription) };
}

/**
 * Every membership on this account waiting for its first payment, oldest first.
 * Stripe drops one by itself after a day, so there are never many.
 */
export async function unpaidSubscriptions(
  accountId: string,
): Promise<{ ok: true; subscriptions: ExistingSubscription[] } | MembershipBillingFailure> {
  const found: ExistingSubscription[] = [];
  for (let page = 0; page < 5; page++) {
    const query = new URLSearchParams({ status: "incomplete", limit: "100" });
    if (page > 0) query.set("starting_after", found[found.length - 1].id);
    const res = await call<{ data?: RawSubscription[]; has_more?: boolean }>(accountId, `/subscriptions?${query}`, { method: "GET" });
    if (!res.ok) return res;
    found.push(...(res.data.data ?? []).map(existingSubscription));
    if (!res.data.has_more || !res.data.data?.length) break;
  }
  return { ok: true, subscriptions: found.reverse() };
}

export async function readMembershipSubscription(
  accountId: string,
  subscriptionId: string,
): Promise<{ ok: true; subscription: ExistingSubscription } | MembershipBillingFailure> {
  const res = await call<RawSubscription>(
    accountId,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "GET" },
  );
  if (!res.ok) return res;
  return { ok: true, subscription: existingSubscription(res.data) };
}

/** What Stripe will do next with a membership. */
export type NextCharge =
  | {
      state: "due";
      at: Date;
      /** The price as Stripe will bill it, tax included. */
      totalMinor: number;
      /** What the card will be charged: the same, less any credit the member has. */
      dueMinor: number;
      currency: string;
      interval: "month" | "year";
      /** Nothing was charged when they joined. */
      free: boolean;
      /** What they paid on joining, while that is still their latest payment. */
      joined: { at: Date; paidMinor: number } | null;
    }
  /** Set to stop first, or there is nothing to pay. It may still change. */
  | { state: "none" }
  /** It has been charged since joining, a payment is owed, or the subscription has ended. */
  | { state: "past" };

/**
 * When a member is first charged after joining, and how much (D116, D117).
 *
 * Asked of Stripe rather than worked out here. Tax is Stripe's to add, and the date
 * moves when a store was offline as it came round, because that charge was voided.
 */
export async function nextChargeOf(
  accountId: string,
  subscriptionId: string,
  now: Date = new Date(),
): Promise<{ ok: true; charge: NextCharge } | MembershipBillingFailure> {
  const query = new URLSearchParams({ "expand[]": "latest_invoice" });
  const res = await call<{
    status?: string;
    cancel_at_period_end?: boolean;
    cancel_at?: number | null;
    metadata?: Record<string, string>;
    items?: { data?: { current_period_end?: number | null; price?: { recurring?: { interval?: string } | null } }[] };
    latest_invoice?: { status?: string; total?: number; amount_paid?: number; created?: number; billing_reason?: string } | null;
  }>(accountId, `/subscriptions/${encodeURIComponent(subscriptionId)}?${query}`, { method: "GET" });
  if (!res.ok) return res;

  const { status, latest_invoice: latest, items, cancel_at, cancel_at_period_end, metadata } = res.data;
  /** Drafted: it is charged within the hour, and the period has already moved on to the next. */
  if (latest?.status === "draft" && (latest.total ?? 0) > 0) return { ok: true, charge: { state: "none" } };
  const joining = latest?.billing_reason === "subscription_create";
  const charged =
    latest?.status === "open" ||
    latest?.status === "uncollectible" ||
    (latest?.status === "paid" && (latest.total ?? 0) > 0 && !joining);
  if ((status !== "active" && status !== "trialing") || charged) return { ok: true, charge: { state: "past" } };

  const item = items?.data?.[0];
  const end = item?.current_period_end ?? null;
  if (end === null || cancel_at_period_end === true || (cancel_at != null && cancel_at <= end)) {
    return { ok: true, charge: { state: "none" } };
  }
  /** The period is over and Stripe is about to charge: too late for a reminder, too early to say how it went. */
  if (end * 1000 <= now.getTime()) return { ok: true, charge: { state: "none" } };

  const preview = await call<{ total?: number; amount_due?: number; currency?: string }>(accountId, "/invoices/create_preview", {
    method: "POST",
    body: new URLSearchParams({ subscription: subscriptionId }),
  });
  if (!preview.ok) return preview;
  const { total, amount_due, currency } = preview.data;
  if (!total || !currency) return { ok: true, charge: { state: "none" } };
  return {
    ok: true,
    charge: {
      state: "due",
      at: new Date(end * 1000),
      totalMinor: total,
      dueMinor: amount_due ?? total,
      currency: currency.toUpperCase(),
      interval: item?.price?.recurring?.interval === "year" ? "year" : "month",
      free: Boolean(metadata?.markii_setup_intent),
      joined: joining && latest?.created ? { at: new Date(latest.created * 1000), paidMinor: latest.amount_paid ?? 0 } : null,
    },
  };
}

/**
 * Reads back who a subscription belongs to.
 *
 * Needed for the **first** `invoice.paid`, when no membership row exists yet:
 * checkout deliberately writes none, because there is no honest state for
 * "exists but not yet paid". The subscription's own metadata carries the link,
 * and this is how the webhook recovers it.
 *
 * The ids are returned as written and **must be re-checked against Markii's own
 * rows** by the caller. A merchant can edit metadata on their own Stripe
 * account, so treating these as authorisation would let one merchant's
 * subscription grant a membership on another's store.
 */
export async function membershipSubscriptionOwner(
  accountId: string,
  subscriptionId: string,
): Promise<
  | {
      ok: true;
      customerId: number | null;
      productId: number | null;
      discounts: { discountId: number; amountMinor: number; every: boolean }[];
    }
  | MembershipBillingFailure
> {
  const res = await call<{ metadata?: Record<string, string> }>(
    accountId,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "GET" },
  );
  if (!res.ok) return res;

  const num = (v: string | undefined) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  return {
    ok: true,
    customerId: num(res.data.metadata?.markii_customer_id),
    productId: num(res.data.metadata?.markii_product_id),
    discounts: readDiscountsNote(res.data.metadata?.markii_discounts),
  };
}

/**
 * Whether Stripe **answered** that it has no such subscription, or that this
 * account is not one Markii may ask about (D130). Anything else, a timeout or an
 * outage or a rejected key, says nothing about the member who has just paid.
 */
export function noSuchSubscription(res: MembershipBillingFailure): boolean {
  return res.stripeCode === "resource_missing" || res.stripeCode === "account_invalid";
}

/**
 * Stops the renewal at period end.
 *
 * Never immediate. The member paid through the end of the period, and cutting
 * access short would delete time they already bought — the same rule Markii's
 * own cancellation follows. Access lapses on its own when `ends_at` passes,
 * because nothing extends it any more.
 */
export async function cancelMembershipRenewal(
  accountId: string,
  subscriptionId: string,
): Promise<{ ok: true; currentPeriodEnd: Date | null } | MembershipBillingFailure> {
  const res = await call<{ items?: { data?: { current_period_end?: number | null }[] } }>(
    accountId,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "POST", body: new URLSearchParams({ cancel_at_period_end: "true" }) },
  );
  if (!res.ok) return res;
  const periodEnd = res.data.items?.data?.[0]?.current_period_end;
  return {
    ok: true,
    currentPeriodEnd:
      typeof periodEnd === "number" && Number.isFinite(periodEnd)
        ? new Date(periodEnd * 1000)
        : null,
  };
}

/**
 * Ends a subscription **now**, for when the membership behind it is being taken
 * away rather than left to run out.
 *
 * Not `cancel_at_period_end`: that leaves a payment Stripe is already retrying
 * alive, and one that went through would charge the shopper and reinstate the
 * access that was just removed.
 *
 * Stripe answers 404 to cancelling a subscription twice, so a refusal is checked
 * against the subscription itself — one already over is the outcome wanted. One
 * Stripe cannot find at all is **not**: subscriptions never disappear, so that
 * means the wrong account or the wrong mode, and it may still be charging.
 */
export async function endMembershipSubscription(
  accountId: string,
  subscriptionId: string,
): Promise<{ ok: true } | MembershipBillingFailure> {
  const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
  const res = await call<{ status?: string }>(accountId, path, { method: "DELETE" });
  if (res.ok) return { ok: true };
  const now = await call<{ status?: string }>(accountId, path, { method: "GET" });
  if (now.ok && (now.data.status === "canceled" || now.data.status === "incomplete_expired")) {
    return { ok: true };
  }
  return res;
}

/**
 * Stop a shopper's subscription **billing** without ending it — the pre-charge
 * half of a halted store.
 *
 * `pause_collection[behavior]=void` is the mechanism, and it is chosen over the
 * two obvious alternatives on purpose:
 *
 * - **Not `cancel`.** Cancelling is irreversible for the merchant: when they
 *   subscribe again they do not get their subscribers back, and Markii would
 *   have destroyed a book of recurring revenue over a lapsed trial. Pausing is
 *   undone by `resumeMembershipCollection` with one call.
 * - **Not voiding each invoice as it appears.** That is a race against Stripe's
 *   finalisation window and has to win every month; pausing is a standing
 *   instruction that holds until it is lifted.
 *
 * `void` rather than `keep_as_draft` so nothing accumulates to be collected
 * later: a merchant who returns after three months must not have Stripe hand
 * their members three back-dated invoices at once.
 *
 * **The shopper is never charged**, which is the whole point — this is what
 * makes the halt honest, rather than taking a payment and refusing the access it
 * bought.
 */
export async function pauseMembershipCollection(
  accountId: string,
  subscriptionId: string,
): Promise<{ ok: true; alreadyPaused: boolean } | MembershipBillingFailure> {
  const current = await call<{ pause_collection?: { behavior?: string } | null }>(
    accountId,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "GET" },
  );
  if (!current.ok) return current;
  /** Idempotent: Stripe raises `invoice.created` monthly and this must not thrash. */
  if (current.data.pause_collection?.behavior === "void") {
    return { ok: true, alreadyPaused: true };
  }

  const res = await call(accountId, `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    method: "POST",
    body: new URLSearchParams({ "pause_collection[behavior]": "void" }),
  });
  if (!res.ok) return res;
  return { ok: true, alreadyPaused: false };
}

/**
 * Lift the pause. Sending the field empty is Stripe's documented way to clear
 * it; there is no `resume` verb.
 *
 * Billing restarts on the subscription's own schedule — Stripe does **not**
 * back-bill the paused periods, because they were voided rather than kept as
 * drafts. The member simply resumes paying from the next cycle, which is the
 * right answer: they got no access while the store was dark and should not be
 * charged for it retroactively.
 */
export async function resumeMembershipCollection(
  accountId: string,
  subscriptionId: string,
): Promise<{ ok: true; alreadyActive: boolean } | MembershipBillingFailure> {
  /**
   * Read first, mirroring `pauseMembershipCollection`. That symmetry is what
   * makes this safe to call speculatively — on every `invoice.created` for a
   * healthy store, say — instead of only where a pause is known to exist. A
   * blind write would be a needless mutation on a merchant's own subscription
   * every billing cycle.
   */
  const current = await call<{ pause_collection?: { behavior?: string } | null }>(
    accountId,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "GET" },
  );
  if (!current.ok) return current;
  if (!current.data.pause_collection) return { ok: true, alreadyActive: true };

  const res = await call(accountId, `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    method: "POST",
    body: new URLSearchParams({ pause_collection: "" }),
  });
  if (!res.ok) return res;
  return { ok: true, alreadyActive: false };
}

/**
 * How long one billing interval is worth of access, in days.
 *
 * Deliberately generous at the boundaries (31 and 366). `ends_at` is extended
 * from whichever is later — now, or the current expiry — so a slightly long
 * grant never compounds: the next renewal simply starts from the later date.
 * Erring short would instead lapse a paying member's access for a day before
 * Stripe's next invoice arrives, which is the failure a member actually notices.
 */
export function intervalDays(interval: Exclude<MembershipInterval, "none">): number {
  return interval === "year" ? 366 : 31;
}
