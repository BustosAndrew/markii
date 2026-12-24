import { fill, type StoreLabels } from "./i18n";

/**
 * Whether a product can be bought, and how its stock reads — one rule for every
 * card, binding, document and structured-data block, so they cannot disagree.
 *
 * `continueSelling` is the merchant selling past zero (a variant's `continue`
 * inventory policy): the cart accepts it at any stock level, so calling it out of
 * stock would turn away a sale the store takes. Absent is `false` — a product
 * that does not say it oversells does not.
 *
 * **Counting and showing are the merchant's two choices** (D61). `trackStock:
 * false` is a product with no count at all — the usual download or membership —
 * so it is always available and says nothing about stock. `showStock: false` is
 * counted, but only the merchant sees the number; sold out still says so.
 */
export type StockFacts = {
  /** Null where a store's public API kept the number back ({@link publicStock}). */
  stock: number | null;
  continueSelling?: boolean;
  trackStock?: boolean;
  showStock?: boolean;
  /** The store's own answer, from its public API. Decides when it is present, since `stock` may be null. */
  inStock?: boolean;
};

export function isSellable(p: StockFacts): boolean {
  if (p.inStock !== undefined) return p.inStock;
  return p.trackStock === false || (p.stock ?? 0) > 0 || p.continueSelling === true;
}

/**
 * "3 in stock", "Available to order" or "Out of stock", in the page's language —
 * and **empty** when it can be bought and there is no number to show, so a
 * caller draws no line at all.
 */
export function stockLine(p: StockFacts, labels: StoreLabels["product"]): string {
  if (!isSellable(p)) return labels.outOfStock;
  if (p.trackStock === false || p.stock == null) return "";
  if (p.stock > 0) return p.showStock === false ? "" : fill(labels.inStock, { count: p.stock });
  return labels.availableToOrder;
}

/** The number as a store may publish it: null when nothing is counted, or when the merchant keeps the count private. */
export function publicStock(p: { stock: number; trackStock?: boolean; showStock?: boolean }): number | null {
  if (p.trackStock === false) return null;
  // Sold out is public either way: the page says so.
  return p.showStock === false && p.stock > 0 ? null : p.stock;
}

/** Schema.org availability: sold past zero is a backorder, not stock on the shelf. */
export function schemaAvailability(p: StockFacts) {
  if (!isSellable(p)) return "https://schema.org/OutOfStock" as const;
  if (p.trackStock === false || p.stock == null || p.stock > 0) return "https://schema.org/InStock" as const;
  return "https://schema.org/BackOrder" as const;
}
