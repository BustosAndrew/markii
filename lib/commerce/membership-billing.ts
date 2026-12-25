import "server-only";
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

/**
 * The recurring Price for a membership product, on the merchant's account.
 *
 * Created once and stored on the product. Minting a fresh Price per checkout
 * would work, but it litters the merchant's own Stripe dashboard with hundreds
 * of identical prices for one plan — and they have to live in that dashboard.
 *
 * **The amount is passed through unscaled.** It is already the currency's
 * smallest unit, which is what Stripe expects; a `/100` here would overcharge a
 * JPY shopper a hundredfold (D31).
 */
export async function createRecurringPrice(input: {
  accountId: string;
  productId: number;
  productName: string;
  amountMinor: number;
  currency: string;
  interval: Exclude<MembershipInterval, "none">;
}): Promise<{ ok: true; priceId: string } | MembershipBillingFailure> {
  const body = new URLSearchParams({
    unit_amount: String(input.amountMinor),
    currency: input.currency.toLowerCase(),
    "recurring[interval]": input.interval,
    /**
     * `product_data` rather than a pre-made product: this is the merchant's
     * catalogue item, and Stripe only needs enough to render a recognisable line
     * on the shopper's receipt and in the merchant's dashboard.
     */
    "product_data[name]": input.productName,
    "metadata[markii_product_id]": String(input.productId),
  });

  const res = await call<{ id?: string }>(input.accountId, "/prices", {
    method: "POST",
    body,
    idempotencyKey: `markii_memprice_${input.productId}_${input.interval}_${input.amountMinor}`,
  });
  if (!res.ok) return res;
  if (!res.data.id) {
    return { ok: false, code: "unavailable", message: "Stripe created no price id." };
  }
  return { ok: true, priceId: res.data.id };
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
};

type RawSubscription = {
  id: string;
  status: string;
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
  { ok: true; customerId: number | null; productId: number | null } | MembershipBillingFailure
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
  };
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
