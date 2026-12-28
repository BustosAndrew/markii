import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { publicStock } from "@markii/renderer/stock";
import { db, inventoryLedger, orderLines, products, variants, type DbHandle, type Product } from "../db";
import { expiredHolds, heldByCart, unitsInOpenCheckouts } from "./held-stock";
import { offered } from "./offered";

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
export type StorefrontProduct = WithLiveStock<Omit<Product, "searchVector">>;

/** One variant's position, as the ledger answers it. */
export type VariantStockRow = { variantId?: number; productId: number; inventoryPolicy: "deny" | "continue"; available: number; priceMinor?: number };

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
 * A product with no variants keeps its own count, less what is `held`. One whose stock is not counted
 * (`trackStock: false`, D61) is never refused, which is what `continueSelling` says.
 */
export function applyLiveStock<P extends { id: number; stock: number; priceCents?: number; compareAtMinor?: number | null; trackStock?: boolean }>(
  rows: P[],
  live: Map<number, LiveStock>,
  /** Units open checkouts are buying, for products with no variants. */
  held: Map<number, number> = new Map(),
): WithLiveStock<P>[] {
  return rows.map((p) => {
    const l = live.get(p.id);
    const uncounted = p.trackStock === false;
    if (!l) return { ...p, stock: Math.max(0, p.stock - (held.get(p.id) ?? 0)), continueSelling: uncounted, priceMaxCents: null };
    const priced = l.minPriceMinor != null && l.maxPriceMinor != null;
    return {
      ...p,
      stock: l.stock,
      continueSelling: uncounted || l.continueSelling,
      ...(priced && "priceCents" in p ? { priceCents: l.minPriceMinor } : {}),
      // Each variant has its own regular price, and the product's is from before it had any.
      ...("compareAtMinor" in p ? { compareAtMinor: null } : {}),
      priceMaxCents: priced && l.maxPriceMinor! > l.minPriceMinor! ? l.maxPriceMinor : null,
    };
  });
}

/** Each variant of these products with what it can still sell — one query, however many products. */
export async function variantStock(productIds: number[], holds = true): Promise<(VariantStockRow & { variantId: number })[]> {
  if (productIds.length === 0) return [];
  const rows = await db
    .select({
      variantId: variants.id,
      productId: variants.productId,
      inventoryPolicy: variants.inventoryPolicy,
      priceMinor: variants.priceMinor,
      available: holds
        ? sql<string>`coalesce(sum(${inventoryLedger.availableDelta}), 0) - coalesce(sum(${inventoryLedger.committedDelta}), 0) + ${expiredHolds("variants")}`
        : sql<string>`coalesce(sum(${inventoryLedger.availableDelta}), 0)`,
    })
    .from(variants)
    .leftJoin(inventoryLedger, sql`${inventoryLedger.variantId} = ${variants.id}`)
    .where(and(inArray(variants.productId, productIds), offered))
    .groupBy(variants.id);
  return rows.map((r) => ({ ...r, available: Number(r.available) }));
}

/**
 * The same rule as SQL, for a query that filters on stock rather than reading
 * rows — automated collection rules and the dashboard's "in stock" filter.
 * Correlated on `products.id`, so it belongs in a query **from `products`**.
 * With no variants the inner select has no rows, its sum is null, and the
 * legacy counter answers — as `applyLiveStock` does, but without what open
 * checkouts hold: a filter need not move a product for those fifteen minutes.
 *
 * What `forCartId`'s own checkout holds still counts as there.
 */
const liveStockAs = (forCartId?: number) => sql<number>`coalesce((
  select sum(greatest(0, per_variant.available)) from (
    select coalesce(sum(${inventoryLedger.availableDelta}), 0) - coalesce(sum(${inventoryLedger.committedDelta}), 0) + ${expiredHolds("variants")}
      + ${forCartId === undefined ? sql`0` : heldByCart(forCartId)} as available
    from ${variants} left join ${inventoryLedger} on ${inventoryLedger.variantId} = ${variants.id}
    where ${variants.productId} = ${products.id} and ${offered}
    group by ${variants.id}
  ) as per_variant
), ${products.stock})::int`;

export const liveStockSql = liveStockAs();

/**
 * Stock as an automated collection's rule compares it. A product with no count
 * has enough of it: "stock more than 0" includes it, "stock less than 5" does not.
 */
export const ruleStockSql = (forCartId?: number) =>
  sql<number>`(case when ${products.trackStock} then ${liveStockAs(forCartId)} else 2147483647 end)`;

/** Not counted, or some variant is sold past zero — `continueSelling`, as SQL. */
export const continueSellingSql = sql<boolean>`(not ${products.trackStock} or exists (
  select 1 from ${variants} where ${variants.productId} = ${products.id} and ${offered} and ${variants.inventoryPolicy} = 'continue'
))`;

/** Buyable (`stock > 0 || continueSelling`), as SQL. */
export const sellableSql = sql<boolean>`(${liveStockSql} > 0 or ${continueSellingSql})`;

/** Live stock for the products that have variants; a product without any has no entry. */
export async function liveStockFor(productIds: number[]): Promise<Map<number, LiveStock>> {
  return liveStockByProduct(await variantStock(productIds));
}

/**
 * Product rows with the stock a shopper can buy now: from the ledger where they
 * have variants, and without what open checkouts hold.
 *
 * `holds: false` counts what checkouts hold as in stock. For somewhere told once
 * a day (Google), which would otherwise list an item as sold out until tomorrow
 * because someone was paying for it at the time.
 */
export async function withLiveStock<P extends { id: number; stock: number; trackStock?: boolean }>(
  rows: P[],
  { holds = true }: { holds?: boolean } = {},
): Promise<WithLiveStock<P>[]> {
  const live = liveStockByProduct(await variantStock(rows.map((p) => p.id), holds));
  const plain = holds ? rows.filter((p) => !live.has(p.id) && p.trackStock !== false && p.stock > 0) : [];
  return applyLiveStock(rows, live, await unitsInOpenCheckouts(db, plain.map((p) => p.id)));
}

/** A variant's stock as a store may publish it: the picker, and the read API (§23). */
export function variantStockJson(
  product: Pick<Product, "trackStock" | "showStock">,
  variant: { inventoryPolicy: "deny" | "continue" },
  available: number,
): { available: number | null; continueSelling: boolean; inStock: boolean } {
  const continueSelling = !product.trackStock || variant.inventoryPolicy === "continue";
  return {
    available: publicStock({ stock: available, trackStock: product.trackStock, showStock: product.showStock }),
    continueSelling,
    inStock: available > 0 || continueSelling,
  };
}

/**
 * Whether nobody has ever put a number on this product: no stock, no stock
 * movements, no sales. **Only then does becoming a download or a membership stop
 * its count by itself** (D61). A record that comes with a download, or an ebook
 * that sold out its hundred copies, was counted on purpose and stays counted.
 */
export async function stockNeverCounted(handle: DbHandle, productId: number): Promise<boolean> {
  const [row] = await handle
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.id, productId),
        eq(products.stock, 0),
        notExists(
          handle
            .select({ one: sql`1` })
            .from(inventoryLedger)
            .innerJoin(variants, eq(variants.id, inventoryLedger.variantId))
            .where(eq(variants.productId, productId)),
        ),
        notExists(handle.select({ one: sql`1` }).from(orderLines).where(eq(orderLines.productId, productId))),
      ),
    );
  return row !== undefined;
}
