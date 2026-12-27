import { and, eq, inArray } from "drizzle-orm";
import { addOnCatalog, inStock, optionsToChoose, pickAddOn, renews, type AddOnOptionJson } from "@/lib/commerce/add-ons";
import { db, products, type Product } from "@/lib/db";
import { translateAddOnOptions } from "@/lib/i18n/cart";

export type AddOnRow = {
  productId: number;
  slug: string;
  name: string;
  /** What the cart charges for one — with options, for the cheapest. */
  priceMinor: number;
  /** The dearest option's price, only when it differs. */
  priceMaxMinor?: number;
  /** The options to pick between, when there are several. Send the chosen `id` in `addOnVariantIds`. */
  variants?: AddOnOptionJson[];
};

/**
 * A product's add-ons as the cart charges them (§18.4), split by kind:
 *
 * - **required** — `priceCart` adds every one to every line, chosen or not;
 * - **optional** — on offer: a shopper ticks one on the product page, an agent
 *   names it in `addOnIds`, and only then does the cart charge it.
 *
 * Each at the add-on product's stored price, or **its variant's when it has
 * any**: a lone variant needs no choosing, and of several the buyer picks one,
 * as they do for the item itself. One that is gone or disabled is dropped rather than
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
 * **Nor is one priced in another currency** (D126): its number would be charged
 * in the item's. When it is a required one, `blocked` is true and **the item
 * cannot be sold** (D128): without it the store would sell what the merchant
 * said is never sold alone.
 *
 * **A renewing membership is never an add-on and has none** (`renews`).
 *
 * One reader for every surface that quotes a price: the product page, its
 * JSON-LD, the read API and the x402 checkout.
 *
 * `names` renames them for display (the storefront's `prods`, which arrive in
 * the shopper's language); without it they carry the store's own names, which
 * is what an order records. `language` does the same for its options' titles.
 */
export async function addOnsFor(
  siteId: number,
  product: Pick<Product, "addOns" | "grantsRenewalInterval" | "currency">,
  names?: { id: number; name: string }[],
  language: string | null = null,
): Promise<{ required: AddOnRow[]; optional: AddOnRow[]; blocked: boolean }> {
  if (product.addOns.length === 0 || renews(product)) return { required: [], optional: [], blocked: false };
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
      currency: products.currency,
    })
    .from(products)
    .where(and(inArray(products.id, ids), eq(products.siteId, siteId)));
  const catalog = await addOnCatalog(ids);
  const required: AddOnRow[] = [];
  const optional: AddOnRow[] = [];
  let blocked = false;
  for (const spec of product.addOns) {
    const r = rows.find((row) => row.id === spec.productId);
    if (!r || !r.enabled || renews(r)) continue;
    if (r.currency !== product.currency) {
      if (spec.mandatory) blocked = true;
      continue;
    }
    if (!spec.mandatory && (r.requiresTierId != null || !inStock(catalog, r.id))) continue;
    const options = optionsToChoose(catalog, r.id);
    const priceMinor = pickAddOn(catalog, r, null).priceMinor;
    const dearest = Math.max(priceMinor, ...(options ?? []).map((o) => o.priceMinor));
    const row: AddOnRow = {
      productId: r.id,
      slug: r.slug,
      name: names?.find((n) => n.id === r.id)?.name ?? r.name,
      priceMinor,
      ...(dearest > priceMinor ? { priceMaxMinor: dearest } : {}),
      ...(options ? { variants: options } : {}),
    };
    (spec.mandatory ? required : optional).push(row);
  }
  const titled = await translateAddOnOptions(siteId, language, [...required, ...optional]);
  return { required: titled.slice(0, required.length), optional: titled.slice(required.length), blocked };
}
