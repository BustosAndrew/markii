import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { locations, type DbHandle, type StockPart } from "../db";

/** A removed location keeps its row and its stock history (D154), and is offered and picked nowhere. */
export const inUse = isNull(locations.archivedAt);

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
): StockPart[] {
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
        .where(and(eq(locations.siteId, siteId), inUse))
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

/**
 * Units `skip` to `skip + count` of what left from several places, in order (D155).
 *
 * A sale's lines share out one hold with it, and a line's refunds share out the
 * line, each going on from where the last one stopped, so every unit goes back
 * once, to where it came from.
 */
export function unitsBetween(parts: StockPart[], skip: number, count: number): StockPart[] {
  const out: StockPart[] = [];
  let at = 0;
  for (const part of parts) {
    const from = Math.max(skip, at);
    at += part.quantity;
    const units = Math.min(at, skip + count) - from;
    if (units > 0) out.push({ locationId: part.locationId, quantity: units });
  }
  return out;
}

/** What an order line records of where its units left from. `stockFrom` only when that was several places. */
export function recordedStock(parts: StockPart[]): { locationId: number | null; stockFrom: StockPart[] | null } {
  const most = parts.reduce<StockPart | null>((best, p) => (best && best.quantity >= p.quantity ? best : p), null);
  return { locationId: most?.locationId ?? null, stockFrom: parts.length > 1 ? parts : null };
}

/**
 * Where units go when they come back, `skip` of the line having come back before.
 * Lines from before D155 know only one place.
 */
export function returnsTo(
  sold: { locationId?: number | null; stockFrom?: StockPart[] | null },
  skip: number,
  count: number,
): StockPart[] {
  const parts = unitsBetween(sold.stockFrom ?? [], skip, count);
  const left = count - parts.reduce((n, p) => n + p.quantity, 0);
  if (left > 0 && sold.locationId != null) parts.push({ locationId: sold.locationId, quantity: left });
  return parts;
}

/**
 * Where stock belonging to each location goes now: to itself, or to the store's
 * default once it has been removed (D154). One that no longer exists is left out.
 *
 * The lock keeps a location from being removed until the caller has written there.
 */
export async function locationsNow(tx: DbHandle, ids: number[]): Promise<Map<number, number>> {
  const now = new Map<number, number>();
  if (ids.length === 0) return now;
  const rows = await tx
    .select({ id: locations.id, siteId: locations.siteId, archivedAt: locations.archivedAt })
    .from(locations)
    .where(inArray(locations.id, [...new Set(ids)]))
    .orderBy(locations.id)
    .for("key share");
  for (const row of rows) now.set(row.id, row.archivedAt ? await ensureLocation(tx, row.siteId) : row.id);
  return now;
}
