import { and, eq, sql, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { intParam, pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { offered } from "@/lib/commerce/offered";
import { levelsForVariants } from "@/lib/commerce/queries";
import { db, inventoryLedger, products, variants } from "@/lib/db";
import { siteScope } from "@/lib/tenancy";

type Item = {
  variantId: number | null;
  productId: number;
  productName: string;
  title: string | null;
  sku: string | null;
  inventoryPolicy: "deny" | "continue";
  trackStock: boolean;
  totalAvailable: number;
  totalCommitted: number;
  total: number;
};

/**
 * `GET /api/inventory/levels` — filter by location, variant, or low stock (§18.1).
 *
 * Levels are summed from the ledger rather than read from a column, so this
 * always agrees with the entry history. If it ever disagrees, the ledger is
 * right and the reader is wrong.
 *
 * A product with no variants is its own row, with `variantId: null` and the
 * number kept on the product. It is in no location, so `locationId` leaves it out.
 */
export const GET = orgHandler(async (req, { orgId }) => {
  const sp = new URL(req.url).searchParams;
  const { page, limit, offset } = pagination(sp);
  const locationId = intParam(sp, "locationId");
  const lowStock = intParam(sp, "lowStock");

  const conds: SQL[] = [siteScope(orgId, products.siteId)];
  const siteId = intParam(sp, "siteId");
  if (siteId != null) conds.push(eq(products.siteId, siteId));
  const productId = intParam(sp, "productId");
  if (productId != null) conds.push(eq(products.id, productId));
  const theirs = and(...conds)!;

  const itself =
    locationId != null
      ? sql``
      : sql`union all
        select null::int, ${products.id}, ${products.name}, null, ${products.sku}, 'deny', ${products.trackStock}, ${products.stock}, 0, 0
        from ${products}
        where ${theirs} and not exists (select 1 from ${variants} where ${variants.productId} = ${products.id} and ${offered})`;

  /**
   * Filtered here, not after a page was read: "low" is a property of the total
   * across locations, and the first 25 variants are not the 25 lowest. Stock that
   * is not counted cannot run low.
   */
  const rows = await db.execute<Item>(sql`
    with items (variant_id, product_id, product_name, title, sku, policy, track_stock, available, committed, position) as (
      select ${variants.id}, ${products.id}, ${products.name}, ${variants.title}, ${variants.sku}, ${variants.inventoryPolicy},
        ${products.trackStock}, held.available, held.committed, ${variants.position}
      from ${products}
      join ${variants} on ${variants.productId} = ${products.id} and ${offered}
      cross join lateral (
        select coalesce(sum(${inventoryLedger.availableDelta}), 0)::int as available,
          coalesce(sum(${inventoryLedger.committedDelta}), 0)::int as committed
        from ${inventoryLedger}
        where ${inventoryLedger.variantId} = ${variants.id}
          ${locationId != null ? sql`and ${inventoryLedger.locationId} = ${locationId}` : sql``}
      ) held
      where ${theirs}
      ${itself}
    )
    select variant_id as "variantId", product_id as "productId", product_name as "productName", title, sku,
      policy as "inventoryPolicy", track_stock as "trackStock", available as "totalAvailable", committed as "totalCommitted",
      count(*) over ()::int as total
    from items
    ${lowStock != null ? sql`where track_stock and available <= ${lowStock}` : sql``}
    order by ${lowStock != null ? sql`available, product_name, position` : sql`product_id, position`}, variant_id
    limit ${limit} offset ${offset}`);

  const levels = await levelsForVariants(rows.flatMap((r) => (r.variantId == null ? [] : [r.variantId])));
  const items = rows.map(({ total: _total, ...r }) => ({
    ...r,
    levels: (r.variantId == null ? [] : (levels.get(r.variantId) ?? [])).filter(
      (l) => locationId == null || l.locationId === locationId,
    ),
  }));

  // Past the last page there is no row to read the count from, and nothing more to page to.
  return NextResponse.json({ items, page, limit, total: rows[0]?.total ?? (page === 1 ? 0 : null) });
});
