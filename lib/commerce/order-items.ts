import "server-only";

import { eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import { db, orderLines, orders, products } from "../db";

/**
 * What an order holds, for lists and files that show one row per order.
 *
 * `orders.productId` and `orders.quantity` are from before orders had lines, and
 * name only the first item. **Anything that asks what was bought asks here.**
 */

/** Orders with this product on them: as a line, as an add-on, or on an old order that has no lines. */
export function orderIdsWithProduct(productId: number) {
  return unionAll(
    db.select({ id: orderLines.orderId }).from(orderLines).where(eq(orderLines.productId, productId)),
    // From the product's own store only: add-ons have no index to look one up by.
    db
      .select({ id: orderLines.orderId })
      .from(products)
      .innerJoin(orders, eq(orders.siteId, products.siteId))
      .innerJoin(orderLines, eq(orderLines.orderId, orders.id))
      .where(sql`${products.id} = ${productId} and ${orderLines.addOns} @> ${JSON.stringify([{ productId }])}::jsonb`),
    db.select({ id: orders.id }).from(orders).where(eq(orders.productId, productId)),
  );
}

/** Narrows a query over `orders` to those with an item, add-on or SKU matching. `like` has its own `%`. */
export function hasItemLike(like: string): SQL {
  return sql`exists (select 1 from ${orderLines} where ${orderLines.orderId} = ${orders.id} and ${or(
    ilike(orderLines.title, like),
    ilike(orderLines.sku, like),
    sql`exists (select 1 from jsonb_array_elements(${orderLines.addOns}) a where a ->> 'name' ilike ${like})`,
  )})`;
}

type Item = { title: string; quantity: number; addOns: { name: string }[] };

/** Every item in one cell: "Mug — Blue x 2; Poster + Frame". One item alone leaves its count to the quantity column. */
export function describeItems(items: Item[]): string {
  return items
    .map((i) => [i.title, ...i.addOns.map((a) => a.name)].join(" + ") + (items.length > 1 && i.quantity > 1 ? ` x ${i.quantity}` : ""))
    .join("; ");
}

/** What each order sold. An order from before there were lines is not in the answer. */
export async function itemsByOrder(orderIds: number[]): Promise<Map<number, { text: string; units: number }>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ orderId: orderLines.orderId, title: orderLines.title, quantity: orderLines.quantity, addOns: orderLines.addOns })
    .from(orderLines)
    .where(inArray(orderLines.orderId, orderIds))
    .orderBy(orderLines.id);
  return new Map(
    [...Map.groupBy(rows, (r) => r.orderId)].map(([id, items]) => [
      id,
      { text: describeItems(items), units: items.reduce((n, i) => n + i.quantity, 0) },
    ]),
  );
}
