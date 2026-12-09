import { fill, type StoreLabels } from "./i18n";

/**
 * Whether a product can be bought, and how its stock reads — one rule for every
 * card, binding, document and structured-data block, so they cannot disagree.
 *
 * `continueSelling` is the merchant selling past zero (a variant's `continue`
 * inventory policy): the cart accepts it at any stock level, so calling it out of
 * stock would turn away a sale the store takes. Absent is `false` — a product
 * that does not say it oversells does not.
 */
export type StockFacts = { stock: number; continueSelling?: boolean };

export function isSellable(p: StockFacts): boolean {
  return p.stock > 0 || p.continueSelling === true;
}

/** "3 in stock", "Available to order", or "Out of stock", in the page's language. */
export function stockLine(p: StockFacts, labels: StoreLabels["product"]): string {
  if (p.stock > 0) return fill(labels.inStock, { count: p.stock });
  return p.continueSelling ? labels.availableToOrder : labels.outOfStock;
}

/** Schema.org availability: sold past zero is a backorder, not stock on the shelf. */
export function schemaAvailability(p: StockFacts) {
  if (p.stock > 0) return "https://schema.org/InStock" as const;
  return p.continueSelling ? ("https://schema.org/BackOrder" as const) : ("https://schema.org/OutOfStock" as const);
}
