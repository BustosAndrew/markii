import { describe, expect, it } from "vitest";
import {
  APPROACHING_RATIO,
  computeThresholdFee,
  meterState,
  projectPeriodFee,
  roundHalfEven,
  suggestUpgrade,
  yearStart,
} from "./fees";
import { planCatalog } from "../plans";

/**
 * The threshold fee engine (`docs/PRICING.md` §4.3) — pure, no database.
 *
 * This decides what a merchant is charged, so the tests assert exact minor-unit
 * amounts rather than ranges, and the worked example from the pricing doc is
 * reproduced verbatim. If that example ever fails, either the code or the
 * published pricing is wrong, and both matter.
 */

describe("roundHalfEven", () => {
  it("rounds away from a tie toward the even neighbour", () => {
    expect(roundHalfEven(0.5)).toBe(0);
    expect(roundHalfEven(1.5)).toBe(2);
    expect(roundHalfEven(2.5)).toBe(2);
    expect(roundHalfEven(3.5)).toBe(4);
  });

  it("rounds normally away from ties", () => {
    expect(roundHalfEven(1.4)).toBe(1);
    expect(roundHalfEven(1.6)).toBe(2);
    expect(roundHalfEven(0)).toBe(0);
    expect(roundHalfEven(7)).toBe(7);
  });

  it("does not bias upward across many ties", () => {
    // Half-up would add half a minor unit per tie on average — small per
    // invoice, systematically in Markii's favour across every merchant.
    const ties = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
    const rounded = ties.reduce((s, t) => s + roundHalfEven(t), 0);
    const exact = ties.reduce((s, t) => s + t, 0);
    expect(rounded).toBe(exact);
  });
});

describe("computeThresholdFee", () => {
  it("reproduces the worked example from docs/PRICING.md §4.3", () => {
    // Growth, physical goods: $10k a year, 1% (D120, D179). Merchant enters the
    // month at $4k for the year and sells $16k: billable $10k, fee $100. The first $6k
    // that month is free.
    const result = computeThresholdFee({
      yearNetSalesMinor: 20_000_00,
      periodNetSalesMinor: { physical: 16_000_00, digital: 0 },
      thresholdMinor: 10_000_00,
      overageRateBps: { physical: 100, digital: 200 },
    });
    expect(result.excessAtEndMinor).toBe(10_000_00);
    expect(result.excessAtStartMinor).toBe(0);
    expect(result.billableMinor).toBe(10_000_00);
    expect(result.feeMinor).toBe(100_00);
  });

  /**
   * The example once quoted D1's $750k / 0.4% for two months after D39
   * replaced them, and the test above kept passing because it hard-codes its
   * own numbers. Pinning them to the live plan is what makes "verbatim" true.
   */
  it("uses the Growth plan's real physical threshold and rate in that example", () => {
    const growth = planCatalog().find((p) => p.planId === "growth")!;
    expect(growth.gmvThresholdMinor).toBe(10_000_00);
    expect(growth.overageRateBps.physical).toBe(100);
  });

  it("charges nothing below the threshold", () => {
    const result = computeThresholdFee({
      yearNetSalesMinor: 100_000_00,
      periodNetSalesMinor: { physical: 20_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.billableMinor).toBe(0);
    expect(result.feeMinor).toBe(0);
  });

  it("charges only the marginal slice in the month of crossing", () => {
    // Starter, $150k threshold. Enters at $140k, sells $30k → $20k billable,
    // not the whole $30k. This is the product.
    const result = computeThresholdFee({
      yearNetSalesMinor: 170_000_00,
      periodNetSalesMinor: { physical: 30_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.billableMinor).toBe(20_000_00);
    expect(result.feeMinor).toBe(100_00);
  });

  it("charges the whole period once fully above the line", () => {
    const result = computeThresholdFee({
      yearNetSalesMinor: 300_000_00,
      periodNetSalesMinor: { physical: 30_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.billableMinor).toBe(30_000_00);
    expect(result.feeMinor).toBe(150_00);
  });

  it("never bills more than the period actually sold", () => {
    // A year that jumped for some other reason — a correction, a late record —
    // must not produce a bill larger than the month's sales.
    const result = computeThresholdFee({
      yearNetSalesMinor: 500_000_00,
      periodNetSalesMinor: { physical: 1_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.billableMinor).toBe(1_000_00);
  });

  it("never produces a negative fee from a refund-heavy period", () => {
    // §4.4 handles this as a credit on the next invoice, not a negative
    // assessment silently netted off this one.
    const result = computeThresholdFee({
      yearNetSalesMinor: 140_000_00,
      periodNetSalesMinor: { physical: -20_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.billableMinor).toBe(0);
    expect(result.feeMinor).toBe(0);
  });

  it("charges nothing exactly at the threshold", () => {
    // Crossing means going past, not reaching. A merchant landing exactly on
    // their milestone should not get a bill for it.
    const result = computeThresholdFee({
      yearNetSalesMinor: 150_000_00,
      periodNetSalesMinor: { physical: 10_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.billableMinor).toBe(0);
  });

  it("carries its own workings, so an invoice line can show the arithmetic", () => {
    const result = computeThresholdFee({
      yearNetSalesMinor: 200_000_00,
      periodNetSalesMinor: { physical: 10_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
    });
    expect(result.workings.formula).toContain("round_half_even");
    expect(result.workings.thresholdMinor).toBe(150_000_00);
  });

  it("returns whole minor units for every rate and amount", () => {
    // A fractional fee would mean a float reached a total (D31).
    for (const bps of [30, 40, 50]) {
      for (const sales of [1, 7, 333, 99_999, 1_234_567]) {
        const r = computeThresholdFee({
          yearNetSalesMinor: 10_000_000_00,
          periodNetSalesMinor: { physical: sales, digital: 0 },
          thresholdMinor: 0,
          overageRateBps: { physical: bps, digital: 300 },
        });
        expect(Number.isInteger(r.feeMinor)).toBe(true);
      }
    }
  });
});

/** One threshold for everything sold in the calendar year (D120). */
describe("physical and digital together", () => {
  const growth = { thresholdMinor: 50_000_00, overageRateBps: { physical: 50, digital: 150 } };

  it("charges a merchant neither kind would have put over the line alone", () => {
    const r = computeThresholdFee({
      ...growth,
      yearNetSalesMinor: 80_000_00,
      periodNetSalesMinor: { physical: 40_000_00, digital: 40_000_00 },
    });
    expect(r.billableMinor).toBe(30_000_00);
    expect(r.byClass.physical).toEqual({ billableMinor: 15_000_00, feeMinor: 75_00 });
    expect(r.byClass.digital).toEqual({ billableMinor: 15_000_00, feeMinor: 225_00 });
    expect(r.feeMinor).toBe(300_00);
  });

  it("splits the part above the line by how much of each was sold, losing nothing", () => {
    for (const [physical, digital] of [[1, 2], [333, 667], [99_999, 1], [106_800, 50_000], [0, 777]]) {
      const r = computeThresholdFee({
        thresholdMinor: 0,
        overageRateBps: growth.overageRateBps,
        yearNetSalesMinor: physical + digital - 1 || 1,
        periodNetSalesMinor: { physical, digital },
      });
      expect(r.byClass.physical.billableMinor + r.byClass.digital.billableMinor).toBe(r.billableMinor);
      expect(r.byClass.physical.billableMinor).toBeLessThanOrEqual(physical);
      expect(r.byClass.digital.billableMinor).toBeLessThanOrEqual(digital);
    }
  });

  it("stays exact on amounts whose product a float cannot hold", () => {
    const r = computeThresholdFee({
      thresholdMinor: 0,
      overageRateBps: { physical: 0, digital: 0 },
      yearNetSalesMinor: 2_000_000_003,
      periodNetSalesMinor: { physical: 1_000_000_001, digital: 1_000_000_002 },
    });
    expect(r.byClass.physical.billableMinor).toBe(1_000_000_001);
    expect(r.byClass.digital.billableMinor).toBe(1_000_000_002);
  });

  it("puts none of it on a kind that was refunded more than it sold", () => {
    const r = computeThresholdFee({
      ...growth,
      yearNetSalesMinor: 100_000_00,
      periodNetSalesMinor: { physical: -1_000_00, digital: 5_000_00 },
    });
    expect(r.billableMinor).toBe(4_000_00);
    expect(r.byClass.physical).toEqual({ billableMinor: 0, feeMinor: 0 });
    expect(r.byClass.digital.feeMinor).toBe(60_00);
  });
});

describe("yearStart", () => {
  it("is January 1, UTC, of the same year", () => {
    expect(yearStart(new Date("2026-12-31T23:59:59.999Z")).toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(yearStart(new Date("2027-01-01T00:00:00.000Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("meterState", () => {
  it("reports below, approaching, and above", () => {
    expect(meterState(10_000_00, 150_000_00)).toBe("below");
    expect(meterState(150_000_00 * APPROACHING_RATIO, 150_000_00)).toBe("approaching");
    expect(meterState(150_000_01, 150_000_00)).toBe("above");
  });

  it("treats exactly the threshold as not yet above", () => {
    // Consistent with the fee engine charging nothing at the line.
    expect(meterState(150_000_00, 150_000_00)).toBe("approaching");
  });
});

describe("projectPeriodFee", () => {
  it("extrapolates from the elapsed fraction of the period", () => {
    // Half the month gone, $30k sold → $60k projected.
    const p = projectPeriodFee({
      yearNetSalesMinor: 200_000_00,
      periodNetSalesMinor: { physical: 30_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
      elapsedMs: 15 * 86_400_000,
      totalMs: 30 * 86_400_000,
    });
    expect(p?.projectedPeriodNetSalesMinor).toBe(60_000_00);
  });

  it("returns null before any time has elapsed", () => {
    // A projection from no data is a guess dressed as a number, and dividing by
    // zero elapsed days would produce Infinity.
    expect(
      projectPeriodFee({
        yearNetSalesMinor: 0,
        periodNetSalesMinor: { physical: 0, digital: 0 },
        thresholdMinor: 150_000_00,
        overageRateBps: { physical: 50, digital: 300 },
        elapsedMs: 0,
        totalMs: 30 * 86_400_000,
      }),
    ).toBeNull();
  });

  it("does not extrapolate past the end of the period", () => {
    const p = projectPeriodFee({
      yearNetSalesMinor: 200_000_00,
      periodNetSalesMinor: { physical: 40_000_00, digital: 0 },
      thresholdMinor: 150_000_00,
      overageRateBps: { physical: 50, digital: 300 },
      elapsedMs: 40 * 86_400_000,
      totalMs: 30 * 86_400_000,
    });
    expect(p?.projectedPeriodNetSalesMinor).toBe(40_000_00);
  });
});

describe("suggestUpgrade", () => {
  /** The real catalog (D179). The two kinds share a threshold and differ in rate. */
  const candidates = planCatalog();
  const on = (planId: string) => candidates.find((c) => c.planId === planId)!;
  const suggest = (planId: string, physical: number, digital = 0) =>
    suggestUpgrade({ current: on(planId), annualNetSalesMinor: { physical, digital }, candidates });

  it("suggests an upgrade that would genuinely cost the merchant less", () => {
    // Starter at $200k physical: 1.5% of $199.5k = $2,992.50/yr. Growth cuts that to
    // 1% of $190k = $1,900 for $360/yr more subscription — a $732.50 saving,
    // against Scale's $397.50, so the middle plan is genuinely the right answer.
    expect(suggest("starter", 200_000_00)).toMatchObject({ planId: "growth", projectedAnnualSavingMinor: 732_50 });
  });

  it("suggests nothing when upgrading would cost more", () => {
    // $20k physical on Starter is $292.50/yr in fees. Growth cuts them to $100 but costs
    // $360/yr more, so the honest answer is to stay put — even though the
    // upgrade does reduce the fee, which is the trap this guards.
    expect(suggest("starter", 20_000_00)).toBeNull();
  });

  it("counts both kinds, each at its own rate", () => {
    // The same $20k as downloads is $585/yr on Starter, which Growth does beat.
    expect(suggest("starter", 0, 20_000_00)).toMatchObject({ planId: "growth", projectedAnnualSavingMinor: 25_00 });
  });

  it("picks the plan with the largest saving, not merely the next one up", () => {
    // At $2M, Scale saves $13,897.50 against Growth's $9,732.50. Suggesting the
    // smaller step would keep more Markii revenue and cost the merchant money.
    expect(suggest("starter", 2_000_000_00)?.planId).toBe("scale");
  });

  it("never suggests a downgrade or the current plan", () => {
    expect(suggest("scale", 100_000_00)).toBeNull();
  });
});
