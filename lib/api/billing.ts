import { apiDelete, apiGet, apiPost } from "./client";
import { invokeAction } from "./actions";
import { callWhenLive } from "./planned";

const BILLING_SECTION = "API §17";

/**
 * §17 is now ✅ LIVE **in full** — subscriptions, plan changes with a proration
 * preview, payment methods, invoices, and threshold-fee invoicing.
 *
 * It previously landed in halves, and these types described the earlier half:
 * `subscription` was pinned to `null` and `invoices` to `never[]`, which was
 * accurate when nothing could exist. Left alone they would have been worse than
 * stale — TypeScript would have stopped a screen from reading data the API was
 * really returning, which is the two-sided-flip failure `docs/FRONTEND.md`
 * records. **Backend owns correcting this in the same change that moves the
 * badge.**
 *
 * Chargeback Assist can be bought (D166). Agent Ops is not sold: the agents are part
 * of every plan, so asking to buy it answers `409`.
 */
const BILLING_API_LIVE = true;

/** The plans anyone can pick, with a published price. */
export type PublicPlanId = "starter" | "growth" | "scale";
/** What an org can be on. Enterprise has no published price: its terms are agreed per merchant (D59). */
export type PlanId = PublicPlanId | "enterprise";
export type BillingInterval = "month" | "year";

/**
 * What Markii agreed with one Enterprise merchant (D59). Billed monthly only. A
 * merchant holding terms while on another plan has been **offered** Enterprise:
 * show the card with these numbers and let them confirm.
 */
export type EnterpriseTerms = {
  monthlyPriceMinor: number;
  gmvThresholdMinor: number;
  overageRateBps: { physical: number; digital: number };
  storeLimit: number;
  media: { storageGb: number; monthlyEgressGb: number };
  /** Absent on older terms. Read it with `enterpriseCartMaxDays` (`lib/plans.ts`). */
  abandonedCartMaxDays?: number;
};

/**
 * How the sales fee above the threshold is collected (D59). `per_sale` takes it
 * out of each card payment, so it arrives as a smaller payout; `invoice` adds it
 * to the monthly Markii invoice and is an Enterprise choice.
 */
export type FeeCollection = "per_sale" | "invoice";

export type Entitlements = {
  storeLimit: number;
  staffSeatLimit: number | null;
  gmvThresholdMinor: number;
  /** Per fee class — physical and digital bill at different rates (D39). */
  overageRateBps: { physical: number; digital: number };
  media: { storageGb: number; monthlyEgressGb: number };
  /** The longest an abandoned cart may be kept, in days after it stops working (D80). */
  abandonedCartMaxDays: number;
  /** AI use for the whole team each month, in Sonnet tokens (D119). */
  aiSonnetTokensPerMonth: number;
  addOns: { agentOps: boolean; chargebackAssist: boolean };
};

export type PlanCatalogItem = {
  planId: PublicPlanId;
  monthlyPriceMinor: number;
  annualPerMonthMinor: number;
  gmvThresholdMinor: number;
  overageRateBps: { physical: number; digital: number };
  storeLimit: number;
  staffSeatLimit: number | null;
  media: Entitlements["media"];
  abandonedCartMaxDays: number;
  /** One monthly AI allowance, shown as each model's tokens (D119). Not three allowances to add up. */
  aiTokensPerMonth: { haiku: number; sonnet: number; opus: number };
  includedAddOns: Partial<Entitlements["addOns"]>;
  /** Both per month; `annualPerMonth` applies when billed yearly. */
  billing: { monthly: number; annualPerMonth: number };
};

/**
 * Whether a displayed price is a settled commitment.
 *
 * `"proposed"` meant "do not present this as final" and every price surface
 * carried a caveat because of it. The §3 plan schedule was signed off on
 * 2026-08-10, so plan prices are `"final"`.
 */
export type PriceStatus = "proposed" | "final";

export type PlansResponse = {
  currency: string;
  items: PlanCatalogItem[];
  /**
   * `"final"` since 2026-08-10 — the owner signed off the §3 plan schedule, so
   * screens may present these as settled prices.
   *
   * **Kept as a union rather than swapped to a bare `"final"` literal.** Pinning
   * it to one value is what made this a breaking change to flip, and prices can
   * move again. Read it; do not assume it.
   */
  status: PriceStatus;
  note: string;
  /**
   * Deliberately empty. Competitor comparisons are factual claims and must
   * carry a verification date from `docs/COMPETITORS.md` — never hardcoded.
   */
  comparisons: never[];
  comparisonsNote: string;
};

export type UpgradeSuggestion = {
  planId: string;
  monthlyDeltaMinor: number;
  projectedAnnualSavingMinor: number;
} | null;

export type UsageResponse = {
  /** Always `"USD"`, whatever the account's own currency (D134). Format every amount here with it. */
  currency: string;
  /** Null until a first production sale exists — never 0, which reads as "nothing sold". */
  yearNetSalesMinor: number | null;
  /** The calendar year being counted, UTC. It starts again from zero at `end` (D120). */
  year: { start: string; end: string };
  /** What `yearNetSalesMinor` is measured against, everything sold together (D120). */
  thresholdMinor: number;
  /** Per class, because the rates differ (D39). */
  overageRateBps: { physical: number; digital: number };
  /**
   * What each kind of sale adds. Both count toward the **one** threshold above, so
   * draw one bar, from `yearNetSalesMinor`. Empty before a first production sale.
   */
  byClass: {
    productClass: "physical" | "digital";
    yearNetSalesMinor: number;
    overageRateBps: number;
    periodNetSalesMinor: number;
    billableThisPeriodMinor: number;
    feeAccruedMinor: number;
    projectedPeriodFeeMinor: number | null;
  }[];
  state: "below" | "approaching" | "above" | null;
  period: { start: string; end: string };
  periodNetSalesMinor: number | null;
  billableThisPeriodMinor: number | null;
  feeAccruedMinor: number | null;
  feeCollection: FeeCollection;
  /**
   * What really came out of this period's sales, less anything returned on
   * refunds. It can be lower than `feeAccruedMinor`, which is the formula over the
   * whole period: x402 orders carry no fee.
   */
  feeTakenThisPeriodMinor: number | null;
  projectedPeriodFeeMinor: number | null;
  projectionBasis: "run_rate_to_period_end" | null;
  upgradeSuggestion: UpgradeSuggestion;
  processorFeesNote: string;
  dataSource: "production" | "not_yet_measured";
  /**
   * Where the figure for the year came from. **Null means it was summed live
   * for this request**; a timestamp means it came from the nightly §4.5 rollup
   * and is at most a day old.
   *
   * Additive — ignoring it changes nothing. Render it only where the number
   * carries a decision, such as a threshold position: "as of 02:00" is honest
   * there, and noise everywhere else. The current-period figures are always live.
   */
  yearAsOf: string | null;
  /**
   * Sales in a currency nobody publishes an exchange rate for, so the total above
   * is known-incomplete. They carry no fee, and the count makes the gap visible.
   */
  unconvertedRecordCount: number;
  /**
   * Sales metered before the physical/digital split existed (D39). They are in
   * `yearNetSalesMinor` but in neither class, so the parts will not
   * add to the total — reported rather than silently bucketed.
   */
  unclassifiedRecordCount: number;
  /** What the merchant is actually charged right now, and why. Always surface it. */
  billingStatus: { charging: boolean; reason: string };
};

/** A merchant's billing address — Stripe's field names, camel-cased. */
export type BillingAddress = {
  line1: string;
  line2: string | null;
  city: string | null;
  /** State, province, or region. Required for US and CA. */
  state: string | null;
  postalCode: string;
  /** ISO 3166-1 alpha-2, uppercase. */
  country: string;
};

/**
 * Whether Markii's own invoice carries sales tax (G3), and if not, whose job it
 * is. **Render the reason, not just the boolean**: `no_billing_address` is a
 * form the merchant fills in; `tax_not_active` is nothing they can do.
 */
export type PlatformTax = {
  applied: boolean;
  reason: "active" | "no_billing_address" | "tax_not_active" | "billing_not_configured";
  /** Merchant-facing copy for the state — one sentence, safe to render as-is. */
  message: string;
  /** Set when Stripe's tax-settings read itself failed; the reason then defaults to `tax_not_active`. */
  settingsError?: string | null;
};

export type SubscriptionResponse = {
  planId: PlanId;
  /** ISO while Markii gives this account its plan at no charge (D178). Offer nothing to buy: every purchase answers `409`. */
  planGivenAt: string | null;
  /** Null until the merchant sets one. Edit with `updateBillingAddress`. */
  billingAddress: BillingAddress | null;
  tax: PlatformTax;
  /** What screens gate on — never the plan name (`docs/PRICING.md` §5). */
  entitlements: Entitlements;
  pricing: {
    monthlyPriceMinor: number;
    annualPerMonthMinor: number;
    currency: string;
    status: PriceStatus;
  };
  /** Null until Markii has agreed Enterprise terms with this merchant. */
  enterpriseTerms: EnterpriseTerms | null;
  /** What applies today. Change it with `setFeeCollection`, on Enterprise only. */
  feeCollection: FeeCollection;
  /** The metering window the threshold fee is computed over — **not** a Stripe billing period. */
  meteringPeriod: { start: string; end: string; basis: "calendar_month" };
  /** Null when this org has never subscribed. */
  subscription: Subscription | null;
  /** Present only when the card lookup itself failed — distinct from "no card". */
  paymentMethodState: { code: "unavailable"; message: string } | null;
  subscriptionState: {
    code: "active" | "given" | "not_subscribed" | "inactive" | "configuration_required";
    message: string;
    resolution?: string;
    /** Whether the *subscription* is charging. Threshold fees are reported separately. */
    charging: boolean;
    thresholdFeesCharging?: boolean;
  };
  /**
   * Whether the account may transact at all — **a different question from which
   * plan it is on**, and the one that decides whether the storefront serves.
   *
   * Every new merchant gets one free month, no card required. When it lapses
   * with nothing bought the storefront stops serving and stops accepting orders,
   * and every mutating action answers `402 TRIAL_ENDED` until a plan is bought.
   * Reads keep working throughout — a merchant out of standing can still see and
   * export their catalog, orders and customers.
   *
   * `ungated` is an org with no trial date recorded (pre-0035 rows). It is
   * treated as good standing on purpose; do not render it as a warning.
   */
  standing: AccountStanding;
};

/**
 * Where a failing renewal has got to (D10). `step` and `holds` are derived
 * from `since` and the clock on every request — nothing here is stored, so
 * the banner can trust it to the minute.
 *
 * | step                | holds                          |
 * |---------------------|--------------------------------|
 * | `grace`             | nothing — banner and email     |
 * | `restricted_growth` | new storefronts, new tokens    |
 * | `restricted_writes` | every mutation except billing  |
 * | `suspended`         | the storefront                 |
 */
export type Dunning = {
  step: "grace" | "restricted_growth" | "restricted_writes" | "suspended";
  /** ISO — the first failed renewal. */
  since: string;
  /** Whole days into the episode. */
  day: number;
  nextStep: Dunning["step"] | null;
  /** ISO, or null at the last rung. Render it: "changes go on hold on the 28th" beats "soon". */
  nextStepAt: string | null;
  holds: { growth: boolean; writes: boolean; storefront: boolean };
};

export type AccountStanding =
  /**
   * Held by Markii itself (G12, 2026-09-15) — a platform operator's decision,
   * never a billing state, and reported ahead of every billing state because
   * paying does not lift it. **Render it above everything, on every page,
   * with a support link and no subscribe button** — writes answer
   * `403 ACCOUNT_SUSPENDED` (its own code: not `FORBIDDEN`, so do not suggest
   * asking an admin; not 402, so do not open the plan picker). The operator's
   * reason is not on the wire; `message` is the whole merchant-facing copy.
   */
  | { state: "suspended"; message: string; since: string }
  /**
   * Closed by its owner (D70). Stores are offline and writes answer
   * `403 ACCOUNT_CLOSED`. **Show it on every page with `eraseAt`**, when
   * everything is deleted; the owner reopens it with `reopenAccount()`.
   */
  | { state: "closed"; message: string; since: string; eraseAt: string }
  | { state: "subscribed"; message: string }
  /**
   * A renewal payment is failing. **Render this above everything, on every
   * dashboard page**, with the card-update path — never the subscribe button,
   * which would sell a paying merchant the plan they already have. The
   * storefront stays live until `holds.storefront`.
   */
  | { state: "past_due"; message: string; dunning: Dunning }
  | {
      state: "trialing";
      message: string;
      /** ISO. Show the date, not just the countdown — merchants plan against dates. */
      endsAt: string;
      /** Whole days, floored. 0 on the final day, never negative. */
      daysLeft: number;
    }
  | { state: "expired"; message: string; endedAt: string }
  | { state: "ungated"; message: string };

export type Subscription = {
  planId: PlanId;
  interval: BillingInterval | null;
  /**
   * Stored verbatim from Stripe, so wider than the five worth rendering:
   * `incomplete`, `incomplete_expired`, and `paused` also occur.
   */
  status: string;
  /** Stripe's billing period — **not** the metering period above. */
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  paymentMethod: { brand: string; last4: string; expMonth: number; expYear: number } | null;
  /**
   * **Gate on this, not on `status` and not on the subscription merely
   * existing.** A subscription can exist and grant nothing — `incomplete` is one
   * whose first invoice was never paid — and showing a tier for it would tell a
   * merchant they are on a plan nobody is charging them for.
   */
  entitlesPlan: boolean;
};

/**
 * A closed period's fee assessment — **not an invoice**.
 *
 * An invoice is a demand for payment; an assessment is what a period *measured*.
 * They now both exist and arrive under separate keys, and **must not be merged
 * into one list**.
 */
export type FeeAssessment = {
  id: string;
  periodStart: string;
  periodEnd: string;
  planId: PlanId;
  /** Null on assessments closed before physical/digital split (D39). */
  productClass: "physical" | "digital" | null;
  currency: string;
  thresholdMinor: number;
  overageRateBps: number;
  /** Everything sold from January 1 to the period's end. Before D120: this class's last twelve months. */
  yearNetSalesMinor: number;
  periodNetSalesMinor: number;
  billableMinor: number;
  /** What is left to invoice for the period — zero when every sale settled its own fee. */
  feeMinor: number;
  /** Already taken out of the period's sales (D59). Show it, or a zero fee reads as "free". */
  takenAtSaleMinor: number;
  /** The formula's own inputs — "why this number" answered from the row. */
  workings: unknown;
  recordCount: number;
  invoiced: boolean;
  /**
   * Null on an `invoiced` row means **settled, nothing owed** — the merchant was
   * under their threshold. `invoiced` alone cannot express that, so render the
   * two together or a $0 period reads as an unpaid bill.
   */
  stripeInvoiceItemId: string | null;
  invoicedAt: string | null;
  closedAt: string;
};

export type InvoiceLine = {
  description: string;
  amountMinor: number;
  quantity: number | null;
  /** Set on a threshold-fee line, linking it to the assessment that produced it. */
  assessmentId?: string | null;
};

export type Invoice = {
  id: string;
  number: string | null;
  status: string;
  currency: string;
  totalMinor: number;
  amountPaidMinor: number;
  amountDueMinor: number;
  createdAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  /** Stripe-hosted. Link these — never proxy or re-render a merchant's invoice. */
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  lines: InvoiceLine[];
};

/** `GET /api/billing/invoices/:id` — lines carry the assessment behind a fee. */
export type InvoiceDetail = Omit<Invoice, "lines"> & {
  lines: (InvoiceLine & { feeAssessment: FeeAssessment | null })[];
  documentsAreStripeHosted: true;
};

export type InvoicesResponse = {
  assessments: FeeAssessment[];
  total: number;
  page: number;
  limit: number;
  /** Stripe's real invoices. Empty is a real answer, not a placeholder. */
  invoices: Invoice[];
  /** Null when invoices were fetched fine — the states are why the list is empty. */
  invoicesState:
    | { code: "configuration_required"; message: string; resolution?: string }
    | { code: "not_subscribed"; message: string }
    | { code: "unavailable"; message: string }
    | null;
  /** Null when there are no assessments to describe. */
  assessmentsState:
    | { code: "pending"; message: string; resolution?: string }
    | { code: "billed"; message: string }
    | null;
};

export function listPlans(init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiGet<PlansResponse>("/api/billing/plans", undefined, init),
  );
}

export function getSubscription(init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiGet<SubscriptionResponse>("/api/billing/subscription", undefined, init),
  );
}

/**
 * Mutating billing routes delegate to the action registry (§22), so they return
 * an **invocation outcome** rather than the resource. The value is under
 * `result`.
 */
export type ActionOutcome<T> = {
  invocationId: string;
  ok: boolean;
  result?: T;
  dryRun: boolean;
};

export type PlanChangePreview = {
  kind: "first_subscription" | "plan_change";
  /** Includes `taxMinor` when tax applied. */
  amountDueMinor: number;
  currency: string;
  lines: { description: string; amountMinor: number }[];
  nextChargeAt: string | null;
  /**
   * Tax inside `amountDueMinor`, on its own line. Absent on an untaxed local
   * preview (a first subscription with no address on file); `0` when Stripe
   * computed and found none owed.
   */
  taxMinor?: number;
  /**
   * `complete` — rates applied (possibly 0%). `requires_location_inputs` —
   * Tax was on but the address did not resolve, so the amount is untaxed.
   * `not_applied` — Tax was off for this preview. Do not collapse these into
   * one boolean: on a $0 tax line the first two look identical and mean
   * opposite things.
   */
  taxStatus?: string;
};

export type PlanChangeResult = {
  /** False on a preview. Nothing was charged and no entitlement moved. */
  confirmed: boolean;
  charging: boolean;
  note: string;
  /** Whether this subscription's invoices carry tax, and why not if not (G3). */
  tax: PlatformTax;
  /** Present only on a preview. */
  preview?: PlanChangePreview;
  subscriptionId?: string;
  status?: string;
  planId?: PlanId;
  /** Present when a first subscription needs confirming in Stripe Elements. */
  clientSecret?: string | null;
  publishableKey?: string | null;
  /**
   * True when the `clientSecret` reopens the invoice on a subscription that
   * already existed but was never paid, rather than opening a new one. Nothing
   * extra is charged — say "resume", not "subscribe again", or the merchant
   * will reasonably fear a second bill.
   */
  resumed?: boolean;
  /**
   * The id of a dead subscription (expired, or gone from Stripe) that was
   * discarded to make room for this one. Present only when that happened.
   */
  replaced?: string | null;
};

/**
 * Change plan — **two steps, and the first one writes nothing.**
 *
 * Without `confirm: true` this returns Stripe's own proration preview
 * (`result.preview`); call again with `confirm: true` to apply exactly what the
 * merchant was shown. Do not compute the amount locally — proration depends on
 * elapsed period, existing credits, and customer balance, so a local estimate
 * will sometimes disagree with the real charge.
 *
 * `organizations.planId` moves only once Stripe says the subscription is paid,
 * so a `confirmed` response with an `incomplete` status has **not** granted the
 * plan yet.
 *
 * **An unpaid subscription is not a dead end and must not be rendered as one.**
 * Calling this for the plan it is already on reopens that subscription's own
 * invoice and returns its `clientSecret` with `resumed: true`; calling it for a
 * different plan discards it and starts the chosen one. A subscription Stripe
 * has expired or lost is cleared automatically and this behaves as a first
 * subscription. So the button for a pending plan is a live "Resume payment",
 * never a disabled "Payment pending".
 */
export function updateSubscription(
  body: { planId: PlanId; interval?: BillingInterval; confirm?: boolean },
  init?: RequestInit,
) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiPost<ActionOutcome<PlanChangeResult>>("/api/billing/subscription", body, init),
  );
}

export function getBillingUsage(init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiGet<UsageResponse>("/api/billing/usage", undefined, init),
  );
}

export function listInvoices(
  query?: { page?: number; limit?: number },
  init?: RequestInit,
) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiGet<InvoicesResponse>("/api/billing/invoices", query, init),
  );
}

/** One invoice, line-itemized. A fee line carries the assessment behind it. */
export function getInvoice(id: string, init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiGet<InvoiceDetail>(`/api/billing/invoices/${encodeURIComponent(id)}`, undefined, init),
  );
}

/**
 * Cancel at period end. **Never immediate for paid access** — the merchant paid
 * through the end of the period, so a consequence summary should say what they
 * keep and until when (`subscription.currentPeriodEnd`).
 *
 * **One case ends immediately, and the response says so.** A subscription that
 * never granted a plan — `incomplete`, expired, or already gone from Stripe —
 * is *discarded* rather than scheduled: there is no paid period to run out.
 * Branch on `result.discarded` and tell the merchant nothing was charged,
 * because "cancellation scheduled — you keep access until…" is simply false
 * there and names a date that does not exist.
 *
 * This is also the only exit from that state, so render the control whenever a
 * subscription exists — **not** only when `entitlesPlan` is true.
 */
export function cancelSubscription(init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiDelete<
      ActionOutcome<{
        cancelAtPeriodEnd: boolean;
        endsAt: string | null;
        /** True when the subscription was ended outright because it granted nothing. */
        discarded?: boolean;
        note?: string;
      }>
    >("/api/billing/subscription", init),
  );
}

/**
 * A Stripe SetupIntent client secret, plus the publishable key Elements must
 * mount with.
 *
 * **Use the returned `publishableKey`, never one read from elsewhere.** The
 * server refuses when the publishable and secret keys are in different Stripe
 * modes — a `pk_live_` cannot confirm a secret issued by an `sk_test_` — and
 * handing you the key it validated is how it tells you which one is safe.
 */
export function createSetupIntent(init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiPost<ActionOutcome<{ clientSecret: string; publishableKey: string; customerId: string }>>(
      "/api/billing/payment-method",
      undefined,
      init,
    ),
  );
}

/**
 * **Required after Elements confirms a SetupIntent.** Attaching a card does not
 * make it the one invoices are charged to — skip this and the merchant sees a
 * saved card while the next renewal fails against nothing.
 */
export function setDefaultPaymentMethod(paymentMethodId: string, init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiPost<ActionOutcome<{ applied: boolean }>>(
      "/api/actions/billing.setDefaultPaymentMethod",
      { paymentMethodId },
      init,
    ),
  );
}

export type BillingAddressInput = {
  line1: string;
  line2?: string | null;
  city?: string | null;
  /** Required for US and CA — the API refuses without it. */
  state?: string | null;
  postalCode: string;
  country: string;
};

export type UpdateBillingAddressResult = {
  address: BillingAddress;
  tax: PlatformTax;
  note: string;
};

/**
 * Set the org's billing address (G3). Writes it to the merchant's Stripe
 * customer in the same call, and — if a subscription is live — switches tax
 * on from the next invoice. Undoable. Not step-up gated: it changes what a
 * future invoice adds, not what is charged today.
 */
export function updateBillingAddress(address: BillingAddressInput, init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiPost<ActionOutcome<UpdateBillingAddressResult>>(
      "/api/actions/billing.updateBillingAddress",
      { address },
      init,
    ),
  );
}

/**
 * Choose how the sales fee is collected, for sales from now on. `invoice` answers
 * `409` on any plan but Enterprise.
 */
export function setFeeCollection(collection: FeeCollection) {
  return invokeAction<{ collection: FeeCollection; note: string }>("billing.setFeeCollection", {
    collection,
  });
}

export type Addon = "agentOps" | "chargebackAssist";

export type AddonResponse = {
  addon: Addon;
  label: string;
  /** What gates read. True via purchase **or** because the plan includes it. */
  entitled: boolean;
  includedInPlan: boolean;
  purchased: boolean;
  /** Billed as often as the plan is, before tax. Null for Agent Ops, which is not sold. */
  pricing: { monthlyPriceMinor: number; currency: string; interval: BillingInterval; renewalMinor: number } | null;
  /** Offer it only on `available`. `not_on_sale`: this deployment has no Stripe price for it yet. */
  availability: { code: "available" | "bought" | "included" | "plan_needed" | "not_on_sale" | "not_sold"; message: string };
};

export type AddOnPurchase = {
  confirmed: boolean;
  charging: boolean;
  note: string;
  /** What is charged today, from Stripe. Only before confirming. */
  preview?: Omit<PlanChangePreview, "kind">;
  /** Each renewal, before tax. Only before confirming. */
  renewal?: { amountMinor: number; currency: string; interval: BillingInterval; at: string | null };
};

/**
 * Buy Chargeback Assist (D166). Without `confirm`, what it would cost. With it the card is
 * charged at once; `409` with `details.reason: "card_refused"` means nothing changed.
 */
export function buyAddOn(confirm: boolean, init?: RequestInit) {
  return apiPost<ActionOutcome<AddOnPurchase>>("/api/billing/addons/chargebackAssist", { confirm }, init);
}

/** Stops it at once. The unused days come off the next invoice. */
export function removeAddOn(init?: RequestInit) {
  return apiDelete<ActionOutcome<{ removed: boolean }>>("/api/billing/addons/chargebackAssist", init);
}

/** What the org has. Render `includedInPlan` apart from `purchased`: a Scale merchant must not be asked to buy it. */
export function getAddon(addon: Addon, init?: RequestInit) {
  return callWhenLive(BILLING_API_LIVE, BILLING_SECTION, () =>
    apiGet<AddonResponse>(`/api/billing/addons/${addon}`, undefined, init),
  );
}
