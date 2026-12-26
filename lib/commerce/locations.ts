import { eq, sql } from "drizzle-orm";
import { locations, type DbHandle } from "../db";

/**
 * Which locations a sale takes its units from (D108).
 *
 * The default when it has them all, or else another that does, so an order leaves
 * from one place whenever it can. Only when none has enough is it taken from
 * several, the default first. Units nobody has, on a variant sold past zero, are
 * owed by the default.
 */
export function takeFrom(
  levels: { locationId: number; free: number }[],
  quantity: number,
  defaultId: number,
): { locationId: number; quantity: number }[] {
  const stocked = levels
    .filter((l) => l.free > 0)
    .sort((a, b) => Number(b.locationId === defaultId) - Number(a.locationId === defaultId) || b.free - a.free || a.locationId - b.locationId);
  const one = stocked.find((l) => l.free >= quantity);
  if (one) return [{ locationId: one.locationId, quantity }];

  const taken = new Map<number, number>();
  let left = quantity;
  for (const l of stocked) {
    if (left === 0) break;
    const units = Math.min(left, l.free);
    taken.set(l.locationId, units);
    left -= units;
  }
  if (left > 0) taken.set(defaultId, (taken.get(defaultId) ?? 0) + left);
  return [...taken].map(([locationId, units]) => ({ locationId, quantity: units }));
}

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
