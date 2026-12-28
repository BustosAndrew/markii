import { and, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import { shopperConflict } from "../api";
import {
  checkoutSessions,
  db,
  inventoryLedger,
  inventoryReservations,
  locations,
  products,
  variants,
  type DbHandle,
} from "../db";
import { countedUnits, soldVariants, type SoldLine } from "./add-ons";
import { unitsInOpenCheckouts } from "./held-stock";
import { inUse, locationsNow, takeFrom } from "./locations";
import { offered } from "./offered";

/**
 * Inventory reservation for in-flight checkouts (§18.4).
 *
 * `docs/BACKEND.md` §4 names the hazard exactly: "Concurrent checkout of the
 * last unit is a real race — solve it with a database transaction or
 * constraint, not an application-level read-then-write." So every decision here
 * is made inside one transaction, and the level is read **after** taking a row
 * lock on the variant. Two checkouts racing for one unit serialise on that lock;
 * the second sees the first's committed stock and is refused.
 *
 * Movements are still recorded in `inventory_ledger` — reserve appends
 * `+committedDelta`, release appends its inverse, and a completed sale converts
 * the hold into an actual `-availableDelta`. The ledger remains the answer to
 * "why is this number 3?"; `inventory_reservations` only tracks which session
 * holds what, so release and expiry are indexed lookups rather than a replay.
 */

/** How long stock is held for an unpaid checkout. */
export const RESERVATION_TTL_MS = 15 * 60 * 1000;

type ReservationRequest = { variantId: number; quantity: number };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * What a variant has free at each location, read under the caller's lock.
 * Committed stock is not free, until its checkout expires.
 */
export async function lockedLevels(tx: DbHandle, variantId: number): Promise<{ locationId: number; free: number }[]> {
  const rows = await tx.execute<{ location_id: number; free: string }>(sql`
    select l.location_id, sum(l.available_delta - l.committed_delta) + coalesce((
      select sum(stale.quantity) from inventory_reservations stale
      where stale.variant_id = ${variantId} and stale.location_id = l.location_id
        and stale.status = 'held' and stale.expires_at <= now()
    ), 0) as free
    from inventory_ledger l
    where l.variant_id = ${variantId}
    group by l.location_id`);
  return [...rows].map((r) => ({ locationId: Number(r.location_id), free: Number(r.free) }));
}

/**
 * The store's default stock location, or its first. Reservations need somewhere
 * to sit, so a variant-backed product on a store with no location cannot be
 * sold — which callers must discover *before* taking money, not after.
 */
export async function locationForVariant(variantId: number, tx: Tx | typeof db = db) {
  const [row] = await tx
    .select({ id: locations.id })
    .from(locations)
    .innerJoin(products, eq(products.siteId, locations.siteId))
    .innerJoin(variants, eq(variants.productId, products.id))
    .where(and(eq(variants.id, variantId), inUse))
    .orderBy(sql`${locations.isDefault} desc`, locations.id)
    .limit(1);
  return row?.id ?? null;
}

/**
 * Holds stock for a checkout session, or refuses the whole thing.
 *
 * **All or nothing.** A partial reservation would authorize a payment for items
 * the merchant cannot ship. Because it runs in one transaction, a refusal
 * leaves no holds behind.
 *
 * **A product with no variants is held too** (D78), by the checkout itself: see
 * `checkCountedStock`. Insert the session, lines included, before calling this.
 *
 * `paid`: the money has already arrived (a one-shot USDC sale), so a product with
 * no variants is not refused. The payment cannot be sent back.
 */
export async function reserveForSession(
  tx: Tx,
  session: { id: string; cartId: number; expiresAt: Date },
  lines: SoldLine[],
  { paid = false }: { paid?: boolean } = {},
): Promise<void> {
  const { id: sessionId, expiresAt } = session;
  const requests = reservationsFor(lines);

  // Deterministic order across concurrent checkouts. Two sessions holding two
  // variants in opposite orders would deadlock; ascending id makes that
  // impossible rather than unlikely.
  const ordered = [...requests].sort((a, b) => a.variantId - b.variantId);

  for (const req of ordered) {
    /**
     * The lock, and the reason this is not a read-then-write. `FOR UPDATE` on
     * the variant row serialises every checkout touching it, so the level read
     * on the next line cannot be stale by the time the hold is written.
     */
    const [locked] = await tx
      .select({ id: variants.id, policy: variants.inventoryPolicy, title: variants.title, productId: variants.productId, archivedAt: variants.archivedAt })
      .from(variants)
      .where(eq(variants.id, req.variantId))
      .limit(1)
      .for("update");
    // Its option can be removed between pricing the cart and here.
    if (!locked || locked.archivedAt) throw shopperConflict("variantGone", { variant: req.variantId });
    // Nothing is counted (D61), so there is nothing to hold and no location to hold it at.
    const [product] = await tx.select({ counted: products.trackStock }).from(products).where(eq(products.id, locked.productId)).limit(1);
    if (product?.counted === false) continue;

    const levels = await lockedLevels(tx, req.variantId);
    const free = levels.reduce((n, l) => n + l.free, 0);
    // `continue` is a merchant's explicit choice to oversell, so it is honoured.
    if (locked.policy === "deny" && free < req.quantity) {
      throw shopperConflict("onlyLeft", {
        available: Math.max(free, 0),
        product: locked.title,
        requested: req.quantity,
      });
    }

    const defaultId = await locationForVariant(req.variantId, tx);
    if (defaultId == null) {
      throw shopperConflict("noStockLocation", { product: locked.title });
    }

    const taken = takeFrom(levels, req.quantity, defaultId);
    await tx.insert(inventoryReservations).values(
      taken.map((t) => ({ checkoutSessionId: sessionId, variantId: req.variantId, ...t, expiresAt })),
    );
    await tx.insert(inventoryLedger).values(
      taken.map((t) => ({
        variantId: req.variantId,
        locationId: t.locationId,
        committedDelta: t.quantity,
        reason: `reserved for checkout ${sessionId}`,
        actorType: "system" as const,
      })),
    );
  }

  if (!paid) await checkCountedStock(tx, session.cartId, lines);
}

/**
 * Refuses a checkout whose products sold without a variant are not all free.
 *
 * Nothing is written: the open checkout is the hold. The lock is what makes that
 * safe. Of two checkouts after one unit, the second waits here until the first
 * has committed, and then sees it. Completing a sale updates the same row, so it
 * waits too. Always after the variants, as completion does, so the two cannot
 * deadlock.
 */
async function checkCountedStock(tx: Tx, cartId: number, lines: SoldLine[]): Promise<void> {
  const units = countedUnits(lines);
  if (units.size === 0) return;
  const rows = await tx
    .select({ id: products.id, name: products.name, stock: products.stock })
    .from(products)
    .where(
      and(
        inArray(products.id, [...units.keys()]),
        eq(products.trackStock, true),
        // One with variants keeps its stock on them, and its own number is stale.
        notExists(tx.select({ one: sql`1` }).from(variants).where(and(eq(variants.productId, products.id), offered))),
      ),
    )
    .orderBy(products.id)
    .for("no key update");
  const held = await unitsInOpenCheckouts(tx, rows.map((p) => p.id), cartId);
  for (const p of rows) {
    const requested = units.get(p.id)!;
    const available = Math.max(0, p.stock - (held.get(p.id) ?? 0));
    if (available < requested) throw shopperConflict("onlyLeft", { available, product: p.name, requested });
  }
}

/**
 * Gives held stock back — on expiry, failure, or abandonment.
 *
 * Idempotent by construction: only `held` rows are touched, and they are marked
 * in the same statement that reads them. A retried webhook cannot release twice
 * and hand the merchant free stock.
 */
export async function releaseForSession(tx: Tx, sessionId: string, reason: string): Promise<number> {
  const held = await tx
    .update(inventoryReservations)
    .set({ status: "released", resolvedAt: new Date() })
    .where(
      and(
        eq(inventoryReservations.checkoutSessionId, sessionId),
        eq(inventoryReservations.status, "held"),
      ),
    )
    .returning();

  for (const r of held) {
    await tx.insert(inventoryLedger).values({
      variantId: r.variantId,
      locationId: r.locationId,
      committedDelta: -r.quantity,
      reason: `released: ${reason}`,
      actorType: "system",
    });
  }
  return held.length;
}

/**
 * Turns a hold into a sale: the stock stops being reserved and actually leaves.
 *
 * One ledger row carries both halves — `-committed` and `-available` — so the
 * two can never be applied separately by a partial failure.
 *
 * **A hold already given back still sells.** A card declined and then retried, or
 * USDC sent to a checkout the shopper has since reopened, completes a session
 * whose hold was released. The goods are paid for, so the stock leaves all the
 * same; only the `-committed` half is absent, because the release wrote it.
 * Skipping those left a paid order that never reduced stock.
 */
export async function consumeForSession(tx: Tx, sessionId: string): Promise<number> {
  const held = await tx
    .update(inventoryReservations)
    .set({ status: "consumed", resolvedAt: new Date() })
    .where(
      and(
        eq(inventoryReservations.checkoutSessionId, sessionId),
        eq(inventoryReservations.status, "held"),
      ),
    )
    .returning();

  /** A hold can outlive its location, when that was removed after the hold ran out (D154). */
  const now = await locationsNow(tx, held.map((r) => r.locationId));
  for (const r of held) {
    const soldFrom = now.get(r.locationId) ?? r.locationId;
    const sale = { variantId: r.variantId, reason: `sold via checkout ${sessionId}`, actorType: "system" as const };
    await tx.insert(inventoryLedger).values(
      soldFrom === r.locationId
        ? [{ ...sale, locationId: r.locationId, availableDelta: -r.quantity, committedDelta: -r.quantity }]
        : [
            { ...sale, locationId: soldFrom, availableDelta: -r.quantity, committedDelta: 0 },
            { ...sale, locationId: r.locationId, availableDelta: 0, committedDelta: -r.quantity },
          ],
    );
  }

  const released = await tx
    .update(inventoryReservations)
    .set({ status: "consumed", resolvedAt: new Date() })
    .where(
      and(
        eq(inventoryReservations.checkoutSessionId, sessionId),
        eq(inventoryReservations.status, "released"),
      ),
    )
    .returning();
  const releasedNow = await locationsNow(tx, released.map((r) => r.locationId));
  for (const r of released) {
    await tx.insert(inventoryLedger).values({
      variantId: r.variantId,
      locationId: releasedNow.get(r.locationId) ?? r.locationId,
      availableDelta: -r.quantity,
      reason: `sold via checkout ${sessionId} after its hold was released`,
      actorType: "system",
    });
  }
  return held.length + released.length;
}

/**
 * What a checkout reserves in the ledger: each variant its lines sell, their
 * add-ons' included.
 */
function reservationsFor(lines: SoldLine[]): ReservationRequest[] {
  const rows = soldVariants(lines);

  const merged = new Map<number, number>();
  for (const r of rows) {
    if (r.variantId == null) continue;
    merged.set(r.variantId, (merged.get(r.variantId) ?? 0) + r.quantity);
  }
  return [...merged].map(([variantId, quantity]) => ({ variantId, quantity }));
}

/**
 * Gives back in the ledger what expired checkouts held, 100 at a time. Run when a
 * checkout opens and hourly (`/api/cron/payments`).
 *
 * Only bookkeeping: every count of what can be sold already ignores an expired
 * hold (`held-stock.ts`). This is what corrects "committed" in the dashboard.
 */
export async function sweepExpiredReservations(now = new Date()): Promise<number> {
  const stale = await db
    .select({ id: inventoryReservations.checkoutSessionId })
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.status, "held"),
        lt(inventoryReservations.expiresAt, now),
      ),
    )
    .limit(100);
  if (stale.length === 0) return 0;

  const sessionIds = [...new Set(stale.map((s) => s.id))];
  return db.transaction(async (tx) => {
    let released = 0;
    for (const id of sessionIds) released += await releaseForSession(tx, id, "checkout expired");
    await tx
      .update(checkoutSessions)
      .set({ status: "expired" })
      .where(
        and(
          inArray(checkoutSessions.id, sessionIds),
          inArray(checkoutSessions.status, ["requires_payment", "processing"]),
        ),
      );
    return released;
  });
}
