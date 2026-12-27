import { describe, expect, it } from "vitest";
import { MAX_AMOUNT_MINOR, isChargeable } from "@markii/renderer/money";
import { ACCOUNT_CURRENCIES } from "./currencies";
import { smallPriceNote, smallestCharge, tooSmallForCard } from "./minimum-charge";

describe("Stripe's smallest payment (D143)", () => {
  it("is in the currency's own minor unit", () => {
    expect(smallestCharge("usd")).toBe(50);
    expect(smallestCharge("JPY")).toBe(50);
    expect(smallestCharge("HUF")).toBe(17500);
    expect(smallestCharge("KWD")).toBeNull();
  });

  it("is an amount that can be charged, in every account currency", () => {
    for (const code of ACCOUNT_CURRENCIES.map((c) => (typeof c === "string" ? c : (c as { code: string }).code))) {
      const smallest = smallestCharge(code);
      if (smallest === null) continue;
      expect(isChargeable(smallest, code), code).toBe(true);
      expect(smallest, code).toBeLessThan(MAX_AMOUNT_MINOR);
    }
  });

  it("warns below it, and never about a price of nothing or an unknown currency", () => {
    expect(tooSmallForCard(49, "USD")).toBe(true);
    expect(tooSmallForCard(50, "USD")).toBe(false);
    expect(tooSmallForCard(0, "USD")).toBe(false);
    expect(tooSmallForCard(1, "KWD")).toBe(false);
    expect(smallPriceNote(49, "USD")).toContain("$0.50");
    expect(smallPriceNote(49, "JPY")).toContain("¥50");
    expect(smallPriceNote(50, "USD")).toBeNull();
    expect(smallPriceNote(null, "USD")).toBeNull();
  });
});
