import { describe, expect, it } from "vitest";
import { applyLiveStock, liveStockByProduct, variantStockJson } from "./live-stock";

describe("live stock — the storefront's number for a product with variants", () => {
  it("sums what each variant can sell, never letting an oversold one cancel another's", () => {
    const live = liveStockByProduct([
      { productId: 1, inventoryPolicy: "deny", available: 4 },
      { productId: 1, inventoryPolicy: "continue", available: -3 },
      { productId: 2, inventoryPolicy: "deny", available: 0 },
    ]);
    expect(live.get(1)).toMatchObject({ stock: 4, continueSelling: true });
    expect(live.get(2)).toMatchObject({ stock: 0, continueSelling: false });
  });

  it("replaces the legacy counter only where there are variants", () => {
    const live = liveStockByProduct([{ productId: 1, inventoryPolicy: "deny", available: 0 }]);
    // Product 1's counter says 10 from its import; the ledger says sold out.
    const [withVariants, without] = applyLiveStock([{ id: 1, stock: 10 }, { id: 2, stock: 5 }], live);
    expect(withVariants).toEqual({ id: 1, stock: 0, continueSelling: false, priceMaxCents: null });
    expect(without).toEqual({ id: 2, stock: 5, continueSelling: false, priceMaxCents: null });
  });

  it("prices a variant product at its cheapest variant, with the dearest beside it when they differ", () => {
    const live = liveStockByProduct([
      { productId: 1, inventoryPolicy: "deny", available: 1, priceMinor: 1800 },
      { productId: 1, inventoryPolicy: "deny", available: 1, priceMinor: 1600 },
      { productId: 2, inventoryPolicy: "deny", available: 1, priceMinor: 1600 },
      { productId: 2, inventoryPolicy: "deny", available: 1, priceMinor: 1600 },
    ]);
    // Both products were saved at $14.00, which no variant is charged.
    const [ranged, single, plain] = applyLiveStock(
      [
        { id: 1, stock: 0, priceCents: 1400 },
        { id: 2, stock: 0, priceCents: 1400 },
        { id: 3, stock: 2, priceCents: 1400 },
      ],
      live,
    );
    expect(ranged).toMatchObject({ priceCents: 1600, priceMaxCents: 1800 });
    expect(single).toMatchObject({ priceCents: 1600, priceMaxCents: null });
    // No variants: the product's own price is what checkout charges.
    expect(plain).toMatchObject({ priceCents: 1400, priceMaxCents: null });
  });

  it("never refuses a product whose stock is not counted, with variants or without", () => {
    const live = liveStockByProduct([{ productId: 1, inventoryPolicy: "deny", available: 0 }]);
    const rows = applyLiveStock([{ id: 1, stock: 0, trackStock: false }, { id: 2, stock: 0, trackStock: false }, { id: 3, stock: 0, trackStock: true }], live);
    expect(rows.map((r) => r.continueSelling)).toEqual([true, true, false]);
  });

  it("publishes a variant's stock as the merchant chose, and always whether it can be bought", () => {
    const deny = { inventoryPolicy: "deny" as const };
    expect(variantStockJson({ trackStock: true, showStock: true }, deny, 4)).toEqual({ available: 4, continueSelling: false, inStock: true });
    expect(variantStockJson({ trackStock: true, showStock: false }, deny, 4)).toEqual({ available: null, continueSelling: false, inStock: true });
    expect(variantStockJson({ trackStock: true, showStock: false }, deny, 0)).toEqual({ available: 0, continueSelling: false, inStock: false });
    expect(variantStockJson({ trackStock: false, showStock: true }, deny, 0)).toEqual({ available: null, continueSelling: true, inStock: true });
  });

  it("leaves the price alone when the rows carry none", () => {
    const live = liveStockByProduct([{ productId: 1, inventoryPolicy: "deny", available: 1 }]);
    expect(applyLiveStock([{ id: 1, stock: 0, priceCents: 1400 }], live)[0]).toMatchObject({ priceCents: 1400, priceMaxCents: null });
  });
});
