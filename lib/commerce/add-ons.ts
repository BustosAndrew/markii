import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { products, variants, type DbHandle, type Product } from "../db";

/**
 * Add-ons as things that are **sold**, not only priced (§18.4).
 *
 * An add-on has no order line of its own: it rides on the line it was bought
 * with, as `{ productId, name, unitPriceMinor }`. Everything that happens to a
 * line's product — a download, a licence key, a membership, a stock movement, a
 * fee class — has to happen to its add-ons as well, and none of it did until
 * 2026-12-22: a shopper who ticked "Add the ebook" paid for it and got nothing.
 */
export type LineWithAddOns = { quantity: number; addOns?: { productId: number }[] | null };
type SoldLine = LineWithAddOns & { productId: number; variantId: number | null };

/**
 * Whether a product may be sold as an add-on, or carry any itself.
 *
 * **A renewing membership can be neither.** It settles through a Stripe
 * subscription, alone and once (`recurringMembershipInCart`), so as an add-on it
 * would be charged a single time and never renew, and an add-on of its own would
 * be shown in the cart and left off the subscription.
 */
export function renews(p: Pick<Product, "grantsRenewalInterval">): boolean {
  return p.grantsRenewalInterval !== "none";
}

/** Units of each add-on product a set of lines sold: one per unit of the line it rides on. */
export function addOnUnits(lines: LineWithAddOns[]): Map<number, number> {
  const units = new Map<number, number>();
  for (const line of lines) {
    for (const a of line.addOns ?? []) {
      units.set(a.productId, (units.get(a.productId) ?? 0) + line.quantity);
    }
  }
  return units;
}

/**
 * What is left of each add-on product. **One with variants is absent**, which
 * means "not counted": its stock belongs to its variants, and an add-on is sold
 * without choosing one, so there is no right number to read or to move.
 */
export async function addOnStock(handle: DbHandle, productIds: number[]): Promise<Map<number, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await handle
    .select({ id: products.id, stock: products.stock })
    .from(products)
    .where(and(inArray(products.id, productIds), withoutVariants(handle)));
  return new Map(rows.map((r) => [r.id, r.stock]));
}

/**
 * Takes a sale out of `products.stock`: every line sold without a variant, and
 * every add-on. A line with a variant leaves through the ledger instead
 * (`consumeForSession`).
 */
export async function takeCountedStock(tx: DbHandle, lines: SoldLine[]): Promise<void> {
  const units = addOnUnits(lines);
  for (const line of lines) {
    if (line.variantId == null) units.set(line.productId, (units.get(line.productId) ?? 0) + line.quantity);
  }
  await moveStock(tx, units, "sold");
}

/** Puts a refunded line's add-ons back. */
export async function returnAddOnStock(tx: DbHandle, lines: LineWithAddOns[]): Promise<void> {
  await moveStock(tx, addOnUnits(lines), "returned");
}

async function moveStock(tx: DbHandle, units: Map<number, number>, direction: "sold" | "returned"): Promise<void> {
  // Ascending ids, so two orders sharing two products cannot deadlock on them.
  for (const [productId, count] of [...units].sort((a, b) => a[0] - b[0])) {
    await tx
      .update(products)
      .set({
        stock:
          direction === "sold"
            ? sql`greatest(${products.stock} - ${count}, 0)`
            : sql`${products.stock} + ${count}`,
        updatedAt: new Date(),
      })
      .where(and(eq(products.id, productId), withoutVariants(tx)));
  }
}

function withoutVariants(handle: DbHandle) {
  return notExists(handle.select({ one: sql`1` }).from(variants).where(eq(variants.productId, products.id)));
}
