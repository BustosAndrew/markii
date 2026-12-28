import "server-only";

import { sql } from "drizzle-orm";
import { requestPreview } from "../builder/preview";
import { db, shopEvents } from "../db";
import { searchTerm, TERMS_PER_DAY } from "./search-terms";

/**
 * Writes what the sales analytics count (D161). None of these throws: a store that
 * cannot count a cart must still sell it.
 */

/** Once per cart for each kind, however many products it gets or times it is taken to checkout. */
export async function recordShopEvent(
  kind: "cart" | "checkout",
  cart: { id: number; siteId: number; source: string | null },
): Promise<void> {
  try {
    await db.insert(shopEvents).values({ siteId: cart.siteId, kind, cartId: cart.id, source: cart.source }).onConflictDoNothing();
  } catch (e) {
    console.error(`[analytics] could not count a ${kind}`, e);
  }
}

/** One search of a store and how many products it found. Only the first page of results is a search. */
export async function recordSearch(siteId: number, query: string, found: number): Promise<void> {
  const term = searchTerm(query);
  if (!term) return;
  try {
    if (await requestPreview()) return;
    await db.execute(sql`
      insert into search_terms (site_id, day, term, searches, found, last_at)
      select ${siteId}, (now() at time zone 'UTC')::date, ${term}, 1, ${found}, now()
      where exists (select 1 from search_terms where site_id = ${siteId} and day = (now() at time zone 'UTC')::date and term = ${term})
         or (select count(*) from search_terms where site_id = ${siteId} and day = (now() at time zone 'UTC')::date) < ${TERMS_PER_DAY}
      on conflict (site_id, day, term)
        do update set searches = search_terms.searches + 1, found = excluded.found, last_at = excluded.last_at`);
  } catch (e) {
    console.error("[analytics] could not count a search", e);
  }
}
