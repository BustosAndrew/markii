import { count, eq, inArray } from "drizzle-orm";
import { db, organizations, products, sites } from "../db";

/**
 * Which currencies a store sells in (D122).
 *
 * A store has no currency of its own: each product has one, and a cart takes the
 * currency of its first item. So an amount the merchant types that is not a
 * product's price, a delivery rate or a fixed discount, has to say which currency
 * it is in. Without that, 500 was $5.00 for one customer and ¥500 for the next.
 */

/** `sold` in one list, the store's main currency first. Never empty. Migration 0083 filled old rows by the same rule. */
export function currenciesInOrder(sold: { currency: string; count: number }[], orgCurrency: string): string[] {
  const own = orgCurrency.toUpperCase();
  const counts = new Map<string, number>();
  for (const s of sold) counts.set(s.currency.toUpperCase(), (counts.get(s.currency.toUpperCase()) ?? 0) + s.count);
  if (counts.size === 0) return [own];
  return [...counts]
    .sort(([a, m], [b, n]) => Number(b === own) - Number(a === own) || n - m || (a < b ? -1 : 1))
    .map(([currency]) => currency);
}

/** For each store, what its products are priced in, or its organization's currency while it has none. */
export async function storeCurrencies(siteIds: number[], conn: Pick<typeof db, "select"> = db): Promise<Map<number, string[]>> {
  if (siteIds.length === 0) return new Map();
  const stores = await conn
    .select({ id: sites.id, currency: organizations.currency })
    .from(sites)
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(inArray(sites.id, siteIds));
  const sold = await conn
    .select({ siteId: products.siteId, currency: products.currency, count: count() })
    .from(products)
    .where(inArray(products.siteId, siteIds))
    .groupBy(products.siteId, products.currency);
  return new Map(stores.map((s) => [s.id, currenciesInOrder(sold.filter((p) => p.siteId === s.id), s.currency)]));
}

/** What an amount is in when nobody says. */
export async function mainCurrency(siteId: number, conn?: Pick<typeof db, "select">): Promise<string> {
  return (await storeCurrencies([siteId], conn)).get(siteId)![0];
}
