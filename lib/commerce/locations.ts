import { eq, sql } from "drizzle-orm";
import { locations, type DbHandle } from "../db";

/**
 * The store's default stock location, made if it has none (D104).
 *
 * Every store is opened with one. This also covers a store opened some other way
 * (an import, a script), so a product given options can always be stocked and sold.
 */
export async function ensureLocation(handle: DbHandle, siteId: number): Promise<number> {
  const find = async () =>
    (
      await handle
        .select({ id: locations.id })
        .from(locations)
        .where(eq(locations.siteId, siteId))
        .orderBy(sql`${locations.isDefault} desc`, locations.id)
        .limit(1)
    )[0]?.id;

  const existing = await find();
  if (existing !== undefined) return existing;
  // Two at once: the unique index lets one in, and the other reads it back.
  const [made] = await handle
    .insert(locations)
    .values({ siteId, name: "Main", isDefault: true })
    .onConflictDoNothing()
    .returning({ id: locations.id });
  return made?.id ?? (await find())!;
}
