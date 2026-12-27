import { describe, expect, it } from "vitest";
import { assertChargeable } from "./chargeable";

describe("assertChargeable", () => {
  it("lets through what a payment can be made of", () => {
    expect(() => assertChargeable("USD", 1999, 0, null, undefined, 2_147_483_647)).not.toThrow();
    expect(() => assertChargeable("KWD", 5120)).not.toThrow();
  });

  it("says why it refuses, in that currency's terms", () => {
    expect(() => assertChargeable("ISK", 150_050)).toThrow(/ISK prices have to be whole.*150000/);
    expect(() => assertChargeable("kwd", 5125)).toThrow(/KWD prices can have two decimals.*5120/);
    expect(() => assertChargeable("IDR", 2_147_483_648)).toThrow(/largest price in IDR is .*21,474,836\.47/);
  });
});
