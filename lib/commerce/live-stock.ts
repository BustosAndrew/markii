import { inArray, sql } from "drizzle-orm";
import { db, inventoryLedger, products, variants, type Product } from "../db";

/**
 * A product's stock as the storefront shows it.
 *
 * **`products.stock` is the legacy counter and nothing keeps it in step with
 * variants**: once a product has variants, the ledger is what checkout reads
 * (`availableToSell`), and `products.stock` keeps whatever it held when the
 * variants were created — an imported 10, a typed 0. Every storefront surface
 * read that number, so a product sold out at every variant still told Google it
 * was `InStock`, and one restocked through the ledger still said "Out of stock"
 * on its card and in `llms.txt`.
 *
 * So the storefront derives it: a variant-backed product's stock is the sum of
 * what each variant can still sell (never below zero — an oversold variant does
 * not cancel another's stock), and `continueSelling` says whether any variant is
 * sold past zero (`inventoryPolicy: "continue"`), which makes the product
 * buyable at any stock level. A product with no variants keeps `products.stock`,
 * which is still the only number it has.
 *
 * **Price is derived the same way, for the same reason.** Checkout charges a
 * variant's own `priceMinor`, and nothing keeps `products.price_cents` in step
 * with it — so a listing showing the product's price could show one no
 * shopper or agent is ever charged. A variant product's storefront price is
 * its cheapest variant's, and `priceMaxCents` its dearest when they differ
 * (shown as a range, `formatPriceRange`). The dashboard keeps the stored price:
 * it reads `liveStockFor`, never `applyLiveStock`.
 */
export type LiveStock = {
  stock: number;
  continueSelling: boolean;
  /** The variants' price range — null when the rows carried no prices (readiness passes none). */
  minPriceMinor: number | null;
  maxPriceMinor: number | null;
};

/** A storefront product: its row, with stock — and, for a variant product, price — as the storefront should show it. */
export type WithLiveStock<P> = P & { continueSelling: boolean; priceMaxCents: number | null };

/** A product row as every storefront surface reads it (`loadSite`, collections, search). */
export type StorefrontProduct = WithLiveStock<Product>;

/** One variant's position, as the ledger answers it. */
export type VariantStockRow = { productId: number; inventoryPolicy: "deny" | "continue"; available: number; priceMinor?: number };

/** Per-variant rows → per-product stock. Pure, so the arithmetic is tested without a database. */
export function liveStockByProduct(rows: VariantStockRow[]): Map<number, LiveStock> {
  const out = new Map<number, LiveStock>();
  for (const r of rows) {
    const cur = out.get(r.productId) ?? { stock: 0, continueSelling: false, minPriceMinor: null, maxPriceMinor: null };
    cur.stock += Math.max(0, r.available);
    if (r.inventoryPolicy === "continue") cur.continueSelling = true;
    if (r.priceMinor != null) {
      cur.minPriceMinor = cur.minPriceMinor == null ? r.priceMinor : Math.min(cur.minPriceMinor, r.priceMinor);
      cur.maxPriceMinor = cur.maxPriceMinor == null ? r.priceMinor : Math.max(cur.maxPriceMinor, r.priceMinor);
    }
    out.set(r.productId, cur);
  }
  return out;
}

/**
 * Overlays live stock — and a variant product's price range — on product rows.
 * A product with no variants is left as it is.
 */
export function applyLiveStock<P extends { id: number; stock: number; priceCents?: number }>(
  rows: P[],
  live: Map<number, LiveStock>,
): WithLiveStock<P>[] {
  return rows.map((p) => {
    const l = live.get(p.id);
    if (!l) return { ...p, continueSelling: false, priceMaxCents: null };
    const priced = l.minPriceMinor != null && l.maxPriceMinor != null;
    return {
      ...p,
      stock: l.stock,
      continueSelling: l.continueSelling,
      ...(priced && "priceCents" in p ? { priceCents: l.minPriceMinor } : {}),
      priceMaxCents: priced && l.maxPriceMinor! > l.minPriceMinor! ? l.maxPriceMinor : null,
    };
  });
}

/** Each variant of these products with what it can still sell — one query, however many products. */
async function variantStock(productIds: number[]): Promise<VariantStockRow[]> {
  if (productIds.length === 0) return [];
  const rows = await db
    .select({
      productId: variants.productId,
      inventoryPolicy: variants.inventoryPolicy,
      priceMinor: variants.priceMinor,
      available: sql<string>`coalesce(sum(${inventoryLedger.availableDelta}), 0) - coalesce(sum(${inventoryLedger.committedDelta}), 0)`,
    })
    .from(variants)
    .leftJoin(inventoryLedger, sql`${inventoryLedger.variantId} = ${variants.id}`)
    .where(inArray(variants.productId, productIds))
    .groupBy(variants.id);
  return rows.map((r) => ({ productId: r.productId, inventoryPolicy: r.inventoryPolicy, priceMinor: r.priceMinor, available: Number(r.available) }));
}

/**
 * The same rule as SQL, for a query that filters on stock rather than reading
 * rows — automated collection rules and the dashboard's "in stock" filter.
 * Correlated on `products.id`, so it belongs in a query **from `products`**.
 * With no variants the inner select has no rows, its sum is null, and the
 * legacy counter answers — exactly as `applyLiveStock` does.
 */
export const liveStockSql = sql<number>`coalesce((
  select sum(greatest(0, per_variant.available)) from (
    select coalesce(sum(${inventoryLedger.availableDelta}), 0) - coalesce(sum(${inventoryLedger.committedDelta}), 0) as available
    from ${variants} left join ${inventoryLedger} on ${inventoryLedger.variantId} = ${variants.id}
    where ${variants.productId} = ${products.id}
    group by ${variants.id}
  ) as per_variant
), ${products.stock})::int`;

/** Some variant is sold past zero — `continueSelling`, as SQL. */
export const continueSellingSql = sql<boolean>`exists (
  select 1 from ${variants} where ${variants.productId} = ${products.id} and ${variants.inventoryPolicy} = 'continue'
)`;

/** Buyable (`stock > 0 || continueSelling`), as SQL. */
export const sellableSql = sql<boolean>`(${liveStockSql} > 0 or ${continueSellingSql})`;

/** Live stock for the products that have variants; a product without any has no entry. */
export async function liveStockFor(productIds: number[]): Promise<Map<number, LiveStock>> {
  return liveStockByProduct(await variantStock(productIds));
}

/** Product rows with their stock read from the ledger where they have variants. */
export async function withLiveStock<P extends { id: number; stock: number }>(rows: P[]): Promise<WithLiveStock<P>[]> {
  return applyLiveStock(rows, await liveStockFor(rows.map((p) => p.id)));
}
