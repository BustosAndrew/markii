import "server-only";

import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { variantStock } from "../commerce/live-stock";
import { db, productOptions, products, variants, type Product } from "../db";
import { addOnsFor } from "../storefront/add-ons";
import { offered } from "../commerce/offered";
import { siteScope } from "../tenancy";
import { listedProduct, type ListedProduct } from "./listing";

/**
 * Products as a shopping site has to be told about them: item by item
 * (`./listing`), and **at what a shopper is charged**. A required add-on is in every
 * sale, and the product page's own structured data counts it, so a listing without
 * it shows a price the page disagrees with and gets refused for it.
 *
 * Stock counts what open checkouts hold as there: these sites are told once a day,
 * and would otherwise list an item as sold out until tomorrow because someone was
 * paying for it at the time.
 */
export async function asListed(rows: Omit<Product, "searchVector">[]): Promise<ListedProduct[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((p) => p.id);
  const [variantRows, stock, options] = await Promise.all([
    db
      .select({
        productId: variants.productId,
        id: variants.id,
        title: variants.title,
        optionValues: variants.optionValues,
        priceMinor: variants.priceMinor,
        compareAtMinor: variants.compareAtMinor,
        barcode: variants.barcode,
      })
      .from(variants)
      .where(and(inArray(variants.productId, ids), offered))
      .orderBy(asc(variants.position), asc(variants.id)),
    variantStock(ids, false),
    db
      .select({ productId: productOptions.productId, name: productOptions.name })
      .from(productOptions)
      .where(inArray(productOptions.productId, ids))
      .orderBy(asc(productOptions.position), asc(productOptions.id)),
  ]);
  const available = new Map(stock.map((s) => [s.variantId, s.available]));
  const variantsOf = Map.groupBy(
    variantRows.map((v) => ({ ...v, available: available.get(v.id) ?? 0 })),
    (v) => v.productId,
  );
  const optionsOf = Map.groupBy(options, (o) => o.productId);
  return Promise.all(
    rows.map(async (p) => {
      const { required, blocked } = p.addOns.some((a) => a.mandatory) ? await addOnsFor(p.siteId, p) : { required: [], blocked: false };
      return listedProduct(p, variantsOf.get(p.id) ?? [], (optionsOf.get(p.id) ?? []).map((o) => o.name), {
        minor: required.reduce((sum, a) => sum + a.priceMinor, 0),
        blocked,
      });
    }),
  );
}

const PAGE = 500;

/** A store's enabled products, a page at a time in id order, so a large catalogue is never all in memory. */
export async function* feedProducts(siteId: number): AsyncGenerator<ListedProduct[]> {
  let after = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(products)
      .where(and(eq(products.siteId, siteId), eq(products.enabled, true), gt(products.id, after)))
      .orderBy(asc(products.id))
      .limit(PAGE);
    if (rows.length === 0) return;
    yield await asListed(rows);
    if (rows.length < PAGE) return;
    after = rows.at(-1)!.id;
  }
}

/** The reasons of `skipReason` (`lib/google-merchant/offers.ts`), by the same tests in the same order. */
const LEFT_OUT = {
  members: "Members-only products",
  renews: "Renewing memberships",
  photo: "No photo, which these sites require",
  price: "No price",
} as const;

export type ListedCount = { listed: number; withoutBrand: number; leftOut: { reason: string; count: number }[] };

/** How many of each store's products a shopping site can list, and why not the rest. One query, however many products. */
export async function listedCounts(orgId: string): Promise<Map<number, ListedCount>> {
  // One priced option is enough to list it; the free ones are left out.
  const dearest = sql`coalesce((select max(${variants.priceMinor}) from ${variants} where ${variants.productId} = ${products.id} and ${offered}), ${products.priceCents})`;
  const reason = sql<keyof typeof LEFT_OUT | null>`case
    when ${products.requiresTierId} is not null then 'members'
    when ${products.grantsRenewalInterval} <> 'none' then 'renews'
    when coalesce(${products.images} ->> 0, '') !~ '^https?://' then 'photo'
    when ${dearest} <= 0 then 'price'
  end`;
  const rows = await db
    .select({
      siteId: products.siteId,
      reason,
      n: sql<number>`count(*)::int`,
      withoutBrand: sql<number>`(count(*) filter (where ${products.brand} is null))::int`,
    })
    .from(products)
    .where(and(siteScope(orgId, products.siteId), eq(products.enabled, true)))
    .groupBy(products.siteId, sql`2`);
  const out = new Map<number, ListedCount>();
  for (const r of rows) {
    const c = out.get(r.siteId) ?? { listed: 0, withoutBrand: 0, leftOut: [] };
    if (r.reason === null) {
      c.listed += r.n;
      c.withoutBrand += r.withoutBrand;
    } else c.leftOut.push({ reason: LEFT_OUT[r.reason], count: r.n });
    out.set(r.siteId, c);
  }
  return out;
}
