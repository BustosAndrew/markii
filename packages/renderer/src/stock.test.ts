import { describe, expect, it } from "vitest";
import { labelsFor } from "./i18n";
import { isSellable, publicStock, schemaAvailability, stockLine } from "./stock";

describe("stock as every surface reads it", () => {
  const en = labelsFor("en").product;
  it("in stock, sold past zero, and sold out read differently", () => {
    expect(stockLine({ stock: 3 }, en)).toBe("3 in stock");
    expect(stockLine({ stock: 0, continueSelling: true }, en)).toBe("Available to order");
    expect(stockLine({ stock: 0 }, en)).toBe("Out of stock");
    expect(stockLine({ stock: 0, continueSelling: true }, labelsFor("fr").product)).toBe("Disponible sur commande");
  });

  it("a product sold past zero is buyable, and a backorder to agents rather than stock on the shelf", () => {
    expect(isSellable({ stock: 0, continueSelling: true })).toBe(true);
    expect(isSellable({ stock: 0 })).toBe(false);
    expect(schemaAvailability({ stock: 2, continueSelling: true })).toBe("https://schema.org/InStock");
    expect(schemaAvailability({ stock: 0, continueSelling: true })).toBe("https://schema.org/BackOrder");
    expect(schemaAvailability({ stock: 0 })).toBe("https://schema.org/OutOfStock");
  });

  it("a product with no count is always available and says nothing about stock", () => {
    for (const stock of [0, 7]) {
      const p = { stock, trackStock: false, continueSelling: true };
      expect(isSellable(p)).toBe(true);
      expect(stockLine(p, en)).toBe("");
      expect(publicStock(p)).toBeNull();
      // Not a backorder: nothing is waited for.
      expect(schemaAvailability(p)).toBe("https://schema.org/InStock");
    }
  });

  it("a private count shows no number, but sold out is still said", () => {
    expect(stockLine({ stock: 7, showStock: false }, en)).toBe("");
    expect(publicStock({ stock: 7, showStock: false })).toBeNull();
    expect(stockLine({ stock: 0, showStock: false }, en)).toBe("Out of stock");
    expect(publicStock({ stock: 0, showStock: false })).toBe(0);
    expect(publicStock({ stock: 7 })).toBe(7);
  });

  it("an exported store trusts the store's answer when the number was kept back", () => {
    expect(isSellable({ stock: null, inStock: true })).toBe(true);
    expect(stockLine({ stock: null, inStock: true }, en)).toBe("");
    expect(schemaAvailability({ stock: null, inStock: true })).toBe("https://schema.org/InStock");
    expect(stockLine({ stock: 0, inStock: false }, en)).toBe("Out of stock");
  });
});
