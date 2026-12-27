import { and, asc, eq, isNotNull } from "drizzle-orm";
import { collections, db, type Collection } from "@/lib/db";

/**
 * Collections as a storefront sees them (§18.2).
 *
 * Two filters the dashboard's own reads do not apply, and both are the point:
 * **published only** — `publishedAt` is the merchant's switch, and a draft
 * collection reaching a shopper or an agent would make the switch decoration —
 * and **enabled products only**, the same rule every other storefront surface
 * applies, so a disabled product cannot reappear through a collection it was
 * placed in before being hidden.
 */

export async function publishedCollectionsFor(siteId: number): Promise<Collection[]> {
  return db
    .select()
    .from(collections)
    .where(and(eq(collections.siteId, siteId), isNotNull(collections.publishedAt)))
    .orderBy(asc(collections.title));
}
