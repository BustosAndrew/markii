import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { MAX_AMOUNT_MINOR, chargeStep } from "@markii/renderer/money";
import { ApiError, badRequest, conflict, notFound } from "../../api";
import { availableKeys, keysPromised } from "../../commerce/licence-keys";
import {
  categories,
  digitalAssets,
  inventoryLedger,
  licenceKeys,
  productDigitalAssets,
  products,
  productOptions,
  sites,
  variants,
  type Category,
  type Product,
  type Variant,
} from "../../db";
import { assertTiersOnSite, newAddress, uniqueCategorySlug, uniqueProductSlug } from "../../queries";
import { ownSites, siteScope } from "../../tenancy";
import { categoryCreateSchema, categoryUpdateSchema, productCreateSchema, productUpdateSchema } from "../../validation";
import { assertOwnPictures } from "../../builder/pictures";
import { stockNeverCounted } from "../../commerce/live-stock";
import { ensureLocation } from "../../commerce/locations";
import { assertChargeable } from "../../commerce/chargeable";
import { mainCurrency } from "../../commerce/store-currency";
import { offered } from "../../commerce/offered";
import { optionKey, planMatrix, type OptionSpec } from "../../commerce/variants";
import { movedPathDiffs, redirectMovedPath } from "../../storefront/redirect-moves";
import { patchInverse } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * Catalog actions (§18.1).
 *
 * These are the **first mutations defined through the registry**, which is the
 * whole reason `docs/BACKEND.md` §1 pulled the primitive forward out of Phase D:
 * written as plain route handlers they would all need rewriting later, and the
 * agent and the UI would drift apart in the meantime.
 */

/** Every action re-checks tenancy itself. An action is callable from HTTP, an agent, MCP, or CI. */
async function ownedProduct(ctx: ActionContext, productId: number, lock = false) {
  if (!ctx.actor.orgId) throw notFound("Product");
  const query = ctx.db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), siteScope(ctx.actor.orgId, products.siteId)))
    .limit(1);
  const [row] = await (lock ? query.for("no key update") : query);
  if (!row) throw notFound("Product");
  return row;
}

const optionSchema = z.object({
  name: z.string().min(1).max(60),
  position: z.number().int().min(0).default(0),
  values: z.array(z.string().min(1).max(120)).min(1).max(100),
});

/** What a stock count can hold. */
const MAX_OPENING_STOCK = 2_000_000_000;

/**
 * Starting values for variants **created by this call**, matched on their
 * option values. Kept variants are never changed by it, so re-running an
 * option edit cannot overwrite prices a merchant has since set.
 *
 * Exists for imports (§5): a Shopify product with twelve variants arrives
 * as one audited invocation rather than one plus twelve `updateVariant`s,
 * which would bury the audit log under a 1,000-product migration.
 */
const initialValuesSchema = z
  .array(
    z.object({
      optionValues: z.record(z.string(), z.string().min(1).max(120)),
      priceMinor: z.number().int().nonnegative().optional(),
      compareAtMinor: z.number().int().nonnegative().nullish(),
      sku: z.string().max(120).nullish(),
      barcode: z.string().max(120).nullish(),
      requiresShipping: z.boolean().nullish(),
      weightGrams: z.number().int().nonnegative().nullish(),
      /** Units on hand to start with, at the store's default location. Left out: none. */
      stock: z.number().int().nonnegative().max(MAX_OPENING_STOCK).nullish(),
    }),
  )
  .max(250)
  .optional();

export const setProductOptions = defineAction({
  id: "catalog.setProductOptions",
  description:
    "Replace a product's option axes (e.g. Size, Color) and regenerate its variant matrix. " +
    "Existing variants that still match a valid combination keep their price, SKU, and stock; adding an option " +
    "puts them at its first value, and renaming one keeps them. Combinations that no longer exist are taken off " +
    "sale and listed in `removed`: past orders keep them, and putting the option back brings them back as they " +
    "were. With no options left the product is sold as itself again, at its variants' lowest price and with " +
    "their stock added together. `initialValues` sets price, compare-at price, SKU, barcode, weight, whether it ships and " +
    "opening stock on variants this call creates; it never touches a variant that already existed.",
  input: z.object({
    productId: z.number().int().positive(),
    options: z.array(optionSchema).max(3),
    /** Default price for newly created variants, in minor units (D31). */
    defaultPriceMinor: z.number().int().nonnegative().optional(),
    initialValues: initialValuesSchema,
  }),
  permission: "catalog.write",
  /** Bulk edit across a product's variants — a human should see the diff first. */
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    const product = await ownedProduct(ctx, input.productId);
    assertChargeable(product.currency, input.defaultPriceMinor, ...(input.initialValues ?? []).flatMap((v) => [v.priceMinor, v.compareAtMinor]));

    // Duplicate option names would make `optionValues` ambiguous.
    const names = input.options.map((o) => o.name.trim());
    if (new Set(names).size !== names.length) {
      throw badRequest("Option names must be unique");
    }
    for (const option of input.options) {
      const values = option.values.map((v) => v.trim());
      if (new Set(values).size !== values.length) {
        throw badRequest(`Option "${option.name}" has duplicate values`);
      }
    }

    const specs: OptionSpec[] = input.options.map((o, i) => ({
      name: o.name.trim(),
      position: o.position || i,
      values: o.values.map((v) => v.trim()),
    }));

    const previous = await ctx.db.select().from(productOptions).where(eq(productOptions.productId, product.id));
    // Locked in the order checkout locks them, so none is sold while it comes off sale.
    const existing = await ctx.db
      .select()
      .from(variants)
      .where(eq(variants.productId, product.id))
      .orderBy(asc(variants.id))
      .for("update");

    const plan = planMatrix(specs, existing, previous);
    const locationId = specs.length > 0 ? await ensureLocation(ctx.db, product.siteId) : null;

    await ctx.db.delete(productOptions).where(eq(productOptions.productId, product.id));
    if (specs.length > 0) {
      await ctx.db.insert(productOptions).values(
        specs.map((s) => ({
          productId: product.id,
          name: s.name,
          position: s.position,
          values: s.values,
        })),
      );
    }

    for (const k of plan.keep) {
      await ctx.db
        .update(variants)
        .set({ title: k.title, optionValues: k.optionValues, position: k.position, archivedAt: null, updatedAt: new Date() })
        .where(eq(variants.id, k.id));
      const was = existing.find((v) => v.id === k.id)!;
      if (k.restored || optionKey(was.optionValues) !== optionKey(k.optionValues)) {
        ctx.recordDiff({
          entity: "variant",
          entityId: String(k.id),
          path: k.restored ? "restored" : "optionValues",
          before: k.restored ? null : was.optionValues,
          after: k.optionValues,
        });
      }
    }
    const restored = plan.keep.filter((k) => k.restored);
    const soldAsItself = !existing.some((v) => !v.archivedAt);
    const stockCleared =
      soldAsItself && restored.length > 0 ? await clearStaleStock(ctx, product, restored.map((k) => k.id)) : false;

    const price = input.defaultPriceMinor ?? product.priceCents;
    const initial = new Map((input.initialValues ?? []).map((v) => [optionKey(v.optionValues), v]));
    const created = plan.create.length
      ? await ctx.db
          .insert(variants)
          .values(
            plan.create.map((c) => {
              const init = initial.get(optionKey(c.optionValues));
              return {
                productId: product.id,
                title: c.title,
                optionValues: c.optionValues,
                priceMinor: init?.priceMinor ?? price,
                // On sale as the product was, unless this call gives another price.
                compareAtMinor: init || input.defaultPriceMinor !== undefined ? (init?.compareAtMinor ?? null) : product.compareAtMinor,
                sku: init?.sku ?? null,
                barcode: init?.barcode ?? null,
                position: c.position,
                // An untaxed product stays untaxed when it gains options.
                taxable: product.taxable,
                requiresShipping: init?.requiresShipping ?? product.requiresShipping ?? true,
                weightGrams: init?.weightGrams ?? product.weightGrams,
              };
            }),
          )
          .returning()
      : [];
    /** Created combinations no initial value described — e.g. a grid cell the source store never sold. */
    const withoutInitialValues = initial.size
      ? created.filter((c) => !initial.has(optionKey(c.optionValues))).length
      : 0;

    for (const c of created) {
      ctx.recordDiff({
        entity: "variant",
        entityId: String(c.id),
        path: "optionValues",
        before: null,
        after: c.optionValues,
        isNew: true,
      });
    }

    const opening = created.flatMap((c) => {
      const stock = initial.get(optionKey(c.optionValues))?.stock ?? 0;
      return stock > 0 ? [{ variantId: c.id, stock }] : [];
    });
    if (opening.length > 0 && locationId !== null) {
      await ctx.db.insert(inventoryLedger).values(
        opening.map((o) => ({
          variantId: o.variantId,
          locationId,
          availableDelta: o.stock,
          reason: "opening stock",
          actorType: ctx.actor.type,
          actorId: ctx.actor.id,
        })),
      );
      for (const o of opening) {
        ctx.recordDiff({ entity: "inventoryLevel", entityId: `${o.variantId}@${locationId}`, path: "available", before: 0, after: o.stock, isNew: true });
      }
    }

    if (plan.removed.length > 0) {
      await ctx.db
        .update(variants)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(inArray(variants.id, plan.removed.map((v) => v.id)));
      for (const v of plan.removed) {
        ctx.recordDiff({ entity: "variant", entityId: String(v.id), path: "removed", before: v.optionValues, after: null });
      }
      if (plan.keep.length + created.length === 0) await sellAsItself(ctx, product, plan.removed);
    }

    return {
      productId: product.id,
      created: created.length,
      withoutInitialValues,
      kept: plan.keep.length,
      /** Off sale from now on. Past orders keep them. */
      removed: plan.removed.map((v) => ({ id: v.id, title: v.title })),
      /** Back on sale, because the option they had was put back. */
      restored: restored.map((k) => ({ id: k.id, title: k.title })),
      /** Their old stock counts were out of date, so they are back at 0. */
      stockCleared,
    };
  },
});

/** What variants have on hand, and how much of it open checkouts are buying. */
async function onHand(ctx: ActionContext, variantIds: number[]): Promise<{ total: number; held: number }> {
  const ids = sql.join(variantIds.map((id) => sql`${id}`), sql`, `);
  const [row] = await ctx.db.execute<{ total: string; held: string }>(sql`
    select
      (select coalesce(sum(l.available_delta), 0) from inventory_ledger l where l.variant_id in (${ids})) as total,
      (select coalesce(sum(r.quantity), 0) from inventory_reservations r
        where r.variant_id in (${ids}) and r.status = 'held' and r.expires_at > now()) as held`);
  return { total: Number(row.total), held: Number(row.held) };
}

/**
 * The last option is gone, so the product's own fields are what it is sold by
 * again, and they are whatever they were before it had variants. They take what
 * the store was selling it with: the lowest price, which is the one it showed,
 * and the stock added together, less what open checkouts are already buying.
 */
async function sellAsItself(ctx: ActionContext, product: Product, removed: Variant[]): Promise<void> {
  const { total, held } = await onHand(ctx, removed.map((v) => v.id));
  const weights = removed.flatMap((v) => (v.weightGrams === null ? [] : [v.weightGrams]));
  const cheapest = removed.reduce((a, b) => (b.priceMinor < a.priceMinor ? b : a));
  const next = {
    priceCents: cheapest.priceMinor,
    compareAtMinor: cheapest.compareAtMinor,
    stock: Math.max(0, total - held),
    taxable: removed.some((v) => v.taxable),
    requiresShipping: removed.some((v) => v.requiresShipping),
    weightGrams: weights.length > 0 ? Math.max(...weights) : null,
  };
  for (const [path, after] of Object.entries(next)) {
    const before = product[path as keyof typeof next];
    if (before !== after) ctx.recordDiff({ entity: "product", entityId: String(product.id), path, before, after });
  }
  await ctx.db.update(products).set({ ...next, updatedAt: new Date() }).where(eq(products.id, product.id));
}

/**
 * Variants brought back after the product was sold without options. Their stock
 * went to the product then, so if it is no longer all there, some was sold and
 * nobody can say of which: they start at 0, never at units already sold.
 */
async function clearStaleStock(ctx: ActionContext, product: Product, variantIds: number[]): Promise<boolean> {
  const [now] = await ctx.db.select({ stock: products.stock }).from(products).where(eq(products.id, product.id)).for("no key update");
  const { total } = await onHand(ctx, variantIds);
  if (total <= now.stock) return false;
  const levels = await ctx.db
    .select({
      variantId: inventoryLedger.variantId,
      locationId: inventoryLedger.locationId,
      available: sql<string>`sum(${inventoryLedger.availableDelta})`,
    })
    .from(inventoryLedger)
    .where(inArray(inventoryLedger.variantId, variantIds))
    .groupBy(inventoryLedger.variantId, inventoryLedger.locationId);
  const stale = levels.filter((l) => Number(l.available) !== 0);
  await ctx.db.insert(inventoryLedger).values(
    stale.map((l) => ({
      variantId: l.variantId,
      locationId: l.locationId,
      availableDelta: -Number(l.available),
      reason: "cleared: sold without options since",
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
    })),
  );
  return true;
}

export const updateVariant = defineAction({
  id: "catalog.updateVariant",
  description:
    "Update one variant's price, SKU, barcode, weight, whether it is shipped, tax settings, or inventory policy. " +
    "Money is in minor units of the store's currency.",
  input: z.object({
    variantId: z.number().int().positive(),
    sku: z.string().max(120).nullish(),
    barcode: z.string().max(120).nullish(),
    priceMinor: z.number().int().nonnegative().optional(),
    compareAtMinor: z.number().int().nonnegative().nullish(),
    costMinor: z.number().int().nonnegative().max(MAX_AMOUNT_MINOR).nullish(),
    weightGrams: z.number().int().nonnegative().nullish(),
    requiresShipping: z.boolean().optional(),
    taxable: z.boolean().optional(),
    taxCode: z.string().max(60).nullish(),
    inventoryPolicy: z.enum(["deny", "continue"]).optional(),
  }),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  /** Every changed field is recorded with its previous value, so undo is a replay. */
  inverse: patchInverse({ actionId: "catalog.updateVariant", idField: "variantId" }),
  async run({ variantId, ...patch }, ctx) {
    if (!ctx.actor.orgId) throw notFound("Variant");

    const [existing] = await ctx.db
      .select({ variant: variants, currency: products.currency })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(variants.id, variantId), siteScope(ctx.actor.orgId, products.siteId)))
      .limit(1);
    if (!existing) throw notFound("Variant");
    assertChargeable(existing.currency, patch.priceMinor, patch.compareAtMinor);

    const changes = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (changes.length === 0) throw badRequest("No changes supplied");

    for (const [key, after] of changes) {
      ctx.recordDiff({
        entity: "variant",
        entityId: String(variantId),
        path: key,
        before: (existing.variant as Record<string, unknown>)[key] ?? null,
        after: after ?? null,
      });
    }

    const [row] = await ctx.db
      .update(variants)
      .set({ ...Object.fromEntries(changes), updatedAt: new Date() })
      .where(eq(variants.id, variantId))
      .returning();

    return row;
  },
});

/**
 * Whether two field values are the same, structurally. Arrays and objects
 * arrive as fresh values on every call, so `!==` would report an unchanged
 * image list as changed and fill the diff — and the proposal a merchant
 * approves — with edits that are not edits.
 */
function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Refuses suggestions and add-ons that are not this store's own products, and
 * add-ons priced in another currency (D124, D126).
 *
 * The ids were stored unchecked, and reading the product back showed whatever
 * they named: another merchant's product, its price and whether it is on sale.
 * One that is not yours and one that does not exist get the same answer.
 *
 * `keep` is what the product already lists. A form sends that back whole, so one
 * that has since moved store must not stop it saving. **One in another currency
 * does**, listed before or not (D128): the product cannot be sold with it.
 */
async function assertRelatedProducts(
  ctx: ActionContext,
  store: { siteId: number; currency: string },
  input: { suggestedProductIds?: number[]; addOns?: { productId: number }[] },
  keep?: Pick<Product, "suggestedProductIds" | "addOns">,
): Promise<void> {
  const suggested = (input.suggestedProductIds ?? []).filter((id) => !keep?.suggestedProductIds.includes(id));
  const addOns = (input.addOns ?? []).map((a) => a.productId);
  const ids = [...new Set([...suggested, ...addOns])];
  if (ids.length === 0) return;
  const rows = await ctx.db
    .select({ id: products.id, name: products.name, currency: products.currency })
    .from(products)
    .where(and(inArray(products.id, ids), eq(products.siteId, store.siteId)));
  const added = [...suggested, ...addOns.filter((id) => !keep?.addOns.some((a) => a.productId === id))];
  const missing = [...new Set(added)].filter((id) => !rows.some((r) => r.id === id));
  if (missing.length > 0) throw badRequest(`Not a product in this store: ${missing.join(", ")}.`);
  const other = rows.filter((r) => addOns.includes(r.id) && r.currency !== store.currency);
  if (other.length > 0) {
    throw badRequest(
      `This product is priced in ${store.currency}, and ${other.length === 1 ? "this add-on is" : "these add-ons are"} not: ` +
        `${other.map((r) => `"${r.name}" (${r.currency})`).join(", ")}. ${ONE_CURRENCY} ` +
        "Remove the add-on, or price both in the same currency.",
      { addOnCurrency: other.map((r) => ({ productId: r.id, currency: r.currency })) },
    );
  }
}

/** Why two currencies cannot be sold together (D128). Said to the merchant, so in full. */
const ONE_CURRENCY =
  "A product and its add-ons are paid for together, a payment is in one currency, and Markii does not convert prices.";

/** The other side of the same rule: a product keeps its currency while others in another one sell it as an add-on (D128). */
async function assertAddOnCurrencyFree(ctx: ActionContext, product: Product, currency: string): Promise<void> {
  const sellers = await ctx.db
    .select({ id: products.id, name: products.name, currency: products.currency })
    .from(products)
    .where(
      and(
        eq(products.siteId, product.siteId),
        ne(products.id, product.id),
        ne(products.currency, currency),
        sql`${products.addOns} @> ${JSON.stringify([{ productId: product.id }])}::jsonb`,
      ),
    )
    .orderBy(products.id)
    .limit(5);
  if (sellers.length === 0) return;
  throw conflict(
    `"${product.name}" cannot be priced in ${currency}, because it is an add-on of ` +
      `${sellers.map((r) => `"${r.name}" (${r.currency})`).join(", ")}. ${ONE_CURRENCY} Remove it from those add-ons first.`,
  );
}

export const updateProduct = defineAction({
  id: "catalog.updateProduct",
  description:
    "Update a product's fields: name, description, price (priceCents, minor units of the store's " +
    "currency), SKU, brand, gtin (barcode number), condition, compareAtMinor (the regular price while on sale) and stock (both only " +
    "without variants, which have catalog.updateVariant and inventory.adjust), " +
    "trackStock (false: no stock is counted, variants included, so it never sells out), showStock (false: shoppers are not told how many are left), " +
    "requiresShipping (true: shoppers must give an address a shipping zone covers, and pay its " +
    "rate) and weightGrams (both only without variants), images, category, slug, enabled, suggested products, add-ons, and " +
    "membership tiers. Only the fields supplied change. siteId moves it to another of the " +
    "organization's stores, clearing its category unless one there is given. A slug change leaves a redirect from the old /p/ address unless " +
    "redirectOldLink is false. A product and its add-ons must be priced in one currency. " +
    "Use catalog.updateVariant for a variant's own price or SKU.",
  input: productUpdateSchema.extend({
    productId: z.number().int().positive(),
    /** A slug change within the store leaves a redirect from the old `/p/` address (default). */
    redirectOldLink: z.boolean().optional(),
  }),
  permission: "catalog.write",
  /**
   * `medium`, not `high`, although price is among the fields. `high` would make
   * every API-token caller of `PATCH /api/products/:id` — which now delegates
   * here — answer `HUMAN_APPROVAL_REQUIRED`, breaking integrations that sync a
   * catalog, and `catalog.updateVariant` already changes a variant's price at
   * `low`. An agent cannot apply this either way: the catalog agent only ever
   * dry-runs it, and a person runs the approved proposal.
   */
  riskTier: "medium",
  undoable: true,
  /**
   * The previous value of every changed field, replayed. A move between stores
   * records `siteId`, `categoryId` and `slug` together, so the replay moves it
   * back with all three.
   */
  /** `redirect` diffs record the old link's redirect; they are not product fields to replay. */
  inverse: patchInverse({ actionId: "catalog.updateProduct", idField: "productId", ignore: ["redirect"] }),
  async run({ productId, redirectOldLink, stockWas, ...input }, ctx) {
    // Locked when it sets stock, so no sale can land between reading the number and replacing it.
    const product = await ownedProduct(ctx, productId, input.stock !== undefined);
    const orgId = ctx.actor.orgId!;

    /**
     * A new count is typed against the one on the screen. If something sold
     * meanwhile, saving it would put those units back on sale (D157).
     */
    if (input.stock !== undefined && stockWas !== undefined && stockWas !== product.stock && input.stock !== product.stock) {
      throw conflict(
        `Stock changed from ${stockWas} to ${product.stock} while you were editing. Nothing was saved. Check the number, then save again.`,
        { reason: "stock_changed", stock: product.stock },
      );
    }

    /**
     * Once a product has variants its stock is theirs, in the ledger, and the
     * product's own counter is read by nothing — so changing it would "save" a
     * number no shopper, checkout or listing ever sees. Refused rather than
     * accepted; the same value is let through, because a form that saves every
     * field sends it back unchanged. Tax and delivery work the same way: each variant has its own.
     */
    const changesStock = input.stock !== undefined && input.stock !== product.stock;
    const changesRegularPrice = input.compareAtMinor !== undefined && (input.compareAtMinor ?? null) !== product.compareAtMinor;
    const changesTax = input.taxable !== undefined && input.taxable !== product.taxable;
    const changesDelivery =
      (input.requiresShipping !== undefined && input.requiresShipping !== product.requiresShipping) ||
      (input.weightGrams !== undefined && input.weightGrams !== product.weightGrams);
    if (changesStock || changesTax || changesDelivery || changesRegularPrice) {
      const [hasVariant] = await ctx.db.select({ id: variants.id }).from(variants).where(and(eq(variants.productId, product.id), offered)).limit(1);
      if (hasVariant) {
        throw conflict(
          changesStock
            ? "This product's stock is tracked per variant. Adjust each variant's stock with inventory.adjust instead."
            : changesDelivery
              ? "Delivery and weight are set on each of this product's variants. Change them with catalog.updateVariant instead."
              : changesRegularPrice
              ? "The regular price is set on each of this product's variants. Change it with catalog.updateVariant instead."
              : "Tax is set on each of this product's variants. Change it with catalog.updateVariant instead.",
        );
      }
    }

    const siteChanged = input.siteId != null && input.siteId !== product.siteId;
    const targetSiteId = input.siteId ?? product.siteId;
    await assertOwnPictures(ctx, product.siteId, product.images, input.images ?? []);
    if (siteChanged) {
      // Org-scoped: without `ownSites` this reassigns a product into another
      // tenant's store — a cross-tenant *write*, not merely a read leak.
      const [site] = await ctx.db
        .select({ id: sites.id })
        .from(sites)
        .where(and(eq(sites.id, targetSiteId), ownSites(orgId)))
        .limit(1);
      if (!site) throw notFound("Target site");
    }

    // Reassigning the store clears the category unless a valid one on the
    // target store is sent along.
    const categoryId = siteChanged
      ? (input.categoryId ?? null)
      : input.categoryId !== undefined
        ? input.categoryId
        : product.categoryId;
    if (categoryId != null) {
      const [cat] = await ctx.db
        .select({ id: categories.id, siteId: categories.siteId })
        .from(categories)
        .where(and(eq(categories.id, categoryId), siteScope(orgId, categories.siteId)))
        .limit(1);
      if (!cat) throw notFound("Category");
      if (cat.siteId !== targetSiteId) throw badRequest("category belongs to a different site");
    }

    /**
     * Checked against the **target** store, so moving a product between stores
     * cannot smuggle a tier from the old one along with it.
     */
    await assertTiersOnSite(orgId, targetSiteId, [
      input.requiresTierId !== undefined ? input.requiresTierId : product.requiresTierId,
      input.grantsTierId !== undefined ? input.grantsTierId : product.grantsTierId,
    ], ctx.db);

    const currency = input.currency?.toUpperCase() ?? product.currency;
    const newCurrency = !siteChanged && currency !== product.currency;
    if (input.priceCents !== undefined || input.compareAtMinor !== undefined || currency !== product.currency) {
      const regular = input.compareAtMinor !== undefined ? input.compareAtMinor : product.compareAtMinor;
      assertChargeable(currency, input.priceCents ?? product.priceCents, regular);
    }
    // Its variants keep their numbers, so those have to be ones the new currency can charge.
    if (currency !== product.currency && chargeStep(currency) > 1) {
      const own = await ctx.db
        .select({ priceMinor: variants.priceMinor, compareAtMinor: variants.compareAtMinor })
        .from(variants)
        .where(eq(variants.productId, product.id));
      assertChargeable(currency, ...own.flatMap((v) => [v.priceMinor, v.compareAtMinor]));
    }
    await assertRelatedProducts(
      ctx,
      { siteId: targetSiteId, currency },
      // A new currency is checked against the add-ons it already has, though they were not sent.
      { ...input, addOns: input.addOns ?? (newCurrency ? product.addOns : undefined) },
      siteChanged ? undefined : product,
    );
    if (newCurrency) await assertAddOnCurrencyFree(ctx, product, currency);
    /** What it was sold with stays behind in the store it left, unless new ones were sent. */
    const left = siteChanged
      ? { suggestedProductIds: input.suggestedProductIds ?? [], addOns: input.addOns ?? [] }
      : {};

    /** Becoming a membership stops a count nobody ever set (D61). In the diff, so an undo turns it back on. */
    const becomesMembership = input.grantsTierId != null && product.grantsTierId == null;
    const trackStock =
      input.trackStock ??
      (becomesMembership && product.trackStock && !input.stock && (await stockNeverCounted(ctx.db, product.id))
        ? false
        : product.trackStock);

    let slug = input.slug ?? product.slug;
    if (input.slug && (input.slug !== product.slug || siteChanged)) {
      const [taken] = await ctx.db
        .select({ id: products.id })
        .from(products)
        .where(
          and(eq(products.siteId, targetSiteId), eq(products.slug, slug), ne(products.id, product.id)),
        )
        .limit(1);
      if (taken) throw conflict(`product slug "${slug}" already exists on this site`);
    } else if (siteChanged) {
      slug = await uniqueProductSlug(targetSiteId, product.slug, ctx.db);
    }

    const next: Record<string, unknown> = {
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
      ...left,
      siteId: targetSiteId,
      categoryId,
      slug,
      trackStock,
      currency,
    };

    const current = product as Record<string, unknown>;
    const changed = Object.entries(next).filter(([key, after]) => !sameValue(current[key], after));
    for (const [key, after] of changed) {
      ctx.recordDiff({
        entity: "product",
        entityId: String(product.id),
        path: key,
        before: current[key] ?? null,
        after: after ?? null,
      });
    }

    /**
     * Nothing changed is not an error here, unlike `catalog.updateVariant`:
     * `PATCH /api/products/:id` delegates to this and has always answered a
     * no-op save with the product, which a form that saves every field relies
     * on. The empty diff is the honest record of it.
     */
    if (changed.length === 0) return product;

    const [row] = await ctx.db
      .update(products)
      .set({ ...Object.fromEntries(changed), updatedAt: new Date() })
      .where(eq(products.id, product.id))
      .returning();

    // Renamed within its store: links to the old address keep working. A move
    // to another store is not followed — the old store no longer sells it.
    if (!siteChanged && slug !== product.slug && redirectOldLink !== false) {
      const moved = await redirectMovedPath(ctx.db, {
        siteId: product.siteId,
        fromPath: `/p/${product.slug}`,
        toPath: `/p/${slug}`,
        createdBy: `${ctx.actor.type}:${ctx.actor.id}`,
      });
      for (const d of movedPathDiffs(moved)) ctx.recordDiff(d);
    }
    return row;
  },
});

/** The audit row keeps which row it was, not a second copy of a whole product. */
const rowForAudit = (row: { id: number; siteId: number; slug: string }) => ({
  id: row.id,
  siteId: row.siteId,
  slug: row.slug,
});

async function assertOwnSite(ctx: ActionContext, siteId: number, what: string): Promise<void> {
  const [site] = await ctx.db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, siteId), ownSites(ctx.actor.orgId!)))
    .limit(1);
  if (!site) throw notFound(what);
}

async function categoryInScope(ctx: ActionContext, categoryId: number, what = "Category"): Promise<Category> {
  if (!ctx.actor.orgId) throw notFound(what);
  const [row] = await ctx.db
    .select()
    .from(categories)
    .where(and(eq(categories.id, categoryId), siteScope(ctx.actor.orgId, categories.siteId)))
    .limit(1);
  if (!row) throw notFound(what);
  return row;
}

export const createProduct = defineAction({
  id: "catalog.createProduct",
  description:
    "Add a product to a store. priceCents is in minor units of its currency. Without a currency, it is the one " +
    "the store sells in. Without a slug, one is made from the name. Set requiresShipping: true for something delivered, false for a download, service or membership. " +
    "For sizes, colours and the like, give `options`, and `initialValues` for each combination's own price, SKU and " +
    "stock; one left out has the product's price and none in stock. catalog.setProductOptions changes them later.",
  input: productCreateSchema.extend({
    options: z.array(optionSchema).max(3).optional(),
    initialValues: initialValuesSchema,
  }),
  permission: "catalog.write",
  riskTier: "low",
  /** It may have been sold by the time anyone presses undo. Delete it, or turn it off. */
  undoable: false,
  redactResult: rowForAudit,
  async run({ options, initialValues, ...input }, ctx) {
    const orgId = ctx.actor.orgId;
    if (!orgId) throw notFound("Site");
    await assertOwnSite(ctx, input.siteId, "Site");
    if (options?.length && input.stock) {
      throw badRequest("A product with options keeps stock for each combination. Give it in initialValues.");
    }
    if (!options?.length && initialValues?.length) throw badRequest("initialValues needs options.");
    await assertOwnPictures(ctx, input.siteId, [], input.images ?? []);
    if (input.categoryId != null) {
      const category = await categoryInScope(ctx, input.categoryId);
      if (category.siteId !== input.siteId) throw conflict("category belongs to a different site");
    }
    // Cross-tenant guard: the FK proves a tier exists, not that it is yours.
    await assertTiersOnSite(orgId, input.siteId, [input.requiresTierId, input.grantsTierId], ctx.db);

    // Not a fixed default: it was USD, so a store selling in euros was given a dollar price (D126).
    const currency = input.currency?.toUpperCase() ?? (await mainCurrency(input.siteId, ctx.db));
    assertChargeable(currency, input.priceCents, input.compareAtMinor);
    await assertRelatedProducts(ctx, { siteId: input.siteId, currency }, input);

    const slug = input.slug ?? (await newAddress("product", input.siteId, input.name, ctx.db));
    if (input.slug) {
      const [taken] = await ctx.db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.siteId, input.siteId), eq(products.slug, slug)))
        .limit(1);
      if (taken) throw conflict(`product slug "${slug}" already exists on this site`);
    }

    const [row] = await ctx.db
      .insert(products)
      .values({
        ...input,
        slug,
        currency,
        // A membership has nothing to run out of, unless the merchant gave it a number (D61).
        trackStock: input.trackStock ?? !(input.grantsTierId != null && !input.stock),
      })
      .returning();
    ctx.recordDiff({
      entity: "product",
      entityId: String(row.id),
      path: "created",
      before: null,
      after: { siteId: row.siteId, name: row.name, slug: row.slug, priceCents: row.priceCents, currency: row.currency },
      isNew: true,
    });
    if (!options?.length) return row;
    await setProductOptions.run({ productId: row.id, options, initialValues }, ctx);
    return (await ctx.db.select().from(products).where(eq(products.id, row.id)))[0];
  },
});

export const duplicateProduct = defineAction({
  id: "catalog.duplicateProduct",
  description:
    "Copy a product, within its store or to another of the organization's stores, with its options, variants, " +
    "files, membership settings, suggestions and add-ons. The copy gets its own slug and no SKU, and is off sale " +
    "until it is turned on with catalog.updateProduct (enabled: true). Licence keys are never copied. Another " +
    "store's copy leaves out what belongs to this store. `notCopied` in the result lists whatever was left out.",
  input: z.object({
    productId: z.number().int().positive(),
    /** The store to copy it to. Left out, its own. */
    siteId: z.number().int().positive().optional(),
    /** A category of the target store, or null for none. Left out, the original's when the copy stays in its store. */
    categoryId: z.number().int().positive().nullish(),
  }),
  permission: "catalog.write",
  riskTier: "low",
  /** Delete the copy: it may have been edited, or sold, by then. */
  undoable: false,
  redactResult: rowForAudit,
  async run(input, ctx) {
    const product = await ownedProduct(ctx, input.productId);
    const targetSiteId = input.siteId ?? product.siteId;
    const sameSite = targetSiteId === product.siteId;
    if (!sameSite) await assertOwnSite(ctx, targetSiteId, "Target site");

    // The original's category only makes sense inside its own store.
    const categoryId = input.categoryId !== undefined ? input.categoryId : sameSite ? product.categoryId : null;
    if (categoryId != null) {
      const category = await categoryInScope(ctx, categoryId, "Target category");
      if (category.siteId !== targetSiteId) throw badRequest("category belongs to a different site");
    }

    const { row, notCopied } = await copyProduct(ctx, product, { siteId: targetSiteId, categoryId });
    ctx.recordDiff({
      entity: "product",
      entityId: String(row.id),
      path: "created",
      before: null,
      after: { siteId: row.siteId, name: row.name, slug: row.slug, copiedFrom: product.id },
    });
    return { ...row, notCopied };
  },
});

/** What a copy of a product was made without, for a person to add (D145). */
export type NotCopied = "membership" | "files" | "related_products" | "licence_keys";

/**
 * A copy of a product that sells what the original does, **off sale** (D145).
 *
 * It used to go on sale at once with its options, files and membership settings
 * missing: a copied download delivered nothing, and a copy of a members-only
 * product was open to everyone.
 *
 * Tiers, suggestions and add-ons are one store's, and so is a file kept for that
 * store, so another store's copy goes without them and says so. A licence key is
 * one customer's, so no copy ever has any.
 */
async function copyProduct(
  ctx: ActionContext,
  product: Product,
  to: { siteId: number; categoryId: number | null },
): Promise<{ row: Product; notCopied: NotCopied[] }> {
  const sameSite = to.siteId === product.siteId;
  const notCopied = new Set<NotCopied>();

  const [row] = await ctx.db
    .insert(products)
    .values({
      name: product.name,
      description: product.description,
      priceCents: product.priceCents,
      compareAtMinor: product.compareAtMinor,
      currency: product.currency,
      sku: null, // SKUs identify one sellable item; copies get their own
      brand: product.brand,
      condition: product.condition, // The barcode stays behind for the same reason as the SKU.
      stock: product.stock,
      images: product.images,
      enabled: false,
      taxable: product.taxable,
      requiresShipping: product.requiresShipping,
      weightGrams: product.weightGrams,
      trackStock: product.trackStock,
      showStock: product.showStock,
      downloadLimit: product.downloadLimit,
      downloadExpiryDays: product.downloadExpiryDays,
      ...(sameSite
        ? {
            requiresTierId: product.requiresTierId,
            grantsTierId: product.grantsTierId,
            grantsDurationDays: product.grantsDurationDays,
            grantsRenewalInterval: product.grantsRenewalInterval,
            suggestedProductIds: product.suggestedProductIds,
            addOns: product.addOns,
          }
        : {}),
      siteId: to.siteId,
      categoryId: to.categoryId,
      slug: await uniqueProductSlug(to.siteId, sameSite ? `${product.slug}-copy` : product.slug, ctx.db),
    })
    .returning();
  if (!sameSite) {
    if (product.requiresTierId !== null || product.grantsTierId !== null) notCopied.add("membership");
    if (product.suggestedProductIds.length + product.addOns.length > 0) notCopied.add("related_products");
  }

  const variantIds = await copyVariants(ctx, product.id, row);

  const files = await ctx.db
    .select({ attachment: productDigitalAssets, fileSiteId: digitalAssets.siteId })
    .from(productDigitalAssets)
    .innerJoin(digitalAssets, eq(digitalAssets.id, productDigitalAssets.assetId))
    .where(eq(productDigitalAssets.productId, product.id))
    .orderBy(asc(productDigitalAssets.id));
  const attach = files.flatMap(({ attachment: a, fileSiteId }) => {
    // Kept for an option that is no longer offered, so the original does not sell it either.
    if (a.variantId !== null && !variantIds.has(a.variantId)) return [];
    if (fileSiteId !== null && fileSiteId !== to.siteId) {
      notCopied.add("files");
      return [];
    }
    const variantId = a.variantId === null ? null : variantIds.get(a.variantId)!;
    return [{ productId: row.id, variantId, assetId: a.assetId, position: a.position }];
  });
  if (attach.length > 0) await ctx.db.insert(productDigitalAssets).values(attach);

  const [key] = await ctx.db.select({ id: licenceKeys.id }).from(licenceKeys).where(eq(licenceKeys.productId, product.id)).limit(1);
  if (key) notCopied.add("licence_keys");
  return { row, notCopied: [...notCopied] };
}

/** The options and variants on offer, with the stock each has. Answers with each variant's copy. */
async function copyVariants(ctx: ActionContext, fromProductId: number, copy: Product): Promise<Map<number, number>> {
  const options = await ctx.db.select().from(productOptions).where(eq(productOptions.productId, fromProductId)).orderBy(asc(productOptions.id));
  const originals = await ctx.db
    .select()
    .from(variants)
    .where(and(eq(variants.productId, fromProductId), offered))
    .orderBy(asc(variants.id));
  if (originals.length === 0) return new Map();

  if (options.length > 0) {
    await ctx.db
      .insert(productOptions)
      .values(options.map(({ name, position, values }) => ({ productId: copy.id, name, position, values })));
  }
  const created = await ctx.db
    .insert(variants)
    .values(
      originals.map((v) => ({
        productId: copy.id,
        title: v.title,
        optionValues: v.optionValues,
        // Its SKU and barcode name the original's units.
        priceMinor: v.priceMinor,
        compareAtMinor: v.compareAtMinor,
        costMinor: v.costMinor,
        weightGrams: v.weightGrams,
        requiresShipping: v.requiresShipping,
        taxable: v.taxable,
        taxCode: v.taxCode,
        imageId: v.imageId,
        inventoryPolicy: v.inventoryPolicy,
        position: v.position,
      })),
    )
    .returning({ id: variants.id, optionValues: variants.optionValues });
  const byOptions = new Map(created.map((v) => [optionKey(v.optionValues), v.id]));
  const copies = new Map(originals.map((v) => [v.id, byOptions.get(optionKey(v.optionValues))!]));

  const levels = await ctx.db
    .select({ variantId: inventoryLedger.variantId, available: sql<string>`sum(${inventoryLedger.availableDelta})` })
    .from(inventoryLedger)
    .where(inArray(inventoryLedger.variantId, originals.map((v) => v.id)))
    .groupBy(inventoryLedger.variantId);
  const stocked = levels.filter((l) => Number(l.available) > 0);
  if (stocked.length > 0) {
    const locationId = await ensureLocation(ctx.db, copy.siteId);
    await ctx.db.insert(inventoryLedger).values(
      stocked.map((l) => ({
        variantId: copies.get(l.variantId)!,
        locationId,
        availableDelta: Number(l.available),
        reason: "opening stock",
        actorType: ctx.actor.type,
        actorId: ctx.actor.id,
      })),
    );
  }
  return copies;
}

export const deleteProduct = defineAction({
  id: "catalog.deleteProduct",
  description:
    "Delete a product for good, with its variants, stock history and unsold licence keys, and remove it from " +
    "other products' suggestions and add-ons. Past orders keep their own copy of what was bought. Refused once " +
    "it has sold a licence key, because the buyer's key would go too: turn it off with catalog.updateProduct " +
    "(enabled: false) instead.",
  input: z.object({ productId: z.number().int().positive() }),
  permission: "catalog.write",
  /** `medium`, not `high`: catalogue-syncing integrations delete with a token (see `catalog.updateProduct`). */
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    const product = await ownedProduct(ctx, input.productId);

    /** A sold key is the thing the customer bought, and the delete would take it (D65). So would one still owed. */
    const { sold: soldKeys, owed: owedKeys } = await keysPromised(ctx.db, product.id);
    if (owedKeys > 0) {
      throw new ApiError(
        "CONFLICT",
        409,
        `Customers have paid for ${owedKeys} licence ${owedKeys === 1 ? "key" : "keys"} they have not been given. ` +
          "Add keys, refund those orders, or mark the keys as sent before deleting this product.",
        { reason: "licence_keys_owed", owedKeys },
      );
    }
    if (soldKeys > 0) {
      throw new ApiError(
        "CONFLICT",
        409,
        `${soldKeys === 1 ? "A customer has" : "Customers have"} bought ${soldKeys} licence ${
          soldKeys === 1 ? "key" : "keys"
        } for this product, and deleting it would delete ${soldKeys === 1 ? "that key" : "those keys"} too. ` +
          "Turn the product off instead: it leaves your store and the keys are kept.",
        { reason: "licence_keys_sold", soldKeys },
      );
    }

    const unsoldLicenceKeys = await availableKeys(ctx.db, product.id);

    // Scrub references from sibling products' suggestions and add-ons.
    const siblings = await ctx.db
      .select()
      .from(products)
      .where(and(eq(products.siteId, product.siteId), ne(products.id, product.id)));
    for (const s of siblings) {
      const suggestedProductIds = s.suggestedProductIds.filter((id) => id !== product.id);
      const addOns = s.addOns.filter((a) => a.productId !== product.id);
      if (suggestedProductIds.length === s.suggestedProductIds.length && addOns.length === s.addOns.length) continue;
      await ctx.db
        .update(products)
        .set({ suggestedProductIds, addOns, updatedAt: new Date() })
        .where(eq(products.id, s.id));
      if (addOns.length !== s.addOns.length) {
        ctx.recordDiff({ entity: "product", entityId: String(s.id), path: "addOns", before: s.addOns, after: addOns });
      }
      if (suggestedProductIds.length !== s.suggestedProductIds.length) {
        ctx.recordDiff({
          entity: "product",
          entityId: String(s.id),
          path: "suggestedProductIds",
          before: s.suggestedProductIds,
          after: suggestedProductIds,
        });
      }
    }

    await ctx.db.delete(products).where(eq(products.id, product.id));
    ctx.recordDiff({
      entity: "product",
      entityId: String(product.id),
      path: "deleted",
      before: {
        siteId: product.siteId,
        name: product.name,
        slug: product.slug,
        sku: product.sku,
        priceCents: product.priceCents,
        currency: product.currency,
        unsoldLicenceKeys,
      },
      after: null,
    });
    return { deleted: true, id: product.id };
  },
});

// ---------- categories ----------

/** The category plus all its descendants (site-scoped tree walk). */
async function subtree(ctx: ActionContext, category: Category): Promise<Category[]> {
  const all = await ctx.db.select().from(categories).where(eq(categories.siteId, category.siteId));
  const byParent = new Map<number, Category[]>();
  for (const c of all) {
    if (c.parentId != null) byParent.set(c.parentId, [...(byParent.get(c.parentId) ?? []), c]);
  }
  const result: Category[] = [];
  const queue = [category];
  while (queue.length) {
    const cur = queue.shift()!;
    result.push(cur);
    queue.push(...(byParent.get(cur.id) ?? []));
  }
  return result;
}

async function assertCategorySlugFree(ctx: ActionContext, siteId: number, slug: string, exceptId?: number) {
  const [taken] = await ctx.db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.siteId, siteId),
        eq(categories.slug, slug),
        exceptId === undefined ? undefined : ne(categories.id, exceptId),
      ),
    )
    .limit(1);
  if (taken) throw conflict(`category slug "${slug}" already exists on this site`);
}

export const createCategory = defineAction({
  id: "catalog.createCategory",
  description:
    "Add a category to a store. parentId is another category of the same store, for a subcategory. Without a " +
    "slug, one is made from the name.",
  input: categoryCreateSchema,
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  /** Deleting one keeps its products, so taking it back loses nothing but the category. */
  inverse(recorded) {
    const id = Number(recorded.diff.find((d) => d.path === "created")?.entityId);
    return id ? { actionId: "catalog.deleteCategory", input: { categoryId: id }, conflictCheck: "none" } : null;
  },
  redactResult: rowForAudit,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Site");
    await assertOwnSite(ctx, input.siteId, "Site");
    if (input.parentId != null) {
      const parent = await categoryInScope(ctx, input.parentId, "Parent category");
      if (parent.siteId !== input.siteId) throw badRequest("parent category belongs to a different site");
    }
    const slug = input.slug ?? (await newAddress("category", input.siteId, input.name, ctx.db));
    if (input.slug) await assertCategorySlugFree(ctx, input.siteId, slug);
    if (input.imageUrl) await assertOwnPictures(ctx, input.siteId, [], [input.imageUrl]);

    const [row] = await ctx.db.insert(categories).values({ ...input, slug }).returning();
    ctx.recordDiff({
      entity: "category",
      entityId: String(row.id),
      path: "created",
      before: null,
      after: { siteId: row.siteId, name: row.name, slug: row.slug, parentId: row.parentId },
      isNew: true,
    });
    return row;
  },
});

export const updateCategory = defineAction({
  id: "catalog.updateCategory",
  description:
    "Change a category's name, slug, description, image, parent or whether it is shown. Only the fields supplied " +
    "change. parentId is another category of the same store, or null for the top level. Passing siteId moves the " +
    "category to another of the organization's stores, with its subcategories and all their products. A slug " +
    "change leaves a redirect from the old /c/ address unless redirectOldLink is false.",
  input: categoryUpdateSchema.extend({ categoryId: z.number().int().positive() }),
  permission: "catalog.write",
  /** `medium` for the move, which can carry a whole branch of the catalogue to another store. */
  riskTier: "medium",
  undoable: true,
  inverse: patchInverse({
    actionId: "catalog.updateCategory",
    idField: "categoryId",
    // What came along may have been given a new slug on arrival, which a move back would not restore.
    map: { movedWith: () => null },
    ignore: ["redirect"],
  }),
  redactResult: rowForAudit,
  async run({ categoryId, redirectOldLink, ...input }, ctx) {
    const category = await categoryInScope(ctx, categoryId);
    const targetSiteId = input.siteId ?? category.siteId;
    const siteChanged = targetSiteId !== category.siteId;
    // Org-scoped: without it this moves the category, and every product in its
    // subtree, into another tenant's store. Same rule as catalog.updateProduct.
    if (siteChanged) await assertOwnSite(ctx, targetSiteId, "Target site");

    // Parent validation: must exist, same site, and not create a cycle.
    if (input.parentId != null) {
      if (input.parentId === category.id) throw badRequest("a category cannot be its own parent");
      const parent = await categoryInScope(ctx, input.parentId, "Parent category");
      if (parent.siteId !== targetSiteId) throw badRequest("parent category belongs to a different site");
      if ((await subtree(ctx, category)).some((d) => d.id === input.parentId)) {
        throw badRequest("cannot move a category under one of its own subcategories");
      }
    }
    if (input.slug && (input.slug !== category.slug || siteChanged)) {
      await assertCategorySlugFree(ctx, targetSiteId, input.slug, category.id);
    }

    const next: Record<string, unknown> = {
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
      siteId: targetSiteId,
    };

    // Cross-site move: bring the whole subtree and its products along.
    if (siteChanged) {
      if (!input.slug) next.slug = await uniqueCategorySlug(targetSiteId, category.slug, ctx.db);
      // Moving detaches from the old parent unless a new one was given.
      if (input.parentId === undefined) next.parentId = null;

      const branch = await subtree(ctx, category);
      // First, so a subcategory cannot be handed the slug this one just took.
      await ctx.db
        .update(categories)
        .set({ siteId: targetSiteId, slug: next.slug as string })
        .where(eq(categories.id, category.id));
      for (const c of branch) {
        if (c.id === category.id) continue;
        await ctx.db
          .update(categories)
          .set({ siteId: targetSiteId, slug: await uniqueCategorySlug(targetSiteId, c.slug, ctx.db), updatedAt: new Date() })
          .where(eq(categories.id, c.id));
      }
      const movedProducts = await ctx.db
        .select({ id: products.id, slug: products.slug })
        .from(products)
        .where(inArray(products.categoryId, branch.map((c) => c.id)));
      for (const p of movedProducts) {
        await ctx.db
          .update(products)
          .set({ siteId: targetSiteId, slug: await uniqueProductSlug(targetSiteId, p.slug, ctx.db), updatedAt: new Date() })
          .where(eq(products.id, p.id));
      }
      if (branch.length > 1 || movedProducts.length > 0) {
        ctx.recordDiff({
          entity: "category",
          entityId: String(category.id),
          path: "movedWith",
          before: null,
          after: { subcategories: branch.length - 1, products: movedProducts.length },
        });
      }
    }

    const current = category as Record<string, unknown>;
    const changed = Object.entries(next).filter(([key, after]) => !sameValue(current[key], after));
    // A form that saves every field is answered with the category, unchanged.
    if (changed.length === 0) return category;
    for (const [path, after] of changed) {
      ctx.recordDiff({
        entity: "category",
        entityId: String(category.id),
        path,
        before: current[path] ?? null,
        after: after ?? null,
      });
    }
    const [row] = await ctx.db
      .update(categories)
      .set({ ...Object.fromEntries(changed), updatedAt: new Date() })
      .where(eq(categories.id, category.id))
      .returning();

    // As for a product: a move to another store is not followed, since the old one no longer has it.
    if (!siteChanged && row.slug !== category.slug && redirectOldLink !== false) {
      const moved = await redirectMovedPath(ctx.db, {
        siteId: category.siteId,
        fromPath: `/c/${category.slug}`,
        toPath: `/c/${row.slug}`,
        createdBy: `${ctx.actor.type}:${ctx.actor.id}`,
      });
      for (const d of movedPathDiffs(moved)) ctx.recordDiff(d);
    }
    return row;
  },
});

export const deleteCategory = defineAction({
  id: "catalog.deleteCategory",
  description:
    "Delete a category. Its products are kept, without a category, and its subcategories move to the top level.",
  input: z.object({ categoryId: z.number().int().positive() }),
  permission: "catalog.write",
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    const category = await categoryInScope(ctx, input.categoryId);
    const [[inIt], [under]] = [
      await ctx.db.select({ n: count() }).from(products).where(eq(products.categoryId, category.id)),
      await ctx.db.select({ n: count() }).from(categories).where(eq(categories.parentId, category.id)),
    ];
    // FK rules: products.categoryId → null, children.parentId → null (promoted).
    await ctx.db.delete(categories).where(eq(categories.id, category.id));
    ctx.recordDiff({
      entity: "category",
      entityId: String(category.id),
      path: "deleted",
      before: {
        siteId: category.siteId,
        name: category.name,
        slug: category.slug,
        parentId: category.parentId,
        products: inIt.n,
        subcategories: under.n,
      },
      after: null,
    });
    return { deleted: true, id: category.id };
  },
});

export const duplicateCategory = defineAction({
  id: "catalog.duplicateCategory",
  description:
    "Copy a category, within its store or to another of the organization's stores, with copies of its products " +
    "unless includeProducts is false, each as catalog.duplicateProduct makes it. The new category is hidden and " +
    "its products are off sale until they are turned on. Subcategories are not copied.",
  input: z.object({
    categoryId: z.number().int().positive(),
    /** The store to copy it to. Left out, its own. */
    siteId: z.number().int().positive().optional(),
    includeProducts: z.boolean().default(true),
  }),
  permission: "catalog.write",
  riskTier: "medium",
  undoable: false,
  redactResult: rowForAudit,
  async run(input, ctx) {
    const category = await categoryInScope(ctx, input.categoryId);
    const targetSiteId = input.siteId ?? category.siteId;
    const sameSite = targetSiteId === category.siteId;
    if (!sameSite) await assertOwnSite(ctx, targetSiteId, "Target site");

    const [copy] = await ctx.db
      .insert(categories)
      .values({
        siteId: targetSiteId,
        parentId: sameSite ? category.parentId : null,
        name: category.name,
        slug: await uniqueCategorySlug(targetSiteId, sameSite ? `${category.slug}-copy` : category.slug, ctx.db),
        description: category.description,
        imageUrl: category.imageUrl,
        // Its products start off sale, so it would be an empty page in the store's menu.
        enabled: false,
      })
      .returning();

    const originals = input.includeProducts
      ? await ctx.db.select().from(products).where(eq(products.categoryId, category.id)).orderBy(asc(products.id))
      : [];
    const notCopied = new Set<NotCopied>();
    for (const p of originals) {
      const made = await copyProduct(ctx, p, { siteId: targetSiteId, categoryId: copy.id });
      for (const left of made.notCopied) notCopied.add(left);
    }
    ctx.recordDiff({
      entity: "category",
      entityId: String(copy.id),
      path: "created",
      before: null,
      after: { siteId: copy.siteId, name: copy.name, slug: copy.slug, copiedFrom: category.id, products: originals.length },
    });
    return { ...copy, notCopied: [...notCopied] };
  },
});
