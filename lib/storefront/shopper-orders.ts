import "server-only";

import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import { db, fulfillments, orderLines, orders, type Order, type OrderLine } from "../db";
import { getShopperUser } from "../auth/shopper";

/** What a signed-in shopper sees of their own orders (§18.3, D72). */

export const ORDERS_PER_PAGE = 20;

/**
 * The orders that are this shopper's at this store.
 *
 * Bought while signed in, or as a guest with the same address. The address is
 * the one **they proved is theirs** to Supabase, never the one on the customer
 * record, which a merchant can edit. A guest order's receipt, download links
 * included, went to that same inbox, so this shows nobody anything new.
 *
 * The two kinds are looked up apart and joined by id. Written as one `or` with a
 * page limit, Postgres walks every order on the platform by date instead of using
 * either index.
 */
async function theirs(siteId: number, customerId: number) {
  const user = await getShopperUser();
  const proven = user?.email_confirmed_at ? user.email?.toLowerCase() : undefined;
  const signedIn = db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.siteId, siteId), eq(orders.customerId, customerId)));
  const asGuest = (email: string) =>
    db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.siteId, siteId), isNull(orders.customerId), sql`lower(${orders.email}) = ${email}`));
  return and(
    eq(orders.siteId, siteId),
    // An unpaid or failed attempt is not an order to them.
    inArray(orders.status, ["success", "cancel"]),
    inArray(orders.id, proven ? unionAll(signedIn, asGuest(proven)) : signedIn),
  );
}

export async function shopperOrders(siteId: number, customerId: number, page: number): Promise<{ orders: Order[]; more: boolean }> {
  const rows = await db
    .select()
    .from(orders)
    .where(await theirs(siteId, customerId))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(ORDERS_PER_PAGE + 1)
    .offset((page - 1) * ORDERS_PER_PAGE);
  return { orders: rows.slice(0, ORDERS_PER_PAGE), more: rows.length > ORDERS_PER_PAGE };
}

export type ShopperOrder = {
  order: Order;
  lines: OrderLine[];
  shipments: { id: number; carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; createdAt: Date }[];
};

/** One of their orders, or null for anyone else's, exactly as for one that does not exist. */
export async function shopperOrder(siteId: number, customerId: number, orderNumber: number): Promise<ShopperOrder | null> {
  const [order] = await db.select().from(orders).where(and(await theirs(siteId, customerId), eq(orders.number, orderNumber))).limit(1);
  if (!order) return null;
  const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, order.id)).orderBy(asc(orderLines.id));
  const shipments = await db
    .select({
      id: fulfillments.id,
      carrier: fulfillments.carrier,
      trackingNumber: fulfillments.trackingNumber,
      trackingUrl: fulfillments.trackingUrl,
      createdAt: fulfillments.createdAt,
    })
    .from(fulfillments)
    .where(and(eq(fulfillments.orderId, order.id), ne(fulfillments.status, "cancelled")))
    .orderBy(asc(fulfillments.id));
  return { order, lines, shipments };
}
