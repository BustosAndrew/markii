import { describe, expect, it } from "vitest";
import {
  chargeStep,
  currencyExponent,
  decimalMinor,
  formatCents,
  hasNoFractions,
  isChargeable,
  parseDecimalToMinor,
  parsePercent,
  percentText,
  roundToCharge,
} from "./money";

/**
 * The amount stored is the amount sent to Stripe, so these are Stripe's decimals and
 * nobody else's (D136). `Intl` gives the forint, rupiah, króna, shilling and peso
 * none: a 5,000 Ft product was charged as 50 Ft.
 */
describe("a currency's decimals", () => {
  it("are the ones Stripe reads an amount by", () => {
    for (const c of ["USD", "EUR", "HUF", "IDR", "ISK", "UGX", "COP", "TWD", "USDC"]) expect(currencyExponent(c), c).toBe(2);
    for (const c of ["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF"]) {
      expect(currencyExponent(c), c).toBe(0);
    }
    for (const c of ["BHD", "JOD", "KWD", "OMR", "TND"]) expect(currencyExponent(c), c).toBe(3);
    expect(currencyExponent("huf")).toBe(2);
  });

  it("charges a typed price for what it says", () => {
    expect(parseDecimalToMinor("5000", "HUF")).toBe(500_000);
    expect(parseDecimalToMinor("5000.50", "HUF")).toBe(500_050);
    expect(parseDecimalToMinor("5000", "ISK")).toBe(500_000);
    expect(parseDecimalToMinor("5000.00", "ISK")).toBe(500_000);
  });

  /** Stripe refuses a charge or refund of a fraction of these. */
  it("allows no fraction of a króna or a shilling", () => {
    for (const c of ["ISK", "UGX"]) {
      expect(parseDecimalToMinor("5000.50", c), c).toBeNull();
      expect(chargeStep(c)).toBe(100);
      expect(isChargeable(500_050, c)).toBe(false);
      expect(roundToCharge(500_050, c)).toBe(500_100);
      expect(roundToCharge(500_049, c)).toBe(500_000);
    }
    for (const c of ["USD", "HUF", "JPY"]) {
      expect(isChargeable(1, c), c).toBe(true);
      expect(roundToCharge(333, c), c).toBe(333);
    }
    expect(["JPY", "ISK", "HUF", "USD"].map(hasNoFractions)).toEqual([true, true, false, false]);
  });

  /** Stripe: "Currency KWD has three decimals, but the last decimal place must be zero." */
  it("allows a dinar two decimals of its three", () => {
    for (const c of ["BHD", "JOD", "KWD", "OMR", "TND"]) {
      expect(parseDecimalToMinor("5.12", c), c).toBe(5120);
      expect(parseDecimalToMinor("5.120", c), c).toBe(5120);
      expect(parseDecimalToMinor("5.125", c), c).toBeNull();
      expect(roundToCharge(5125, c)).toBe(5130);
      expect(hasNoFractions(c)).toBe(false);
    }
  });

  /** Every currency code there is: ISO 4217's own decimals, but for the one Stripe counts differently (MGA). */
  it("knows every currency", () => {
    const iso: Record<number, string[]> = {
      0: "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split(" "),
      3: "BHD IQD JOD KWD LYD OMR TND".split(" "),
      4: "CLF UYW".split(" "),
    };
    const stripes: Record<string, number> = { ISK: 2, UGX: 2, MGA: 0 };
    for (const c of Intl.supportedValuesOf("currency")) {
      const expected = stripes[c] ?? Number(Object.keys(iso).find((n) => iso[Number(n)].includes(c)) ?? 2);
      expect(currencyExponent(c), c).toBe(expected);
      // What is stored, printed and typed back is one amount.
      const minor = roundToCharge(1_234_567, c);
      expect(parseDecimalToMinor(decimalMinor(minor, c), c), c).toBe(minor);
    }
  });

  it("shows a whole amount without decimals where that is how it is written", () => {
    expect(formatCents(500_000, "HUF")).toMatch(/5,000$/);
    expect(formatCents(500_050, "HUF")).toMatch(/5,000\.50$/);
    expect(formatCents(500_000, "ISK")).toMatch(/5,000$/);
    expect(formatCents(500_000, "USD")).toBe("$5,000.00");
  });
});

/**
 * `decimalMinor` is what writes money into a CSV a merchant hands their
 * accountant, so its failure mode is a wrong number in someone's books rather
 * than a wrong pixel. Two things are being pinned: the exponent comes from the
 * currency (D31), and the scaling never goes through a float.
 */
describe("decimalMinor", () => {
  it("scales by the currency's own exponent", () => {
    expect(decimalMinor(152300, "USD")).toBe("1523.00");
    expect(decimalMinor(152300, "USDC")).toBe("1523.00");
    // JPY and KRW have no minor unit — dividing by 100 would inflate a ¥1,523
    // order into ¥152,300 in whatever the merchant imports this into.
    expect(currencyExponent("JPY")).toBe(0);
    expect(decimalMinor(152300, "JPY")).toBe("152300");
    expect(decimalMinor(152300, "KRW")).toBe("152300");
  });

  it("pads amounts smaller than one major unit", () => {
    expect(decimalMinor(0, "USD")).toBe("0.00");
    expect(decimalMinor(5, "USD")).toBe("0.05");
    expect(decimalMinor(50, "USD")).toBe("0.50");
    expect(decimalMinor(0, "JPY")).toBe("0");
  });

  it("keeps the sign on a negative amount", () => {
    expect(decimalMinor(-5, "USD")).toBe("-0.05");
    expect(decimalMinor(-152300, "USD")).toBe("-1523.00");
    expect(decimalMinor(-7, "JPY")).toBe("-7");
  });

  it("is exact where float division is not", () => {
    // 820 / 100 is 8.200000000000001 in binary floating point; string scaling
    // has no such case, which is why the money rule forbids the division.
    expect(decimalMinor(820, "USD")).toBe("8.20");
    expect(decimalMinor(1_000_000_07, "USD")).toBe("1000000.07");
    expect(decimalMinor(999_999_999, "USD")).toBe("9999999.99");
  });

  it("emits no symbol or grouping separator", () => {
    // A `$` is not a digit and a `,` is a column break — this string goes into a
    // comma-separated file, not onto a screen.
    for (const currency of ["USD", "USDC", "JPY", "EUR"]) {
      expect(decimalMinor(1_234_567, currency)).not.toMatch(/[^\d.-]/);
    }
  });

  it("falls back to two places for a currency it cannot resolve", () => {
    expect(decimalMinor(150, "XYZ")).toBe("1.50");
  });
});

/**
 * The D49 bug, pinned from both ends: `*Cents` fields are the currency's own
 * minor unit — that is how checkout charges them — so display must divide by
 * the currency's exponent too. It divided by 100 for every currency, and a
 * ¥1,500 product read ¥15 while charging ¥1,500.
 */
describe("formatCents", () => {
  it("shows a price in the currency's own decimals", () => {
    expect(formatCents(1500, "JPY")).toBe("¥1,500");
    expect(formatCents(1999, "USD")).toBe("$19.99");
    expect(formatCents(5125, "KWD")).toMatch(/5\.125/);
  });

  it("still labels USDC amounts as USDC", () => {
    expect(formatCents(1234, "USDC")).toBe("12.34 USDC");
  });
});

describe("parseDecimalToMinor", () => {
  it("reads a typed price into the currency's own minor unit", () => {
    expect(parseDecimalToMinor("19.99", "USD")).toBe(1999);
    expect(parseDecimalToMinor("19.9", "USD")).toBe(1990);
    expect(parseDecimalToMinor("1500", "JPY")).toBe(1500);
  });

  it("reads a decimal comma, and thousands however they are written", () => {
    for (const [value, currency, minor] of [
      ["19,99", "EUR", 1999],
      ["1.299,00", "EUR", 129900],
      ["1,299.00", "USD", 129900],
      ["1,299", "USD", 129900],
      ["1 299,50", "EUR", 129950],
      ["1\u202f299,50", "EUR", 129950],
      ["1'299.50", "CHF", 129950],
      ["12,99,000", "INR", 129900000],
      ["1.250.000", "IDR", 125000000],
      ["50,000", "JPY", 50000],
      ["0,500", "EUR", 50],
      ["5.120", "KWD", 5120],
    ] as const) {
      expect(parseDecimalToMinor(value, currency), `${value} ${currency}`).toBe(minor);
    }
  });

  /** Guessing wrong here is a price a thousand times out. */
  it("refuses what could be two amounts", () => {
    for (const [value, currency] of [
      ["50.000", "IDR"],
      ["19.990", "CLP"],
      ["1.299", "EUR"],
      ["5,120", "KWD"],
      ["1,2.345", "USD"],
      ["1,299,00", "USD"],
      ["19.99.99", "USD"],
    ]) {
      expect(parseDecimalToMinor(value, currency), `${value} ${currency}`).toBeNull();
    }
  });

  /** Rounding a price is the merchant's call; a form refuses instead. */
  it("refuses more decimals than the currency has, and anything not a plain amount", () => {
    for (const [value, currency] of [
      ["19.999", "USD"],
      ["1500.5", "JPY"],
      ["-1", "USD"],
      ["1e3", "USD"],
      ["$5", "USD"],
      ["", "USD"],
    ]) {
      expect(parseDecimalToMinor(value, currency), `${value} ${currency}`).toBeNull();
    }
  });

  it("round-trips with decimalMinor", () => {
    for (const [minor, currency] of [
      [1999, "USD"],
      [1500, "JPY"],
      [5120, "KWD"],
      [0, "USD"],
    ] as const) {
      expect(parseDecimalToMinor(decimalMinor(minor, currency), currency)).toBe(minor);
    }
  });
});

describe("percentages", () => {
  it("keeps a real tax rate exactly, and refuses what it would have to round", () => {
    expect(parsePercent("8.875", 4)).toBe(887.5);
    expect(parsePercent("9,975", 4)).toBe(997.5);
    expect(parsePercent("20", 4)).toBe(2000);
    expect(parsePercent("0.07", 2)).toBe(7);
    expect(parsePercent("7.50000", 2)).toBe(750);
    for (const v of ["8.87501", "", "-1", "abc", "1e2", "1000"]) expect(parsePercent(v, 4), v).toBeNull();
    expect(parsePercent("33.333", 2)).toBeNull();
  });

  it("shows two decimals, and more only when the rate has them", () => {
    expect([875, 2000, 887.5, 887.55].map(percentText)).toEqual(["8.75", "20.00", "8.875", "8.8755"]);
  });
});
