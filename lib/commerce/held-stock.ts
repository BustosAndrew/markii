import { sql, type SQL } from "drizzle-orm";
import type { DbHandle } from "../db";

/**
 * What open checkouts hold, as every stock count reads it (D78).
 *
 * **A hold ends when its fifteen minutes do, not when something clears it.** The
 * ledger is only corrected by a sweep (`sweepExpiredReservations`), and the sweep
 * ran only when a checkout opened. With the last one held by an abandoned
 * checkout, every later shopper was refused before reaching that point, so it
 * stayed sold out. Counting by the clock, a late sweep costs nothing.
 */

const VARIANT_ID = sql.raw('"variants"."id"');
const LEDGER_VARIANT_ID = sql.raw('"inventory_ledger"."variant_id"');

/**
 * Units the ledger still counts as held for checkouts that have expired. Add it
 * to `available - committed`, **in the same statement**: a sweep committing
 * between two would be counted twice.
 *
 * `of` is a variant's id, or the table the query is grouped by. The table is named
 * here in full because Drizzle drops it from a column in a one-table select, and
 * inside this subquery the bare name would match the wrong table.
 */
export function expiredHolds(of: number | "variants" | "ledger"): SQL<string> {
  const id = of === "variants" ? VARIANT_ID : of === "ledger" ? LEDGER_VARIANT_ID : sql`${of}`;
  return sql<string>`coalesce((
    select sum(stale.quantity) from inventory_reservations stale
    where stale.variant_id = ${id} and stale.status = 'held' and stale.expires_at <= now()
  ), 0)`;
}

/** Units of each variant one cart's own open checkout holds. For a query grouped by `variants`. */
export function heldByCart(cartId: number): SQL<string> {
  return sql<string>`coalesce((
    select sum(mine.quantity) from inventory_reservations mine
    join checkout_sessions own on own.id = mine.checkout_session_id
    where own.cart_id = ${cartId} and mine.variant_id = ${VARIANT_ID}
      and mine.status = 'held' and mine.expires_at > now()
  ), 0)`;
}

/**
 * Units of products **sold without a variant** that open checkouts are buying,
 * add-ons included. Read from the checkouts themselves, whose frozen lines
 * already say what they will take: there is no second record to fall out of step,
 * and a checkout that is paid, fails, is replaced or expires stops counting by itself.
 *
 * One checkout per cart, its newest. A USDC checkout that was replaced can still
 * be paid, so it stays open, and one basket must not hold its stock twice.
 *
 * `exceptCartId`'s own checkout does not count against it.
 */
export async function unitsInOpenCheckouts(
  handle: DbHandle,
  productIds: number[],
  exceptCartId?: number,
): Promise<Map<number, number>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const list = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const rows = await handle.execute<{ product_id: number; units: string }>(sql`
    with open_checkouts as (
      select distinct on (cart_id) line_snapshot
      from checkout_sessions
      where status in ('requires_payment', 'processing') and expires_at > now()
        and site_id in (select site_id from products where id in (${list}))
        ${exceptCartId === undefined ? sql`` : sql`and cart_id <> ${exceptCartId}`}
      order by cart_id, created_at desc
    )
    select sold.product_id, sum(sold.units) as units
    from open_checkouts
    cross join lateral jsonb_array_elements(line_snapshot) as line
    cross join lateral (
      select (line->>'productId')::int, (line->>'quantity')::int where line->>'variantId' is null
      union all
      select (add_on->>'productId')::int, (line->>'quantity')::int
      from jsonb_array_elements(case when jsonb_typeof(line->'addOns') = 'array' then line->'addOns' else '[]'::jsonb end) as add_on
      where add_on->>'variantId' is null
    ) as sold(product_id, units)
    where sold.product_id in (${list})
    group by sold.product_id`);
  return new Map([...rows].map((r) => [Number(r.product_id), Number(r.units)]));
}
