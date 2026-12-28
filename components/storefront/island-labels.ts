import type { StoreLabels } from "@markii/renderer/i18n";

/**
 * The labels the add-to-cart island reads — and **only** those.
 *
 * An island's props are serialised into the page for the browser, so handing
 * it the whole `product` group shipped every product-page string with it,
 * including the heading of a related-products section the page had hidden
 * ("You might also like" in the HTML of a product with nothing related).
 * Plain module, not the island's own file: a server page importing a function
 * from a `"use client"` module gets a client reference, not the function.
 */
export const ADD_TO_CART_LABELS = [
  "addToCart",
  "adding",
  "added",
  "addFailed",
  "checkout",
  "inStock",
  "optionalAddOn",
  "outOfStock",
  "quantity",
  "regularPrice",
  "unavailable",
  "viewCart",
] as const satisfies readonly (keyof StoreLabels["product"])[];

export type AddToCartLabels = Pick<StoreLabels["product"], (typeof ADD_TO_CART_LABELS)[number]>;

export function addToCartLabels(product: StoreLabels["product"]): AddToCartLabels {
  return Object.fromEntries(ADD_TO_CART_LABELS.map((k) => [k, product[k]])) as AddToCartLabels;
}
