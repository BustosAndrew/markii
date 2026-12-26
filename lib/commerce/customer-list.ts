import { and, count, eq, gte, ilike, inArray, lte, or, type SQL } from "drizzle-orm";
import { customers, db, orders, type DbHandle } from "../db";
import { siteScope } from "../tenancy";
import { saleSums } from "./sales";

/** What the customer list and its export share (§18.3), so the file holds what the screen shows. */

export type CustomerFilters = {
  siteId?: number;
  /** Matches email, first name or last name. */
  q?: string;
  acceptsMarketing?: boolean;
  /** When the record was made: "First seen" on the screen. */
  from?: Date;
  to?: Date;
};

export function customerListFilters(orgId: string, f: CustomerFilters): SQL {
  const conds: SQL[] = [siteScope(orgId, customers.siteId)];
  if (f.siteId != null) conds.push(eq(customers.siteId, f.siteId));
  if (f.q) {
    const like = `%${f.q}%`;
    conds.push(or(ilike(customers.email, like), ilike(customers.firstName, like), ilike(customers.lastName, like))!);
  }
  if (f.acceptsMarketing !== undefined) conds.push(eq(customers.acceptsMarketing, f.acceptsMarketing));
  if (f.from) conds.push(gte(customers.createdAt, f.from));
  if (f.to) conds.push(lte(customers.createdAt, f.to));
  return and(...conds)!;
}

export type CustomerOrders = { ordersCount: number; spent: { currency: string; minor: number }[] };

/**
 * Each customer's completed orders, and what they spent, after refunds, in each
 * currency. An x402 order counts as an order and not as money (`./sales`).
 */
export async function ordersByCustomer(ids: number[], handle: DbHandle = db): Promise<Map<number, CustomerOrders>> {
  const out = new Map<number, CustomerOrders>();
  if (ids.length === 0) return out;
  const rows = await handle
    .select({
      customerId: orders.customerId,
      currency: orders.currency,
      c: count(),
      ...saleSums,
    })
    .from(orders)
    .where(and(inArray(orders.customerId, ids), eq(orders.status, "success")))
    .groupBy(orders.customerId, orders.currency)
    .orderBy(orders.currency);
  for (const r of rows) {
    const cur = out.get(r.customerId!) ?? { ordersCount: 0, spent: [] };
    cur.ordersCount += Number(r.c);
    if (Number(r.saleCount) > 0) cur.spent.push({ currency: r.currency, minor: Number(r.grossMinor) - Number(r.refundedMinor) });
    out.set(r.customerId!, cur);
  }
  return out;
}

/** The same, as the API reports it. `totalSpentMinor` adds currencies together, so show `spent`. */
export function customerTotals(bought: CustomerOrders = { ordersCount: 0, spent: [] }) {
  return { ...bought, totalSpentMinor: bought.spent.reduce((sum, s) => sum + s.minor, 0) };
}
