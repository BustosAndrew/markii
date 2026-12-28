import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { badRequest, conflict, notFound } from "../../api";
import { inUse } from "../../commerce/locations";
import { offered } from "../../commerce/offered";
import { lockedLevels } from "../../commerce/reservations";
import { inventoryLedger, inventoryReservations, locations, products, sites, variants, type StockPart } from "../../db";
import { ownSites, siteScope } from "../../tenancy";
import { patchInverse } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * Inventory actions (§18.1).
 *
 * Stock is an **append-only ledger**, never a mutable integer. Every adjustment
 * appends a row; the level is the sum. That is what makes stock reconcilable
 * against a physical count, auditable after the fact, and reversible — the
 * inverse of an adjustment is just another adjustment.
 */

/** One of the caller's locations that has not been removed. It cannot be, until this action is over. */
async function ownedLocation(ctx: ActionContext, locationId: number, lock: "key share" | "update" = "key share") {
  if (!ctx.actor.orgId) throw notFound("Location");
  const [location] = await ctx.db
    .select({ id: locations.id, siteId: locations.siteId, name: locations.name, isDefault: locations.isDefault })
    .from(locations)
    .innerJoin(sites, eq(sites.id, locations.siteId))
    .where(and(eq(locations.id, locationId), ownSites(ctx.actor.orgId), inUse))
    .limit(1)
    .for(lock, { of: locations });
  if (!location) throw notFound("Location");
  return location;
}

/** Two locations called the same cannot be told apart where one is picked. */
async function assertNameFree(ctx: ActionContext, siteId: number, name: string, except = 0) {
  const [same] = await ctx.db
    .select({ id: locations.id })
    .from(locations)
    .where(and(eq(locations.siteId, siteId), inUse, ne(locations.id, except), sql`lower(${locations.name}) = lower(${name})`))
    .limit(1);
  if (same) throw conflict(`This store already has a location called "${name}".`);
}

/**
 * Runs an action that locks stock a checkout may be locking too. It gives up long
 * before Postgres would look for a deadlock and pick which of the two to stop:
 * that could be somebody's payment.
 */
async function givingWayToCheckouts<T>(ctx: ActionContext, work: () => Promise<T>): Promise<T> {
  await ctx.db.execute(sql`set local lock_timeout = '500ms'`);
  try {
    return await work();
  } catch (e) {
    const code = [e, (e as { cause?: unknown }).cause].map((x) => (x as { code?: unknown } | undefined)?.code);
    if (code.includes("55P03")) throw conflict("Someone is checking out with some of this stock right now. Try again in a moment.");
    throw e;
  }
}

async function ownedVariantAndLocation(
  ctx: ActionContext,
  variantId: number,
  locationId: number,
) {
  if (!ctx.actor.orgId) throw notFound("Variant");

  const [variant] = await ctx.db
    .select({ id: variants.id, siteId: products.siteId, policy: variants.inventoryPolicy })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(variants.id, variantId), siteScope(ctx.actor.orgId, products.siteId)))
    .limit(1);
  if (!variant) throw notFound("Variant");

  const location = await ownedLocation(ctx, locationId);

  // Stock lives at a location belonging to the same store as the product.
  if (location.siteId !== variant.siteId) {
    throw badRequest("Location belongs to a different store than the variant");
  }
  return { variant, location };
}

/** Current level for a variant at a location: the sum of its ledger. */
export async function levelFor(ctx: ActionContext, variantId: number, locationId: number) {
  const [row] = await ctx.db
    .select({
      available: sql<string>`coalesce(sum(${inventoryLedger.availableDelta}), 0)`,
      committed: sql<string>`coalesce(sum(${inventoryLedger.committedDelta}), 0)`,
    })
    .from(inventoryLedger)
    .where(
      and(eq(inventoryLedger.variantId, variantId), eq(inventoryLedger.locationId, locationId)),
    );
  return { available: Number(row?.available ?? 0), committed: Number(row?.committed ?? 0) };
}

export const adjustInventory = defineAction({
  id: "inventory.adjust",
  description:
    "Append a stock adjustment for a variant at a location. Positive delta receives stock, " +
    "negative removes it. Never overwrites a total — the level is the sum of all adjustments, " +
    "so mistakes are corrected by appending the inverse rather than editing history.",
  input: z.object({
    variantId: z.number().int().positive(),
    locationId: z.number().int().positive(),
    delta: z.number().int().refine((n) => n !== 0, "delta must not be zero"),
    reason: z.string().min(1).max(200),
  }),
  permission: "catalog.write",
  riskTier: "low",
  /** The inverse entry is a plain adjustment, so undo needs no special path. */
  undoable: true,
  inverse: (recorded) => {
    const original = recorded.input as
      | { variantId?: number; locationId?: number; delta?: number; reason?: string }
      | null;
    if (!original?.variantId || !original.locationId || !original.delta) return null;
    return {
      actionId: "inventory.adjust",
      input: {
        variantId: original.variantId,
        locationId: original.locationId,
        delta: -original.delta,
        reason: `Undo: ${original.reason ?? "adjustment"}`.slice(0, 200),
      },
      /**
       * **Never a conflict.** The level is the sum of an append-only ledger, so
       * the opposite entry is the right correction whatever else has been sold
       * or received since. Comparing the level against what this adjustment left
       * behind would refuse to undo a mistake the moment anyone bought anything
       * — which is exactly when a merchant reaches for undo.
       */
      conflictCheck: "none" as const,
    };
  },
  async run(input, ctx) {
    const { variant } = await ownedVariantAndLocation(ctx, input.variantId, input.locationId);
    const before = await levelFor(ctx, input.variantId, input.locationId);
    const after = before.available + input.delta;

    /**
     * `deny` means "do not sell past zero", so a manual adjustment must not push
     * on-hand stock negative either. `continue` is an explicit choice to oversell
     * and is left alone.
     */
    if (after < 0 && variant.policy === "deny") {
      throw badRequest(
        `Adjustment would leave ${after} in stock; this variant's policy is "deny". ` +
          `Set inventoryPolicy to "continue" to allow negative stock.`,
      );
    }

    await ctx.db.insert(inventoryLedger).values({
      variantId: input.variantId,
      locationId: input.locationId,
      availableDelta: input.delta,
      reason: input.reason,
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
    });

    ctx.recordDiff({
      entity: "inventoryLevel",
      entityId: `${input.variantId}@${input.locationId}`,
      path: "available",
      before: before.available,
      after,
    });

    return {
      variantId: input.variantId,
      locationId: input.locationId,
      available: after,
      committed: before.committed,
    };
  },
});

const locationName = z.string().trim().min(1).max(120);

export const createLocation = defineAction({
  id: "inventory.createLocation",
  description: "Create a stock-holding location for a store.",
  input: z.object({
    siteId: z.number().int().positive(),
    name: locationName,
    isDefault: z.boolean().default(false),
  }),
  permission: "catalog.write",
  riskTier: "low",
  undoable: false,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Site");
    const [site] = await ctx.db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(ctx.actor.orgId)))
      .limit(1);
    if (!site) throw notFound("Site");

    await assertNameFree(ctx, input.siteId, input.name);
    // Exactly one default per store, so a checkout never has to guess. The first is it.
    const [other] = await ctx.db.select({ id: locations.id }).from(locations).where(and(eq(locations.siteId, input.siteId), inUse)).limit(1);
    const isDefault = input.isDefault || !other;
    if (isDefault) {
      await ctx.db
        .update(locations)
        .set({ isDefault: false })
        .where(eq(locations.siteId, input.siteId));
    }

    const [row] = await ctx.db
      .insert(locations)
      .values({ siteId: input.siteId, name: input.name, isDefault })
      .returning();

    ctx.recordDiff({
      entity: "location",
      entityId: String(row.id),
      path: "name",
      before: null,
      after: row.name,
    });
    return row;
  },
});

export const renameLocation = defineAction({
  id: "inventory.renameLocation",
  description: "Rename a store's stock location. Shoppers never see the name.",
  input: z.object({ locationId: z.number().int().positive(), name: locationName }).strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  inverse: patchInverse({ actionId: "inventory.renameLocation", idField: "locationId" }),
  async run(input, ctx) {
    const location = await ownedLocation(ctx, input.locationId);
    if (location.name !== input.name) {
      await assertNameFree(ctx, location.siteId, input.name, location.id);
      await ctx.db.update(locations).set({ name: input.name }).where(eq(locations.id, location.id));
      ctx.recordDiff({ entity: "location", entityId: String(location.id), path: "name", before: location.name, after: input.name });
    }
    return { ...location, name: input.name };
  },
});

export const setDefaultLocation = defineAction({
  id: "inventory.setDefaultLocation",
  description:
    "Make a location its store's default: sales are taken from it first, and stock goes to it unless another is picked. " +
    "Moves no stock.",
  input: z.object({ locationId: z.number().int().positive() }).strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  inverse: (recorded) => {
    const before = recorded.diff.find((d) => d.path === "defaultLocationId")?.before;
    return typeof before === "number" ? { actionId: "inventory.setDefaultLocation", input: { locationId: before } } : null;
  },
  async run(input, ctx) {
    const location = await ownedLocation(ctx, input.locationId);
    if (!location.isDefault) {
      const [old] = await ctx.db
        .update(locations)
        .set({ isDefault: false })
        .where(and(eq(locations.siteId, location.siteId), locations.isDefault))
        .returning({ id: locations.id });
      await ctx.db.update(locations).set({ isDefault: true }).where(eq(locations.id, location.id));
      ctx.recordDiff({ entity: "site", entityId: String(location.siteId), path: "defaultLocationId", before: old?.id ?? null, after: location.id });
    }
    return { ...location, isDefault: true };
  },
});

export const moveStock = defineAction({
  id: "inventory.moveStock",
  description:
    "Move units of one or more variants from one of a store's locations to another. The total does not change. Only units " +
    "that are there and not held by a checkout in progress can be moved.",
  input: z
    .object({
      fromLocationId: z.number().int().positive(),
      toLocationId: z.number().int().positive(),
      items: z
        .array(z.object({ variantId: z.number().int().positive(), quantity: z.number().int().positive() }).strict())
        .min(1)
        .max(200),
    })
    .strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  inverse: (recorded) => {
    const { fromLocationId, toLocationId, items } = (recorded.input ?? {}) as Record<string, unknown>;
    if (!fromLocationId || !toLocationId || !items) return null;
    return {
      actionId: "inventory.moveStock",
      input: { fromLocationId: toLocationId, toLocationId: fromLocationId, items },
      /** As for `inventory.adjust`: right whatever has sold since, and refused when too few are left to move. */
      conflictCheck: "none" as const,
    };
  },
  async run(input, ctx) {
    if (input.fromLocationId === input.toLocationId) throw badRequest("Choose two different locations.");
    if (!ctx.actor.orgId) throw notFound("Location");
    const units = new Map<number, number>();
    for (const i of input.items) units.set(i.variantId, (units.get(i.variantId) ?? 0) + i.quantity);

    const orgId = ctx.actor.orgId;
    return givingWayToCheckouts(ctx, async () => {
      // Variants before locations, and by id, which is the order a checkout locks them in.
      const found = await ctx.db
        .select({ id: variants.id, title: variants.title, siteId: products.siteId })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .where(and(inArray(variants.id, [...units.keys()]), offered, siteScope(orgId, products.siteId)))
        .orderBy(variants.id)
        .for("update", { of: variants });
      if (found.length !== units.size) throw notFound("Variant");
      const from = await ownedLocation(ctx, input.fromLocationId);
      const to = await ownedLocation(ctx, input.toLocationId);
      if (from.siteId !== to.siteId || found.some((v) => v.siteId !== from.siteId)) {
        throw badRequest("Stock can only be moved between locations of the store that sells it.");
      }

      const reason = `moved from ${from.name} to ${to.name}`;
      for (const v of found) {
        const quantity = units.get(v.id)!;
        const levels = await lockedLevels(ctx.db, v.id);
        const free = Math.max(0, levels.find((l) => l.locationId === from.id)?.free ?? 0);
        if (free < quantity) {
          throw conflict(`Only ${free} of ${v.title} can be moved from ${from.name}. Units in a checkout in progress stay where they are.`, {
            variantId: v.id,
            available: free,
          });
        }
        const before = [await levelFor(ctx, v.id, from.id), await levelFor(ctx, v.id, to.id)];
        await writeMove(ctx, v.id, { from: from.id, to: to.id, quantity, reason });
        for (const [i, at] of [from, to].entries()) {
          const was = before[i].available;
          ctx.recordDiff({
            entity: "inventoryLevel",
            entityId: `${v.id}@${at.id}`,
            path: "available",
            before: was,
            after: i === 0 ? was - quantity : was + quantity,
          });
        }
      }
      return { fromLocationId: from.id, toLocationId: to.id, moved: [...units].map(([variantId, quantity]) => ({ variantId, quantity })) };
    });
  },
});

export const removeLocation = defineAction({
  id: "inventory.removeLocation",
  description:
    "Remove a location from a store. Stock still there is moved to `moveStockToLocationId`, which is required when there is " +
    "any. Its stock history is kept. The default location cannot be removed: make another the default first.",
  input: z
    .object({
      locationId: z.number().int().positive(),
      moveStockToLocationId: z.number().int().positive().optional(),
    })
    .strict(),
  permission: "catalog.write",
  riskTier: "medium",
  /** Which units were at it is not in the record once they have been mixed with the others. */
  undoable: false,
  async run(input, ctx) {
    if (input.moveStockToLocationId === input.locationId) throw badRequest("Choose another location for the stock.");
    return givingWayToCheckouts(ctx, async () => {
      // Whose it is first: the locks below must not be taken on another store's stock.
      const { id } = await ownedLocation(ctx, input.locationId);
      await ctx.db
        .select({ id: variants.id })
        .from(variants)
        .where(inArray(variants.id, ctx.db.select({ id: inventoryLedger.variantId }).from(inventoryLedger).where(eq(inventoryLedger.locationId, id))))
        .orderBy(variants.id)
        .for("update");
      const location = await ownedLocation(ctx, id, "update");
      if (location.isDefault) throw conflict("This is the store's default location. Make another one the default first.");
      const to = input.moveStockToLocationId === undefined ? null : await ownedLocation(ctx, input.moveStockToLocationId);
      if (to && to.siteId !== location.siteId) throw badRequest("Choose another location of the same store for the stock.");

      const [held] = await ctx.db
        .select({ units: sql<number>`coalesce(sum(${inventoryReservations.quantity}), 0)::int` })
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.locationId, id),
            eq(inventoryReservations.status, "held"),
            gt(inventoryReservations.expiresAt, sql`now()`),
          ),
        );
      if (held.units > 0) {
        throw conflict(
          `A checkout in progress is holding ${held.units} ${held.units === 1 ? "unit" : "units"} from ${location.name}. Try again in 15 minutes.`,
          { held: held.units },
        );
      }

      const here = await ctx.db
        .select({ variantId: inventoryLedger.variantId, units: sql<number>`sum(${inventoryLedger.availableDelta})::int` })
        .from(inventoryLedger)
        .where(eq(inventoryLedger.locationId, id))
        .groupBy(inventoryLedger.variantId)
        .having(sql`sum(${inventoryLedger.availableDelta}) <> 0`);
      const units = here.reduce((n, l) => n + l.units, 0);
      if (here.length > 0 && !to) {
        throw conflict(`There is still stock at ${location.name}. Choose the location to move it to.`, { units, variants: here.length });
      }
      if (to) {
        for (const l of here) {
          await writeMove(ctx, l.variantId, { from: id, to: to.id, quantity: l.units, reason: `moved to ${to.name} when ${location.name} was removed` });
        }
      }

      await ctx.db.update(locations).set({ archivedAt: new Date() }).where(eq(locations.id, id));
      ctx.recordDiff({ entity: "location", entityId: String(id), path: "name", before: location.name, after: null });
      if (to && here.length > 0) {
        ctx.recordDiff({ entity: "location", entityId: String(id), path: "stockMovedTo", before: null, after: `${to.name} (${units})` });
      }
      return { id, name: location.name, unitsMoved: to ? units : 0, movedToLocationId: here.length > 0 ? (to?.id ?? null) : null };
    });
  },
});

async function writeMove(
  ctx: ActionContext,
  variantId: number,
  { from, to, quantity, reason }: { from: number; to: number; quantity: number; reason: string },
) {
  const parts: StockPart[] = [{ locationId: from, quantity: -quantity }, { locationId: to, quantity }];
  await ctx.db.insert(inventoryLedger).values(
    parts.map((p) => ({
      variantId,
      locationId: p.locationId,
      availableDelta: p.quantity,
      reason,
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
    })),
  );
}
