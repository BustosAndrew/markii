import { describe, expect, it } from "vitest";
import { labelsFor } from "./i18n";
import { isSellable, schemaAvailability, stockLine } from "./stock";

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
});
