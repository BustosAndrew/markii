import { and, count, eq, sql, type SQL } from "drizzle-orm";
import { db, orders, type Order } from "../db";

/**
 * What a merchant has sold (D83). Every total shown to a merchant is built from
 * the expressions here, so two screens cannot disagree about one order:
 *
 * - **One amount per currency.** Two currencies have no sum.
 * - **Net is after refunds.**
 * - **x402 is never in it.** It settles on a test network (`lib/x402.ts`), so its
 *   orders are counted apart and their amounts are not money anyone received.
 *   Moving x402 to a real network needs the network stored on each order first:
 *   the test orders made before that day must never turn into sales.
 */
const TEST_RAIL: Order["provider"] = "x402";

export const isTestOrder = sql<boolean>`${orders.provider} = ${sql.raw(`'${TEST_RAIL}'`)}`;
/** A completed order that somebody really paid for. Pending and failed ones are not money. */
const isSale = sql`${orders.status} = 'success' and not ${isTestOrder}`;

/** Sums to go in a query grouped by `orders.currency`. */
export const saleSums = {
  saleCount: sql<string>`count(*) filter (where ${isSale})`,
  grossMinor: sql<string>`coalesce(sum(${orders.amountCents}) filter (where ${isSale}), 0)`,
  refundedMinor: sql<string>`coalesce(sum(${orders.refundedMinor}) filter (where ${isSale}), 0)`,
};

/**
 * Units sold of each product at a store, less those refunded, to join as `sold`
 * (`sold.product_id`, `sold.units`). An add-on counts as the product it is.
 *
 * Added up once for the store. Asked product by product, it would read every order
 * again for each. A membership that renews makes no order, so it has none here.
 */
export const unitsSold = (siteId: number) => sql`(
  select part.product_id, sum(line.quantity - line.quantity_refunded) as units
  from ${orders}
  join order_lines line on line.order_id = ${orders.id}
  cross join lateral (
    select line.product_id
    union all
    select (add_on->>'productId')::int
    from jsonb_array_elements(case when jsonb_typeof(line.add_ons) = 'array' then line.add_ons else '[]'::jsonb end) as add_on
  ) as part(product_id)
  where ${orders.siteId} = ${siteId} and ${isSale}
  group by part.product_id
) as sold`;

export type SalesTotal = {
  currency: string;
  orderCount: number;
  grossMinor: number;
  refundedMinor: number;
  /** Gross less refunds: the figure to show. */
  netMinor: number;
};
export type Sales = {
  /** One per currency, the most orders first. Empty when nothing has sold. */
  sales: SalesTotal[];
  orderCount: number;
  /** Completed x402 orders, which are in none of the figures above. */
  testOrderCount: number;
};

const none = (): Sales => ({ sales: [], orderCount: 0, testOrderCount: 0 });

/** Completed orders matching `where`, altogether and for each store. */
export async function salesTotals(where: SQL | undefined): Promise<Sales & { bySite: Map<number, Sales> }> {
  const rows = await db
    .select({ siteId: orders.siteId, currency: orders.currency, completed: count(), ...saleSums })
    .from(orders)
    .where(and(where, eq(orders.status, "success")))
    .groupBy(orders.siteId, orders.currency);

  const all = none();
  const bySite = new Map<number, Sales>();
  const add = (to: Sales, r: (typeof rows)[number]) => {
    const n = Number(r.saleCount);
    to.testOrderCount += Number(r.completed) - n;
    if (n === 0) return;
    let total = to.sales.find((s) => s.currency === r.currency);
    if (!total) {
      total = { currency: r.currency, orderCount: 0, grossMinor: 0, refundedMinor: 0, netMinor: 0 };
      to.sales.push(total);
    }
    to.orderCount += n;
    total.orderCount += n;
    total.grossMinor += Number(r.grossMinor);
    total.refundedMinor += Number(r.refundedMinor);
    total.netMinor = total.grossMinor - total.refundedMinor;
  };
  for (const r of rows) {
    add(all, r);
    if (r.siteId === null) continue;
    if (!bySite.has(r.siteId)) bySite.set(r.siteId, none());
    add(bySite.get(r.siteId)!, r);
  }
  for (const s of [all, ...bySite.values()]) {
    s.sales.sort((a, b) => b.orderCount - a.orderCount || a.currency.localeCompare(b.currency));
  }
  return { ...all, bySite };
}

export const salesOf = (bySite: Map<number, Sales>, siteId: number): Sales => bySite.get(siteId) ?? none();
