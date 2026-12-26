import type { ProductClass } from "../commerce/product-class";

/**
 * The threshold fee engine (`docs/PRICING.md` §4.3) — pure, so the arithmetic
 * that decides what a merchant is charged can be tested without a database.
 *
 * **One threshold a year for everything sold** (D120): physical and digital sales
 * count toward it together, from January 1. Above it each kind keeps its own rate.
 *
 * **The fee is marginal.** Only the slice of *this period's* sales that sits
 * above the threshold is billable — never the whole month, and never
 * retroactively. A Growth merchant crossing $50k mid-month pays on the part past
 * the line, not on everything they sold that month.
 *
 * Everything here is integer minor units. No float ever reaches a total (D31).
 */

/** When the year containing `at` began: January 1, UTC, as the billing months are. */
export function yearStart(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), 0, 1));
}

/**
 * Banker's rounding, as `docs/PRICING.md` §4.3 specifies.
 *
 * Half-up would bias every fee upward by half a minor unit on average — small
 * per invoice, systematically in Markii's favour across every merchant and
 * every month. Half-even splits ties toward the even number, so the bias
 * cancels. That it favours nobody is the entire reason to use it.
 */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  // Exactly a half: go to whichever neighbour is even.
  return floor % 2 === 0 ? floor : floor + 1;
}

type ByClass = Record<ProductClass, number>;

export type FeeInput = {
  /** Net sales of every kind from January 1 to the period's end, in billing-currency minor units. */
  yearNetSalesMinor: number;
  /** Net sales within this billing period. */
  periodNetSalesMinor: ByClass;
  /** The plan's annual threshold. */
  thresholdMinor: number;
  /** Basis points on the billable slice. 50 = 0.50%. */
  overageRateBps: ByClass;
};

export type FeeResult = {
  /** How far past the threshold the merchant sits at period end. */
  excessAtEndMinor: number;
  /** How far past it they sat at period start. */
  excessAtStartMinor: number;
  /** The slice of this period's sales above the line. */
  billableMinor: number;
  feeMinor: number;
  /** That slice and its fee, by kind of sale. They add up to the two figures above. */
  byClass: Record<ProductClass, { billableMinor: number; feeMinor: number }>;
  /** Every input, echoed, so an invoice line can show its own arithmetic. */
  workings: FeeInput & { formula: string };
};

/**
 * The fee for one closed period, or for one sale.
 *
 * `billable` is capped at the period's sales because the excess can only
 * have come from them — without the cap, a merchant whose year jumped for any
 * other reason (a correction, a late-arriving record) could be billed for more
 * than they sold.
 *
 * **When only part of the period is above the line**, that part is split between
 * the two kinds in proportion to what each sold: nothing says which of them
 * crossed it, and either order would favour one side.
 */
export function computeThresholdFee(input: FeeInput): FeeResult {
  const { physical, digital } = input.periodNetSalesMinor;
  const period = physical + digital;
  const excessAtEnd = Math.max(0, input.yearNetSalesMinor - input.thresholdMinor);
  const excessAtStart = Math.max(0, input.yearNetSalesMinor - period - input.thresholdMinor);

  /**
   * Floored at zero as well as capped. A period of net *refunds* pushes the year
   * down, making the difference negative — that is a credit question
   * (§4.4: "credit the fee on the next invoice at the rate originally
   * charged"), not a negative fee silently netted off this one.
   */
  const billable = Math.max(0, Math.min(period, excessAtEnd - excessAtStart));

  /** A kind with more refunds than sales takes none of it. BigInt: two month totals multiplied outgrow a float. */
  const sold = { physical: Math.max(0, physical), digital: Math.max(0, digital) };
  const total = BigInt(sold.physical + sold.digital);
  const physicalShare =
    billable === 0 ? 0 : Number((BigInt(billable) * BigInt(sold.physical) * 2n + total) / (total * 2n));

  const one = (cls: ProductClass, billableMinor: number) => ({
    billableMinor,
    feeMinor: roundHalfEven((billableMinor * input.overageRateBps[cls]) / 10_000),
  });
  const byClass = {
    physical: one("physical", physicalShare),
    digital: one("digital", billable - physicalShare),
  };

  return {
    excessAtEndMinor: excessAtEnd,
    excessAtStartMinor: excessAtStart,
    billableMinor: billable,
    feeMinor: byClass.physical.feeMinor + byClass.digital.feeMinor,
    byClass,
    workings: {
      ...input,
      formula:
        "period = physical + digital; " +
        "billable = min(period, max(0, year − threshold) − max(0, (year − period) − threshold)); " +
        "each kind's share of billable = billable × its sales / period; " +
        "fee = round_half_even(share × its rate_bps / 10000), added up",
    },
  };
}

export type MeterState = "below" | "approaching" | "above";

/** Within this fraction of the threshold, a merchant is told they are close. */
export const APPROACHING_RATIO = 0.8;

export function meterState(yearNetSalesMinor: number, thresholdMinor: number): MeterState {
  if (yearNetSalesMinor > thresholdMinor) return "above";
  if (yearNetSalesMinor >= thresholdMinor * APPROACHING_RATIO) return "approaching";
  return "below";
}

/**
 * Extrapolates the period's fee from how it is going so far.
 *
 * **Always a projection, never an amount owed** (§17). It assumes the rest of
 * the period looks like the part already elapsed, which is exactly the
 * assumption a merchant needs told: `projectionBasis` is returned alongside so
 * no surface can present this as a bill.
 *
 * Returns null before any elapsed time — dividing by zero days would produce
 * Infinity, and a projection from no data is a guess dressed as a number.
 */
export function projectPeriodFee(
  input: FeeInput & { elapsedMs: number; totalMs: number },
): (FeeResult & { projectedPeriodNetSalesMinor: number }) | null {
  if (input.elapsedMs <= 0 || input.totalMs <= 0) return null;

  const fraction = Math.min(1, input.elapsedMs / input.totalMs);
  const soFar = input.periodNetSalesMinor;
  const projected = {
    physical: Math.round(soFar.physical / fraction),
    digital: Math.round(soFar.digital / fraction),
  };
  const projectedPeriodNetSalesMinor = projected.physical + projected.digital;

  return {
    ...computeThresholdFee({
      // The year grows by whatever the rest of the period is projected to add.
      yearNetSalesMinor:
        input.yearNetSalesMinor + projectedPeriodNetSalesMinor - (soFar.physical + soFar.digital),
      periodNetSalesMinor: projected,
      thresholdMinor: input.thresholdMinor,
      overageRateBps: input.overageRateBps,
    }),
    projectedPeriodNetSalesMinor,
  };
}

export type UpgradeSuggestion = {
  planId: string;
  monthlyDeltaMinor: number;
  projectedAnnualSavingMinor: number;
};

type PlanTerms = {
  planId: string;
  monthlyPriceMinor: number;
  gmvThresholdMinor: number;
  overageRateBps: ByClass;
};

/**
 * Whether a higher plan would cost this merchant less.
 *
 * **Surfaced even when it lowers Markii's revenue** (§17). A merchant paying
 * more in threshold fees than an upgrade would cost is a merchant who will
 * eventually work that out for themselves, and discover Markii let them
 * overpay in the meantime. The design intent in `docs/PRICING.md` §3 is that a
 * growing merchant's cheapest move is always to upgrade — this is what makes
 * that true in practice rather than only on paper.
 */
export function suggestUpgrade(input: {
  /** What a year of this merchant's sales looks like. */
  annualNetSalesMinor: ByClass;
  current: PlanTerms;
  /** Candidates, cheapest first, with monthly price and threshold terms. */
  candidates: PlanTerms[];
}): UpgradeSuggestion | null {
  const { current, annualNetSalesMinor } = input;
  const annualFee = (plan: PlanTerms) =>
    computeThresholdFee({
      yearNetSalesMinor: annualNetSalesMinor.physical + annualNetSalesMinor.digital,
      periodNetSalesMinor: annualNetSalesMinor,
      thresholdMinor: plan.gmvThresholdMinor,
      overageRateBps: plan.overageRateBps,
    }).feeMinor;
  let best: UpgradeSuggestion | null = null;

  for (const candidate of input.candidates) {
    if (candidate.planId === current.planId) continue;
    const monthlyDeltaMinor = candidate.monthlyPriceMinor - current.monthlyPriceMinor;
    if (monthlyDeltaMinor <= 0) continue;

    const saving = annualFee(current) - annualFee(candidate) - monthlyDeltaMinor * 12;
    if (saving > 0 && (!best || saving > best.projectedAnnualSavingMinor)) {
      best = { planId: candidate.planId, monthlyDeltaMinor, projectedAnnualSavingMinor: saving };
    }
  }

  return best;
}
