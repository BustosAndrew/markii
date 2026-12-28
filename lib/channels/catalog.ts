import "server-only";

import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { withLiveStock, type StorefrontProduct } from "../commerce/live-stock";
import { db, products, variants } from "../db";
import { addOnsFor } from "../storefront/add-ons";
import { offered } from "../commerce/offered";
import { wholeProductGtin } from "../gtin";
import { siteScope } from "../tenancy";

/**
 * Products as a shopping site has to be told about them.
 *
 * **At what a shopper is charged.** A required add-on is in every sale, and the
 * product page's own structured data counts it, so a listing without it shows a
 * price the page disagrees with and gets refused for it.
 *
 * **With a barcode only when it is one item's** (`wholeProductGtin`).
 */
export async function asListed<P extends StorefrontProduct>(rows: P[]): Promise<P[]> {
  if (rows.length === 0) return rows;
  const options = await db
    .select({ productId: variants.productId, barcode: variants.barcode })
    .from(variants)
    .where(and(inArray(variants.productId, rows.map((p) => p.id)), offered));
  const optionsOf = Map.groupBy(options, (o) => o.productId);
  return Promise.all(
    rows.map(async (row) => {
      const p = { ...row, gtin: wholeProductGtin(row.gtin, optionsOf.get(row.id) ?? []) };
      if (!p.addOns.some((a) => a.mandatory)) return p;
      const { required, blocked } = await addOnsFor(p.siteId, p);
      const priceCents = p.priceCents + required.reduce((sum, a) => sum + a.priceMinor, 0);
      // One whose add-on is priced in another currency cannot be bought (D128).
      return { ...p, priceCents, ...(blocked ? { trackStock: true, stock: 0 } : {}) };
    }),
  );
}

const PAGE = 500;

/** A store's enabled products, a page at a time in id order, so a large catalogue is never all in memory. */
export async function* feedProducts(siteId: number): AsyncGenerator<StorefrontProduct[]> {
  let after = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(products)
      .where(and(eq(products.siteId, siteId), eq(products.enabled, true), gt(products.id, after)))
      .orderBy(asc(products.id))
      .limit(PAGE);
    if (rows.length === 0) return;
    yield await asListed(await withLiveStock(rows, { holds: false }));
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
  const cheapest = sql`coalesce((select min(${variants.priceMinor}) from ${variants} where ${variants.productId} = ${products.id} and ${offered}), ${products.priceCents})`;
  const reason = sql<keyof typeof LEFT_OUT | null>`case
    when ${products.requiresTierId} is not null then 'members'
    when ${products.grantsRenewalInterval} <> 'none' then 'renews'
    when coalesce(${products.images} ->> 0, '') !~ '^https?://' then 'photo'
    when ${cheapest} <= 0 then 'price'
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
