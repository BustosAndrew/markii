import { describe, expect, it } from "vitest";
import type { EnterpriseTerms } from "../db";
import { feeDueBack } from "../payments/sales-fee-return";
import { GIVEN_ENTERPRISE, entitlementsFor, planCatalog, pricingFor } from "../plans";
import { computeThresholdFee } from "./fees";
import { collectsPerSale, describeSaleFee, feeForSale, feePercent, totalFee, withoutFee } from "./sale-fee";

/**
 * The fee taken out of a live payment (D59). Being wrong here takes the wrong
 * amount of a merchant's money at the moment of sale, so each way it could go
 * wrong has a case: the crossing sale, the two kinds, and rounding.
 */

/** Starter: a 1,000.00 threshold, 1.5% physical, 3% digital. */
const starter = { gmvThresholdMinor: 100_000, overageRateBps: { physical: 150, digital: 300 } };
const sale = (yearBeforeMinor: number, physical: number, digital = 0, currency = "USD", perUsd: string | null = "1") =>
  feeForSale({
    yearBeforeMinor,
    saleMinor: { physical, digital },
    currency,
    perUsd,
    entitlements: starter,
  });

describe("feeForSale", () => {
  it("takes nothing up to and including the threshold", () => {
    expect(totalFee(sale(0, 50_000))).toBe(0);
    expect(totalFee(sale(50_000, 50_000))).toBe(0);
  });

  it("charges the crossing sale only on the part above the threshold", () => {
    const fee = sale(90_000, 30_000);
    expect(fee.physical.billableMinor).toBe(20_000);
    expect(fee.physical.feeMinor).toBe(300);
  });

  it("charges the whole sale once above it", () => {
    expect(sale(500_000, 10_000).physical.feeMinor).toBe(150);
  });

  it("counts both kinds toward one threshold, each at its own rate above it", () => {
    const above = sale(200_000, 10_000, 10_000);
    expect(above.physical.feeMinor).toBe(150);
    expect(above.digital.feeMinor).toBe(300);
    /** 80,000 before it and 40,000 now: 20,000 over, split as the sale was, 3 to 1. */
    const crossing = sale(80_000, 30_000, 10_000);
    expect(crossing.physical).toMatchObject({ billableMinor: 15_000, feeMinor: 225 });
    expect(crossing.digital).toMatchObject({ billableMinor: 5_000, feeMinor: 150 });
  });

  it("adds up to what the monthly fee would have been", () => {
    const sales = [40_000, 70_000, 12_345, 99_999, 1_000];
    let year = 0;
    let taken = 0;
    for (const s of sales) {
      taken += totalFee(sale(year, s));
      year += s;
    }
    const monthly = computeThresholdFee({
      yearNetSalesMinor: year,
      periodNetSalesMinor: { physical: year, digital: 0 },
      thresholdMinor: starter.gmvThresholdMinor,
      overageRateBps: starter.overageRateBps,
    });
    /** Each sale rounds once, so the two may differ by half a cent per sale and no more. */
    expect(Math.abs(taken - monthly.feeMinor)).toBeLessThanOrEqual(sales.length / 2);
  });

  it("gives the room back after refunds", () => {
    expect(totalFee(sale(120_000 - 50_000, 30_000))).toBe(0);
  });
});

describe("a sale in another currency (D134)", () => {
  /** ¥32,000 at 160 to the dollar is $200.00. */
  const yen = (yearBefore: number, minor: number) => sale(yearBefore, minor, 0, "JPY", "160").physical;

  it("counts toward the threshold as dollars, and pays in its own currency", () => {
    expect(yen(0, 32_000).feeMinor).toBe(0);
    /** $900.00 before it: $100.00 of the $200.00 is above, so ¥16,000 of the ¥32,000. */
    expect(yen(90_000, 32_000)).toMatchObject({ billableMinor: 16_000, feeMinor: 240, thresholdMinor: 100_000 });
  });

  it("pays the plain rate on all of it once above the line, whatever the exchange rate", () => {
    for (const rate of ["0.93501636", "161.95418420", "18428.85460496"]) {
      expect(sale(500_000, 123_457, 0, "EUR", rate).physical).toMatchObject({ billableMinor: 123_457, feeMinor: 1_852 });
    }
  });

  it("owes nothing where nobody publishes a rate", () => {
    expect(totalFee(sale(500_000, 10_000, 10_000, "AED", null))).toBe(0);
  });
});

describe("feePercent", () => {
  it("never takes more than the fee, tax included in the total", () => {
    for (const [fee, total] of [
      [25, 2_000],
      [300, 10_725],
      [1, 99_999],
      [60, 2_199],
    ]) {
      const taken = Math.round((feePercent(fee, total) / 100) * total);
      expect(taken).toBeLessThanOrEqual(fee);
    }
  });

  it("is zero when nothing is due", () => {
    expect(feePercent(0, 2_000)).toBe(0);
    expect(feePercent(10, 0)).toBe(0);
  });
});

describe("feeDueBack", () => {
  it("returns the fee in proportion, and all of it on a full refund", () => {
    /** Stripe returned 41 of 123 for this refund. Ours must never ask for more than its figure. */
    expect(feeDueBack(123, 10_000, 3_333)).toBe(40);
    expect(feeDueBack(123, 10_000, 10_000)).toBe(123);
    expect(feeDueBack(123, 10_000, 12_000)).toBe(123);
  });
});

describe("collectsPerSale", () => {
  it("bills monthly only on Enterprise, and only when chosen", () => {
    expect(collectsPerSale({ planGivenAt: null, planId: "enterprise", feeCollection: "invoice" })).toBe(false);
    expect(collectsPerSale({ planGivenAt: null, planId: "enterprise", feeCollection: "per_sale" })).toBe(true);
    /** Left Enterprise with the old choice still stored. */
    expect(collectsPerSale({ planGivenAt: null, planId: "scale", feeCollection: "invoice" })).toBe(true);
    /** Given by Markii: settled at nothing as each sale happens, so no later invoice carries it (D178). */
    expect(collectsPerSale({ planGivenAt: new Date(), planId: "enterprise", feeCollection: "invoice" })).toBe(true);
  });
});

describe("describeSaleFee", () => {
  const plain = (minor: number) => (minor / 100).toFixed(2);
  const dollars = (minor: number) => `$${plain(minor)}`;

  it("explains the fee, and says nothing when there was none", () => {
    const fee = sale(90_000, 30_000);
    expect(describeSaleFee(fee, plain, dollars)).toContain("3.00: 1.50% of 200.00 of physical goods. That is the part of it above your $1000.00 yearly threshold.");
    expect(describeSaleFee(withoutFee(fee), plain, dollars)).toBeNull();
  });
});

describe("Enterprise terms", () => {
  const terms: EnterpriseTerms = {
    monthlyPriceMinor: 49_900,
    gmvThresholdMinor: 50_000_000,
    overageRateBps: { physical: 10, digital: 20 },
    storeLimit: 40,
    media: { storageGb: 1000, monthlyEgressGb: 5000 },
  };
  const org = { planGivenAt: null, addOnAgentOps: false, addOnChargebackAssist: false, extraStorefronts: 0 };

  it("grants exactly what was agreed", () => {
    const e = entitlementsFor({ ...org, planId: "enterprise", enterpriseTerms: terms });
    expect(e).toMatchObject({
      storeLimit: 40,
      gmvThresholdMinor: 50_000_000,
      overageRateBps: terms.overageRateBps,
    });
    expect(pricingFor({ planGivenAt: null, planId: "enterprise", enterpriseTerms: terms }).monthlyPriceMinor).toBe(49_900);
  });

  it("changes nothing for a merchant who has only been offered them", () => {
    expect(entitlementsFor({ ...org, planId: "growth", enterpriseTerms: terms }).storeLimit).toBe(3);
  });

  it("keeps abandoned carts for as long as agreed, and as long as Scale until that is agreed", () => {
    const max = (t: EnterpriseTerms | null) =>
      entitlementsFor({ ...org, planId: "enterprise", enterpriseTerms: t }).abandonedCartMaxDays;
    expect(max({ ...terms, abandonedCartMaxDays: 730 })).toBe(730);
    expect(max(terms)).toBe(planCatalog().at(-1)!.abandonedCartMaxDays);
  });

  it("costs nothing when Markii gives it, and works before any terms are set (D178)", () => {
    const given = { ...org, planGivenAt: new Date(), planId: "enterprise" as const };
    expect(entitlementsFor({ ...given, enterpriseTerms: null })).toMatchObject({
      storeLimit: GIVEN_ENTERPRISE.storeLimit,
      overageRateBps: { physical: 0, digital: 0 },
      addOns: { chargebackAssist: true },
    });
    expect(entitlementsFor({ ...given, enterpriseTerms: terms })).toMatchObject({
      storeLimit: 40,
      overageRateBps: { physical: 0, digital: 0 },
    });
    expect(pricingFor({ ...given, enterpriseTerms: terms })).toEqual({ monthlyPriceMinor: 0, annualPerMonthMinor: 0 });
    /** Every published plan too: the same limits as the paid one, and no fee. */
    const growth = entitlementsFor({ ...given, planId: "growth", enterpriseTerms: null });
    expect(growth).toMatchObject({ storeLimit: 3, overageRateBps: { physical: 0, digital: 0 } });
  });

  it("is never published with a price", () => {
    expect(planCatalog().map((p) => p.planId)).toEqual(["starter", "growth", "scale"]);
  });
});
