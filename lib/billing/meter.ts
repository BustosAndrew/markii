import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db, organizations, usageRecords, type DbHandle, type FeeCollection } from "../db";
import type { ProductClass } from "../commerce/product-class";
import { entitlementsFor, planCatalog, pricingFor } from "../plans";
import { readYearSales } from "./rollup";
import {
  computeThresholdFee,
  meterState,
  projectPeriodFee,
  suggestUpgrade,
  yearStart,
  type MeterState,
} from "./fees";
import { statusGrantsPlan } from "./mirror";
import { collectsPerSale } from "./sale-fee";
import { BILLING_CURRENCY } from "./usd";

/**
 * The threshold meter (§17 `GET /api/billing/usage`).
 *
 * Reads the **immutable usage ledger**, never a live join over orders
 * (`docs/PRICING.md` §4.5). Orders mutate — a refund, a cancellation, an edit —
 * and a fee recomputed from them would change after it was invoiced. The ledger
 * cannot, which is why it was written at event time with checkout rather than
 * added here.
 *
 * **Test-mode records never count**, and that is enforced at write time as well
 * as filtered here (§4.1). Two independent guards, because a demo store
 * inflating a real merchant's threshold is a billing dispute.
 */

/**
 * Twelve months back. **Never the fee's window**, which is the calendar year
 * (`yearStart`, D120): only what a whole year of this merchant's sales looks like,
 * for saying whether a bigger plan would cost them less.
 */
export function trailing12Start(now = new Date()): Date {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d;
}

/** The current monthly billing period. Calendar months until Stripe defines real ones. */
export function currentPeriod(now = new Date()): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

/**
 * The most recently *finished* period — the only one a scheduler may close.
 *
 * Closing freezes a number a merchant is charged for, so it may only ever run
 * against a window that can no longer receive sales. Closing the *current*
 * period would freeze a partial month, and because close is idempotent on
 * `(orgId, periodStart)` the rest of that month would then never be assessed at
 * all — the merchant is undercharged and nothing in the system looks wrong.
 *
 * Derived from `currentPeriod` rather than computed separately so the two can
 * never disagree about where a month begins.
 */
/**
 * The calendar period *containing* an instant.
 *
 * Normalising to the containing month rather than demanding an exact month
 * boundary means a caller who passes `2026-07-15` closes July — the period that
 * instant belongs to, not a different one. Rejecting it instead would only push
 * every caller into duplicating this arithmetic, and the copies would drift from
 * `currentPeriod`.
 */
export function periodStartingAt(within: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(within.getUTCFullYear(), within.getUTCMonth(), 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { start, end };
}

export function previousPeriod(now = new Date()): { start: Date; end: Date } {
  const { start: currentStart } = currentPeriod(now);
  const start = new Date(
    Date.UTC(currentStart.getUTCFullYear(), currentStart.getUTCMonth() - 1, 1),
  );
  return { start, end: currentStart };
}

/**
 * Net sales over a window, in US cents (D134): each at the rate of its own day, so
 * the total never moves with the exchange rate, or with the account's currency.
 *
 * **A sale nobody publishes a rate for is left out and counted separately.** Summing
 * it as zero would hide it; inventing a rate would corrupt a number that decides what
 * a merchant is charged. So it is reported as a gap, and the meter says so.
 */
async function netSalesBetween(
  handle: DbHandle,
  orgId: string,
  from: Date,
  to: Date,
): Promise<NetSalesWindow & { feeTakenMinor: number; unsettledSales: number }> {
  const window = and(
    eq(usageRecords.orgId, orgId),
    eq(usageRecords.environment, "production"),
    gte(usageRecords.occurredAt, from),
    lt(usageRecords.occurredAt, to),
  );

  const uncounted = and(isNull(usageRecords.convertedMinor), eq(usageRecords.type, "sale"));

  /** Grouped by fee class: they share one threshold, but each has its own rate above it (D120). */
  const rows = await handle
    .select({
      productClass: usageRecords.productClass,
      total: sql<string>`coalesce(sum(${usageRecords.convertedMinor}), 0)`,
      feeTaken: sql<string>`coalesce(sum(${usageRecords.feeConvertedMinor}), 0)`,
      unsettled: sql<number>`count(*) filter (where ${usageRecords.convertedMinor} is not null and ${usageRecords.type} = 'sale' and ${usageRecords.feeMinor} is null)::int`,
    })
    .from(usageRecords)
    .where(window)
    .groupBy(usageRecords.productClass);

  const byClass: Record<ProductClass, number> = { physical: 0, digital: 0 };
  let unclassifiedMinor = 0;
  for (const row of rows) {
    const amount = Number(row.total);
    /**
     * A null class is money metered before the split existed. It counts toward
     * the threshold like any sale, but no rate is guessed for it, so it is
     * **not** put under either kind. It is reported instead, the same way an
     * unconvertible currency is.
     */
    if (row.productClass == null) unclassifiedMinor += amount;
    else byClass[row.productClass] += amount;
  }

  const [gap] = await handle
    .select({ n: sql<number>`count(*)::int` })
    .from(usageRecords)
    .where(and(window, uncounted));

  const [unclassified] = await handle
    .select({ n: sql<number>`count(*)::int` })
    .from(usageRecords)
    .where(and(window, isNull(usageRecords.productClass)));

  return {
    byClass,
    feeTakenMinor: rows.reduce((n, r) => n + Number(r.feeTaken), 0),
    unsettledSales: rows.reduce((n, r) => n + Number(r.unsettled), 0),
    totalMinor: byClass.physical + byClass.digital + unclassifiedMinor,
    unclassifiedMinor,
    unconvertedCount: Number(gap?.n ?? 0),
    unclassifiedCount: Number(unclassified?.n ?? 0),
  };
}

type NetSalesWindow = {
  byClass: Record<ProductClass, number>;
  /** Every class plus anything unclassified — the merchant's real net sales. */
  totalMinor: number;
  unclassifiedMinor: number;
  unconvertedCount: number;
  unclassifiedCount: number;
};

/**
 * What one kind of sale adds. Both kinds count toward the one threshold on the
 * meter itself (D120), so a position against it is never given per class.
 */
export type ClassMeter = {
  productClass: ProductClass;
  yearNetSalesMinor: number;
  overageRateBps: number;
  periodNetSalesMinor: number;
  billableThisPeriodMinor: number;
  feeAccruedMinor: number;
  projectedPeriodFeeMinor: number | null;
};

export type UsageMeter = {
  /** Always US dollars, whatever the account's currency (D134). */
  currency: string;
  /** Null until a first production sale exists — never 0, which reads as "nothing sold". */
  yearNetSalesMinor: number | null;
  /** The calendar year being counted, UTC. It starts again from zero at `end`. */
  year: { start: string; end: string };
  /** What `yearNetSalesMinor` is measured against, everything sold together. */
  thresholdMinor: number;
  /** Per class, since the rates differ (`docs/PRICING.md` §3). */
  overageRateBps: { physical: number; digital: number };
  /** What each kind of sale adds. Empty before a first production sale. */
  byClass: ClassMeter[];
  state: MeterState | null;
  period: { start: string; end: string };
  periodNetSalesMinor: number | null;
  billableThisPeriodMinor: number | null;
  feeAccruedMinor: number | null;
  /** How the fee is collected (D59): out of each card sale, or on the monthly invoice. */
  feeCollection: FeeCollection;
  /** What actually came out of this period's sales, net of fees returned on refunds. */
  feeTakenThisPeriodMinor: number | null;
  projectedPeriodFeeMinor: number | null;
  projectionBasis: "run_rate_to_period_end" | null;
  upgradeSuggestion: ReturnType<typeof suggestUpgrade>;
  processorFeesNote: string;
  dataSource: "production" | "not_yet_measured";
  /**
   * When the figure for the year was computed. **Null means it was summed
   * live for this request**; a timestamp means it came from the §4.5 nightly
   * rollup and is at most a day old. Additive — nothing that ignores it
   * behaves differently, but a surface quoting a threshold position should
   * say which it is showing.
   */
  yearAsOf: string | null;
  /** Sales in a currency nobody publishes a rate for, so the number is known-incomplete. */
  unconvertedRecordCount: number;
  /**
   * Records metered before physical and digital split. They are in
   * `yearNetSalesMinor` but in **neither** class, so the two will
   * not add up to the total — deliberately, and reported rather than hidden.
   */
  unclassifiedRecordCount: number;
  /** What the merchant is actually charged right now, and why. */
  billingStatus: {
    charging: boolean;
    reason: string;
  };
};

/**
 * The meter for one org.
 *
 * The **current period** is always computed from records: it is the number that
 * moves during the day a merchant is looking at it, and caching it would be
 * caching the one figure they are watching change.
 *
 * The **year so far** comes from the §4.5 nightly rollup when one is
 * fresh (`lib/billing/rollup.ts`), because summing a year of rows on every
 * dashboard load is what that job exists to avoid. It is a cache and is treated
 * as one: `readYearSales` returns null when the row is missing or older than
 * `MAX_ROLLUP_AGE_MS`, and this falls through to the same exact sum it always
 * used. A cron that stops running costs a query, never a wrong number — and
 * `yearAsOf` states which path answered, so a stale figure can never be mistaken
 * for a live one.
 */
export async function usageMeterFor(
  orgId: string,
  opts: { now?: Date; handle?: DbHandle } = {},
): Promise<UsageMeter> {
  const now = opts.now ?? new Date();
  const handle = opts.handle ?? db;

  const [org] = await handle
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) throw new Error(`Organization ${orgId} not found`);

  const entitlements = entitlementsFor(org);
  const period = currentPeriod(now);

  /**
   * Cache first, and **the fallback is the whole safety argument**: a miss, a
   * stale row, or a cron that never ran all land on the exact sum this used
   * before the rollup existed.
   */
  const cached = await readYearSales(orgId, now, handle);
  const soldThisYear: NetSalesWindow = cached
    ? {
        byClass: cached.byClass,
        totalMinor: cached.byClass.physical + cached.byClass.digital + cached.unclassifiedMinor,
        unclassifiedMinor: cached.unclassifiedMinor,
        unconvertedCount: cached.unconvertedCount,
        unclassifiedCount: cached.unclassifiedCount,
      }
    : await netSalesBetween(handle, orgId, yearStart(now), now);
  /** Null when the figure was summed live just now. */
  const yearAsOf = cached ? cached.computedAt.toISOString() : null;
  const inPeriod = await netSalesBetween(handle, orgId, period.start, now);

  const [everRow] = await handle
    .select({ n: sql<number>`count(*)::int` })
    .from(usageRecords)
    .where(and(eq(usageRecords.orgId, orgId), eq(usageRecords.environment, "production")));
  const hasProductionSales = Number(everRow?.n ?? 0) > 0;

  const processorFeesNote =
    "Charged by your payment provider and separate from Markii's sales fee. Markii never marks " +
    "up processor fees.";
  const year = {
    start: yearStart(now).toISOString(),
    end: new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1)).toISOString(),
  };
  const perSale = collectsPerSale(org);
  const feeCollection: FeeCollection = perSale ? "per_sale" : "invoice";

  /**
   * **Before a first sale, everything is null and `dataSource` says why** (§17).
   * Zeroes would read as "you sold nothing", which is a measurement; this is the
   * absence of one.
   */
  if (!hasProductionSales) {
    return {
      currency: BILLING_CURRENCY,
      yearNetSalesMinor: null,
      year,
      thresholdMinor: entitlements.gmvThresholdMinor,
      overageRateBps: entitlements.overageRateBps,
      byClass: [],
      state: null,
      period: { start: period.start.toISOString(), end: period.end.toISOString() },
      periodNetSalesMinor: null,
      billableThisPeriodMinor: null,
      feeAccruedMinor: null,
      feeCollection,
      feeTakenThisPeriodMinor: null,
      projectedPeriodFeeMinor: null,
      projectionBasis: null,
      upgradeSuggestion: null,
      processorFeesNote,
      dataSource: "not_yet_measured",
      yearAsOf,
      unconvertedRecordCount: 0,
      unclassifiedRecordCount: 0,
      billingStatus: billingStatus(org, perSale, false),
    };
  }

  const input = {
    yearNetSalesMinor: soldThisYear.totalMinor,
    periodNetSalesMinor: inPeriod.byClass,
    thresholdMinor: entitlements.gmvThresholdMinor,
    overageRateBps: entitlements.overageRateBps,
  };
  const fee = computeThresholdFee(input);
  const projection = projectPeriodFee({
    ...input,
    elapsedMs: now.getTime() - period.start.getTime(),
    totalMs: period.end.getTime() - period.start.getTime(),
  });

  const byClass: ClassMeter[] = (["physical", "digital"] as const).map((cls) => ({
    productClass: cls,
    yearNetSalesMinor: soldThisYear.byClass[cls],
    overageRateBps: entitlements.overageRateBps[cls],
    periodNetSalesMinor: inPeriod.byClass[cls],
    billableThisPeriodMinor: fee.byClass[cls].billableMinor,
    feeAccruedMinor: fee.byClass[cls].feeMinor,
    projectedPeriodFeeMinor: projection?.byClass[cls].feeMinor ?? null,
  }));

  /**
   * Whether a bigger plan would cost less is a question about a whole year, which
   * the year so far cannot answer in March. So the last twelve months stand in for
   * one, summed only once a merchant is paying the fee: nobody else can save by it.
   * Nothing published sits above Enterprise, and its terms were agreed, not picked.
   */
  const state = meterState(soldThisYear.totalMinor, entitlements.gmvThresholdMinor);
  const upgradeSuggestion =
    state !== "above" || org.planId === "enterprise"
      ? null
      : suggestUpgrade({
          annualNetSalesMinor: (await netSalesBetween(handle, orgId, trailing12Start(now), now)).byClass,
          current: { ...entitlements, planId: org.planId, monthlyPriceMinor: pricingFor(org).monthlyPriceMinor },
          candidates: planCatalog(),
        });

  return {
    currency: BILLING_CURRENCY,
    yearNetSalesMinor: soldThisYear.totalMinor,
    year,
    thresholdMinor: entitlements.gmvThresholdMinor,
    overageRateBps: entitlements.overageRateBps,
    byClass,
    state,
    period: { start: period.start.toISOString(), end: period.end.toISOString() },
    periodNetSalesMinor: inPeriod.totalMinor,
    billableThisPeriodMinor: fee.billableMinor,
    feeAccruedMinor: fee.feeMinor,
    feeCollection,
    feeTakenThisPeriodMinor: inPeriod.feeTakenMinor,
    projectedPeriodFeeMinor: projection?.feeMinor ?? null,
    projectionBasis: projection ? "run_rate_to_period_end" : null,
    upgradeSuggestion,
    processorFeesNote,
    dataSource: "production",
    yearAsOf,
    unconvertedRecordCount: soldThisYear.unconvertedCount,
    unclassifiedRecordCount: soldThisYear.unclassifiedCount,
    billingStatus: billingStatus(org, perSale, inPeriod.unsettledSales > 0),
  };
}

/**
 * Whether anything is actually being charged.
 *
 * **A credential is not a capability, and this is where that distinction bites.**
 * This previously returned `charging: true` on the mere presence of
 * `STRIPE_SECRET_KEY` — so the moment a key was added to an environment, every
 * merchant's meter began saying "threshold fees are billed on your Markii
 * invoice" with **no subscription, no invoice item, and no charging code behind
 * it**. `/api/billing/subscription`, `/invoices`, and `/payment-method` all
 * still refuse with `503 CONFIGURATION_REQUIRED`, and `fee_assessments.invoiced`
 * is still hardcoded `false`. The claim was false in exactly the way `CLAUDE.md`
 * forbids, and it was invisible until a real key existed.
 *
 * So `charging` is **false until the billing path is actually built**, not until
 * a key appears.
 *
 * **It is now genuinely capable of being true**, and the rule that got it here
 * is unchanged: it reports the *capability*, never the credential.
 * `billing.invoiceAssessments` turns a closed assessment into an invoice item on
 * the merchant's next Markii invoice, so threshold fees really can be charged —
 * but only for an org with a subscription for that line to ride on. An org
 * without one is still measured and still billed nothing, and this has to keep
 * saying so.
 *
 * The distinction that survives from the original bug: **the merchant's own
 * state decides this, not the environment.** Two orgs on the same deployment
 * get different answers, which is exactly the point — `charging` was wrong
 * before because it was a property of the process rather than of the merchant.
 *
 * Saying so on every meter response is the difference between a merchant
 * understanding their bill and being surprised by one later. It is also the §4.4
 * trial framing, which requires the same honesty for a different reason.
 */
function billingStatus(
  org: { subscriptionStatus: string | null; planGivenAt: Date | null },
  perSale: boolean,
  /** Sales this month from before the fee was settled per sale: the monthly invoice still carries theirs. */
  someOnInvoice: boolean,
): UsageMeter["billingStatus"] {
  if (org.planGivenAt) {
    return {
      charging: false,
      reason:
        "Markii gives you your plan at no charge, and takes no sales fee while it does." +
        (someOnInvoice ? " Earlier sales this month are not charged for either." : ""),
    };
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    return {
      charging: false,
      reason:
        "Billing is not connected yet, so nothing is being charged. These figures show what " +
        "would be owed — they are a measurement, not an invoice.",
    };
  }
  if (perSale) {
    return {
      charging: true,
      reason:
        "Above your plan's threshold, Markii's sales fee comes out of each card payment, so the " +
        "payout you receive already has it taken off. Shoppers pay your normal price." +
        (someOnInvoice
          ? " Earlier sales this month were made before that applied, so any fee on them goes on " +
            "your Markii invoice instead."
          : " Nothing is added to your Markii invoice for sales."),
    };
  }
  if (!statusGrantsPlan(org.subscriptionStatus ?? "")) {
    return {
      charging: false,
      reason:
        "No active Markii subscription, so nothing is being charged: a threshold fee is added to " +
        "a subscription invoice, and there is no subscription to add it to. These figures show " +
        "what would be owed — they are a measurement, not an invoice.",
    };
  }
  return {
    charging: true,
    reason:
      "Threshold fees above your plan's included volume are added to your Markii subscription " +
      "invoice as a named line. The period in progress is still a projection — only a closed " +
      "period is billed.",
  };
}
