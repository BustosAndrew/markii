import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { currencyExponent } from "@markii/renderer/money";
import { ACCOUNT_CURRENCIES } from "./currencies";

const codes = ACCOUNT_CURRENCIES.map((c) => c.code as string);

describe("the currencies an account can choose", () => {
  it("each has a published rate, so its sales count toward the threshold", () => {
    const seeded = [...readFileSync("drizzle/0084_usd_threshold.sql", "utf8").matchAll(/^ {2}\('([A-Z]{3})',/gm)].map((m) => m[1]);
    expect(seeded).toHaveLength(29);
    expect([...codes].sort()).toEqual(["USD", ...seeded].sort());
  });

  /** Stripe reads an amount by its own rule. One that differs is charged 100 times too little or too much. */
  it("each has the decimals Stripe gives it", () => {
    const stripeZeroDecimal = ["JPY", "KRW"];
    for (const code of codes) expect(currencyExponent(code), code).toBe(stripeZeroDecimal.includes(code) ? 0 : 2);
  });

  it("is listed by name", () => {
    const names = ACCOUNT_CURRENCIES.map((c) => c.name as string);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });
});
