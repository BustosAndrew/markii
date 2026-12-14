import { and, eq, inArray } from "drizzle-orm";
import { db, products, type AddOn } from "@/lib/db";

export type RequiredAddOnRow = { productId: number; slug: string; name: string; priceMinor: number };

/**
 * A product's required add-ons, priced and filtered exactly as `priceCart`
 * charges them (§18.4): every mandatory one is added to the line whether or not
 * the shopper chose it, at **the add-on product's own stored price** — read from
 * the database, never the storefront's derived one, which for a product with
 * variants is its cheapest variant's — and one that is gone or disabled is
 * dropped rather than refusing the sale. In the order the merchant listed them.
 *
 * One reader for every surface that quotes a price: the product page, its
 * JSON-LD, the read API and the x402 checkout. Each used to quote less than the
 * cart charged — or, for x402, charge less.
 *
 * `names` renames them for display (the storefront's `prods`, which arrive in
 * the shopper's language); without it they carry the store's own names, which
 * is what an order records.
 */
export async function requiredAddOnsFor(
  siteId: number,
  product: { addOns: AddOn[] },
  names?: { id: number; name: string }[],
): Promise<RequiredAddOnRow[]> {
  const ids = product.addOns.filter((a) => a.mandatory).map((a) => a.productId);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: products.id, slug: products.slug, name: products.name, priceCents: products.priceCents, enabled: products.enabled })
    .from(products)
    .where(and(inArray(products.id, ids), eq(products.siteId, siteId)));
  return ids
    .map((id) => rows.find((r) => r.id === id))
    .filter((r): r is NonNullable<typeof r> => r != null && r.enabled)
    .map((r) => ({
      productId: r.id,
      slug: r.slug,
      name: names?.find((n) => n.id === r.id)?.name ?? r.name,
      priceMinor: r.priceCents,
    }));
}
