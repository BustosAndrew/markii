import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {} }));

const { currenciesInOrder } = await import("./store-currency");

describe("currenciesInOrder", () => {
  it("is the organization's currency while the store has no products", () => {
    expect(currenciesInOrder([], "usd")).toEqual(["USD"]);
  });

  it("is what the products are priced in, even if the organization uses another", () => {
    expect(currenciesInOrder([{ currency: "JPY", count: 3 }], "USD")).toEqual(["JPY"]);
  });

  it("puts the organization's own first, then the most used", () => {
    const sold = [
      { currency: "JPY", count: 2 },
      { currency: "eur", count: 5 },
      { currency: "EUR", count: 1 },
      { currency: "USD", count: 1 },
    ];
    expect(currenciesInOrder(sold, "USD")).toEqual(["USD", "EUR", "JPY"]);
    expect(currenciesInOrder(sold, "GBP")).toEqual(["EUR", "JPY", "USD"]);
  });
});
