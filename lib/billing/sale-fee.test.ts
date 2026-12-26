import { describe, expect, it } from "vitest";
import type { EnterpriseTerms } from "../db";
import { feeDueBack } from "../payments/sales-fee-return";
import { entitlementsFor, planCatalog, pricingFor } from "../plans";
import { computeThresholdFee } from "./fees";
import { collectsPerSale, describeSaleFee, feeForSale, feePercent, totalFee, withoutFee } from "./sale-fee";

/**
 * The fee taken out of a live payment (D59). Being wrong here takes the wrong
 * amount of a merchant's money at the moment of sale, so each way it could go
 * wrong has a case: the crossing sale, the two classes, and rounding.
 */

/** Starter: a 1,000.00 threshold, 1.5% physical, 3% digital. */
const starter = { gmvThresholdMinor: 100_000, overageRateBps: { physical: 150, digital: 300 } };
const sale = (t12: number, physical: number, digital = 0, t12Digital = 0) =>
  feeForSale({
    t12BeforeMinor: { physical: t12, digital: t12Digital },
    saleMinor: { physical, digital },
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

  it("measures physical and digital against their own thresholds and rates", () => {
    const fee = sale(200_000, 10_000, 10_000, 0);
    expect(fee.physical.feeMinor).toBe(150);
    expect(fee.digital.feeMinor).toBe(0);
    expect(sale(0, 10_000, 10_000, 200_000).digital.feeMinor).toBe(300);
  });

  it("adds up to what the monthly fee would have been", () => {
    const sales = [40_000, 70_000, 12_345, 99_999, 1_000];
    let t12 = 0;
    let taken = 0;
    for (const s of sales) {
      taken += totalFee(sale(t12, s));
      t12 += s;
    }
    const monthly = computeThresholdFee({
      t12NetSalesMinor: t12,
      periodNetSalesMinor: t12,
      thresholdMinor: starter.gmvThresholdMinor,
      overageRateBps: 150,
    });
    /** Each sale rounds once, so the two may differ by half a cent per sale and no more. */
    expect(Math.abs(taken - monthly.feeMinor)).toBeLessThanOrEqual(sales.length / 2);
  });

  it("gives the room back after refunds", () => {
    expect(totalFee(sale(120_000 - 50_000, 30_000))).toBe(0);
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
    expect(collectsPerSale({ planId: "enterprise", feeCollection: "invoice" })).toBe(false);
    expect(collectsPerSale({ planId: "enterprise", feeCollection: "per_sale" })).toBe(true);
    /** Left Enterprise with the old choice still stored. */
    expect(collectsPerSale({ planId: "scale", feeCollection: "invoice" })).toBe(true);
  });
});

describe("describeSaleFee", () => {
  const plain = (minor: number) => (minor / 100).toFixed(2);

  it("explains the fee, and says nothing when there was none", () => {
    const fee = sale(90_000, 30_000);
    expect(describeSaleFee(fee, plain)).toContain("3.00: 1.50% of the 200.00 above your 1000.00 threshold");
    expect(describeSaleFee(withoutFee(fee), plain)).toBeNull();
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
  const org = { addOnAgentOps: false, addOnChargebackAssist: false, extraStorefronts: 0 };

  it("grants exactly what was agreed", () => {
    const e = entitlementsFor({ ...org, planId: "enterprise", enterpriseTerms: terms });
    expect(e).toMatchObject({
      storeLimit: 40,
      gmvThresholdMinor: 50_000_000,
      overageRateBps: terms.overageRateBps,
    });
    expect(pricingFor({ planId: "enterprise", enterpriseTerms: terms }).monthlyPriceMinor).toBe(49_900);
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

  it("is never published with a price", () => {
    expect(planCatalog().map((p) => p.planId)).toEqual(["starter", "growth", "scale"]);
  });
});
