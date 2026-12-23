import { and, eq, inArray } from "drizzle-orm";
import { addOnStock, renews } from "@/lib/commerce/add-ons";
import { db, products, type Product } from "@/lib/db";

export type AddOnRow = { productId: number; slug: string; name: string; priceMinor: number };

/**
 * A product's add-ons as the cart charges them (§18.4), split by kind:
 *
 * - **required** — `priceCart` adds every one to every line, chosen or not;
 * - **optional** — on offer: a shopper ticks one on the product page, an agent
 *   names it in `addOnIds`, and only then does the cart charge it.
 *
 * Each at **the add-on product's own stored price** — read from the database,
 * never the storefront's derived one, which for a product with variants is its
 * cheapest variant's. One that is gone or disabled is dropped rather than
 * refusing the sale. In the order the merchant listed them.
 *
 * **A members-only product is never offered as an optional add-on**: checkout
 * checks access on add-ons too (`assertAccess`), so ticking one would let a
 * shopper fill a cart that then refuses at payment. A required one is still
 * listed, because the cart charges it regardless and hiding it would misquote.
 *
 * **A sold-out one is not offered either**, for the same reason: the cart would
 * refuse it. A required one stays listed, and the cart says what is missing.
 *
 * **A renewing membership is never an add-on and has none** (`renews`).
 *
 * One reader for every surface that quotes a price: the product page, its
 * JSON-LD, the read API and the x402 checkout.
 *
 * `names` renames them for display (the storefront's `prods`, which arrive in
 * the shopper's language); without it they carry the store's own names, which
 * is what an order records.
 */
export async function addOnsFor(
  siteId: number,
  product: Pick<Product, "addOns" | "grantsRenewalInterval">,
  names?: { id: number; name: string }[],
): Promise<{ required: AddOnRow[]; optional: AddOnRow[] }> {
  if (product.addOns.length === 0 || renews(product)) return { required: [], optional: [] };
  const ids = product.addOns.map((a) => a.productId);
  const rows = await db
    .select({
      id: products.id,
      slug: products.slug,
      name: products.name,
      priceCents: products.priceCents,
      enabled: products.enabled,
      requiresTierId: products.requiresTierId,
      grantsRenewalInterval: products.grantsRenewalInterval,
    })
    .from(products)
    .where(and(inArray(products.id, ids), eq(products.siteId, siteId)));
  const stock = await addOnStock(db, ids);
  const required: AddOnRow[] = [];
  const optional: AddOnRow[] = [];
  for (const spec of product.addOns) {
    const r = rows.find((row) => row.id === spec.productId);
    if (!r || !r.enabled || renews(r)) continue;
    if (!spec.mandatory && (r.requiresTierId != null || (stock.get(r.id) ?? 1) < 1)) continue;
    const row = {
      productId: r.id,
      slug: r.slug,
      name: names?.find((n) => n.id === r.id)?.name ?? r.name,
      priceMinor: r.priceCents,
    };
    (spec.mandatory ? required : optional).push(row);
  }
  return { required, optional };
}
