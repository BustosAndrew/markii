import { describe, expect, it } from "vitest";
import { applyLiveStock, liveStockByProduct } from "./live-stock";

describe("live stock — the storefront's number for a product with variants", () => {
  it("sums what each variant can sell, never letting an oversold one cancel another's", () => {
    const live = liveStockByProduct([
      { productId: 1, inventoryPolicy: "deny", available: 4 },
      { productId: 1, inventoryPolicy: "continue", available: -3 },
      { productId: 2, inventoryPolicy: "deny", available: 0 },
    ]);
    expect(live.get(1)).toEqual({ stock: 4, continueSelling: true });
    expect(live.get(2)).toEqual({ stock: 0, continueSelling: false });
  });

  it("replaces the legacy counter only where there are variants", () => {
    const live = liveStockByProduct([{ productId: 1, inventoryPolicy: "deny", available: 0 }]);
    // Product 1's counter says 10 from its import; the ledger says sold out.
    const [withVariants, without] = applyLiveStock([{ id: 1, stock: 10 }, { id: 2, stock: 5 }], live);
    expect(withVariants).toEqual({ id: 1, stock: 0, continueSelling: false });
    expect(without).toEqual({ id: 2, stock: 5, continueSelling: false });
  });
});
