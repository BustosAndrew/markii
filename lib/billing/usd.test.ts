import { describe, expect, it } from "vitest";
import { parseRates } from "./exchange-rates";
import { toUsdMinor } from "./usd";

/** Every threshold is in dollars (D134), so a wrong conversion charges a merchant at the wrong time. */
describe("toUsdMinor", () => {
  it("leaves dollars exactly as they are", () => {
    expect(toUsdMinor(12_345, "USD", "1")).toBe(12_345);
    expect(toUsdMinor(12_345, "USD", "1.00000000")).toBe(12_345);
  });

  it("goes by how many decimals each currency has", () => {
    expect(toUsdMinor(10_000, "GBP", "0.80000000")).toBe(12_500); // £100.00 is $125.00
    expect(toUsdMinor(16_000, "JPY", "160")).toBe(10_000); // ¥16,000 is $100.00
    expect(toUsdMinor(30_000, "KWD", "0.30000000")).toBe(10_000); // 30.000 dinars is $100.00
  });

  it("takes back on a refund what the sale put on", () => {
    for (const amount of [1, 7, 333, 99_999, 1_234_567]) {
      expect(toUsdMinor(-amount, "EUR", "0.93501636")).toBe(-toUsdMinor(amount, "EUR", "0.93501636"));
    }
  });

  it("rounds a half to the even cent", () => {
    expect(toUsdMinor(1, "EUR", "2")).toBe(0);
    expect(toUsdMinor(3, "EUR", "2")).toBe(2);
    expect(toUsdMinor(5, "EUR", "2")).toBe(2);
  });

  it("keeps large amounts exact", () => {
    expect(toUsdMinor(2_000_000_001, "EUR", "1")).toBe(2_000_000_001);
  });

  it("refuses a rate that is not one", () => {
    for (const bad of ["0", "0.00000000", "-1", "", "abc", "1.123456789"]) expect(() => toUsdMinor(1, "EUR", bad)).toThrow();
  });
});

describe("parseRates", () => {
  const others = "JPY CZK DKK GBP HUF PLN RON SEK CHF ISK NOK TRY AUD BRL CAD CNY HKD IDR ILS INR".split(" ");
  const file = (quotes: string[], time = "time='2026-12-24'") =>
    `<Cube><Cube ${time}>${quotes.join("")}</Cube></Cube>`;
  const quote = (currency: string, rate: string) => `<Cube currency='${currency}' rate='${rate}'/>`;
  const full = [quote("USD", "1.25"), ...others.map((c) => quote(c, c === "JPY" ? "200" : "2.5"))];

  it("turns rates per euro into rates per dollar, the euro included", () => {
    const { publishedOn, perUsd } = parseRates(file(full));
    expect(publishedOn).toBe("2026-12-24");
    expect(perUsd).toMatchObject({ EUR: "0.80000000", JPY: "160.00000000", GBP: "2.00000000" });
    expect(perUsd.USD).toBeUndefined();
  });

  it("refuses a file it cannot trust, so the last rates stay", () => {
    expect(() => parseRates("<html>Service unavailable</html>")).toThrow();
    expect(() => parseRates(file(full.slice(1)))).toThrow(); // no dollar
    expect(() => parseRates(file(full.slice(0, 5)))).toThrow(); // cut short
    expect(() => parseRates(file(full, ""))).toThrow(); // no date
  });
});
