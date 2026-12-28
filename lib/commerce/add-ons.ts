import { and, asc, eq, gt, inArray, notExists, sql } from "drizzle-orm";
import {
  checkoutSessions,
  db,
  inventoryLedger,
  inventoryReservations,
  products,
  variants,
  type AddOnChoice,
  type DbHandle,
  type Product,
  type SoldAddOn,
  type StockPart,
} from "../db";
import { expiredHolds, unitsInOpenCheckouts } from "./held-stock";
import { locationsNow, returnsTo, type recordedStock } from "./locations";
import { stripeTaxCode } from "./tax-lines";
import { offered } from "./offered";

/**
 * Add-ons as things that are **sold**, not only priced (§18.4).
 *
 * An add-on has no order line of its own: it rides on the line it was bought
 * with (`SoldAddOn`). Everything that happens to a line's product — a download,
 * a licence key, a membership, a stock movement, shipping weight, a fee class —
 * has to happen to its add-ons as well, and none of it did until 2026-12-22: a
 * shopper who ticked "Add the ebook" paid for it and got nothing.
 *
 * **One that comes in options is sold as the option the shopper chose**
 * (2026-12-23), at that variant's price and out of that variant's stock.
 */
export type LineWithAddOns = {
  quantity: number;
  addOns?: { productId: number; variantId?: number | null; locationId?: number | null; stockFrom?: StockPart[] | null }[] | null;
  /** Units of the line that came back before these. */
  returnedBefore?: number;
};
export type SoldLine = LineWithAddOns & { productId: number; variantId: number | null };

/**
 * Whether a product may be sold as an add-on, or carry any itself.
 *
 * **A renewing membership can be neither.** It settles through a Stripe
 * subscription, alone and once (`recurringMembershipInCart`), so as an add-on it
 * would be charged a single time and never renew, and an add-on of its own would
 * be shown in the cart and left off the subscription.
 */
export function renews(p: Pick<Product, "grantsRenewalInterval">): boolean {
  return p.grantsRenewalInterval !== "none";
}

// ---------------------------------------------------------------------------
// Choosing
// ---------------------------------------------------------------------------

/** One way an add-on is sold: a variant of its product. */
export type AddOnOption = {
  id: number;
  title: string;
  priceMinor: number;
  /** Left to sell, less what other shoppers' open checkouts hold. */
  available: number;
  /** Inventory policy `continue`: sold past zero. */
  continueSelling: boolean;
  /** What Stripe Tax is told it is (`stripeTaxCode`). Null: the store's default. */
  taxCode: string | null;
};

/** An option as a storefront lists it. `sellable` false: sold out, shown but not choosable. */
export type AddOnOptionJson = { id: number; title: string; priceMinor: number; sellable: boolean };

export function choiceProductId(choice: AddOnChoice): number {
  return typeof choice === "number" ? choice : choice.productId;
}

function choiceVariantId(choice: AddOnChoice): number | null {
  return typeof choice === "number" ? null : choice.variantId;
}

/**
 * A line's add-on choice as it is stored: one entry per product, sorted, because
 * the line's identity includes it — `[3, 2]` and `[2, 3]` must be the same line.
 *
 * An id the product does not list was never on offer and is dropped. A required
 * add-on rides on every line whatever is stored, so it is kept only when an
 * option of it was chosen.
 */
export function normalizeChoices(
  listed: { productId: number; mandatory: boolean }[],
  choices: AddOnChoice[],
): AddOnChoice[] {
  const chosen = new Map<number, number | null>();
  for (const choice of choices) {
    const productId = choiceProductId(choice);
    const variantId = choiceVariantId(choice);
    const spec = listed.find((a) => a.productId === productId);
    if (!spec || chosen.get(productId) != null) continue;
    if (variantId === null && spec.mandatory) continue;
    chosen.set(productId, variantId);
  }
  return [...chosen]
    .sort((a, b) => a[0] - b[0])
    .map(([productId, variantId]) => (variantId === null ? productId : { productId, variantId }));
}

/** Whether two stored choices are the same one. Both must be normalised. */
export function sameChoices(a: AddOnChoice[], b: AddOnChoice[]): boolean {
  return (
    a.length === b.length &&
    a.every((c, i) => choiceProductId(c) === choiceProductId(b[i]) && choiceVariantId(c) === choiceVariantId(b[i]))
  );
}

/**
 * What a request named. A variant id is enough to choose its add-on, so a client
 * sends `addOnIds` for add-ons without options and `addOnVariantIds` for the rest.
 */
export async function namedChoices(
  addOnIds: number[] = [],
  addOnVariantIds: number[] = [],
): Promise<{ choices: AddOnChoice[]; unknownVariantIds: number[] }> {
  const rows = addOnVariantIds.length
    ? await db
        .select({ id: variants.id, productId: variants.productId })
        .from(variants)
        .where(and(inArray(variants.id, addOnVariantIds), offered))
    : [];
  return {
    choices: [...rows.map((r) => ({ productId: r.productId, variantId: r.id })), ...addOnIds],
    unknownVariantIds: addOnVariantIds.filter((id) => !rows.some((r) => r.id === id)),
  };
}

/** What add-on products can be sold as: their options, or a plain stock count for one that has none. */
export type AddOnCatalog = {
  options: Map<number, AddOnOption[]>;
  stock: Map<number, number>;
  /** Products whose stock is not counted (D61): never short, and held at no location. */
  uncounted?: Set<number>;
};

/** Reads it. `forCartId`'s own held stock counts as available to it, as it does for a line. */
export async function addOnCatalog(productIds: number[], forCartId?: number): Promise<AddOnCatalog> {
  const uncounted = new Set<number>();
  const catalog: AddOnCatalog = { options: new Map(), stock: new Map(), uncounted };
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return catalog;

  const [productRows, variantRows] = await Promise.all([
    db.select({ id: products.id, stock: products.stock, trackStock: products.trackStock }).from(products).where(inArray(products.id, ids)),
    db
      .select({
        id: variants.id,
        productId: variants.productId,
        title: variants.title,
        priceMinor: variants.priceMinor,
        policy: variants.inventoryPolicy,
        taxable: variants.taxable,
        taxCode: variants.taxCode,
      })
      .from(variants)
      .where(and(inArray(variants.productId, ids), offered))
      .orderBy(asc(variants.position), asc(variants.id)),
  ]);

  for (const p of productRows) if (!p.trackStock) uncounted.add(p.id);
  const free = await freeStock(variantRows.map((v) => v.id), forCartId);
  for (const v of variantRows) {
    catalog.options.set(v.productId, [
      ...(catalog.options.get(v.productId) ?? []),
      {
        id: v.id,
        title: v.title,
        priceMinor: v.priceMinor,
        available: free.get(v.id) ?? 0,
        continueSelling: v.policy === "continue" || uncounted.has(v.productId),
        taxCode: stripeTaxCode(v),
      },
    ]);
  }
  const plain = productRows.filter((p) => !catalog.options.has(p.id));
  const held = await unitsInOpenCheckouts(db, plain.map((p) => p.id), forCartId);
  for (const p of plain) catalog.stock.set(p.id, Math.max(0, p.stock - (held.get(p.id) ?? 0)));
  return catalog;
}

/** `availableToSell` for many variants in one query. */
async function freeStock(variantIds: number[], forCartId?: number): Promise<Map<number, number>> {
  const free = new Map<number, number>();
  if (variantIds.length === 0) return free;
  const [levels, held] = await Promise.all([
    db
      .select({
        id: inventoryLedger.variantId,
        free: sql<string>`coalesce(sum(${inventoryLedger.availableDelta} - ${inventoryLedger.committedDelta}), 0) + ${expiredHolds("ledger")}`,
      })
      .from(inventoryLedger)
      .where(inArray(inventoryLedger.variantId, variantIds))
      .groupBy(inventoryLedger.variantId),
    forCartId === undefined
      ? Promise.resolve([])
      : db
          .select({
            id: inventoryReservations.variantId,
            held: sql<string>`coalesce(sum(${inventoryReservations.quantity}), 0)`,
          })
          .from(inventoryReservations)
          .innerJoin(checkoutSessions, eq(checkoutSessions.id, inventoryReservations.checkoutSessionId))
          .where(
            and(
              eq(checkoutSessions.cartId, forCartId),
              eq(inventoryReservations.status, "held"),
              gt(inventoryReservations.expiresAt, sql`now()`),
              inArray(inventoryReservations.variantId, variantIds),
            ),
          )
          .groupBy(inventoryReservations.variantId),
  ]);
  for (const r of levels) free.set(r.id, Number(r.free));
  for (const r of held) free.set(r.id, (free.get(r.id) ?? 0) + Number(r.held));
  return free;
}

/** One add-on resolved against what was chosen: which option, its price, and what is left. */
export type PickedAddOn = {
  variantId: number | null;
  /** Null when the add-on has a single option: its title says nothing a shopper chose. */
  optionTitle: string | null;
  priceMinor: number;
  /** Null: sold past zero, or not counted. */
  left: number | null;
  /** It comes in several options and none was chosen, so it cannot be sold yet. Priced at the cheapest. */
  needsOption: boolean;
};

/**
 * Which option a sale uses. **A lone option needs no choosing**; with several and
 * none chosen, or the chosen one since removed, the answer is `needsOption`,
 * never a guess — the shopper would be sent a size they never picked.
 */
export function pickAddOn(
  catalog: AddOnCatalog,
  product: { id: number; priceCents: number },
  variantId: number | null | undefined,
): PickedAddOn {
  const options = catalog.options.get(product.id) ?? [];
  if (options.length === 0) {
    return {
      variantId: null,
      optionTitle: null,
      priceMinor: product.priceCents,
      left: catalog.uncounted?.has(product.id) ? null : (catalog.stock.get(product.id) ?? 0),
      needsOption: false,
    };
  }
  const option = options.length === 1 && variantId == null ? options[0] : options.find((o) => o.id === variantId);
  if (!option) {
    return {
      variantId: null,
      optionTitle: null,
      priceMinor: Math.min(...options.map((o) => o.priceMinor)),
      left: null,
      needsOption: true,
    };
  }
  return {
    variantId: option.id,
    optionTitle: options.length > 1 ? option.title : null,
    priceMinor: option.priceMinor,
    left: option.continueSelling ? null : option.available,
    needsOption: false,
  };
}

/** What an add-on is taxed as: the picked option's own setting, or the product's when it has none. */
export function addOnTaxCode(
  catalog: AddOnCatalog,
  product: Pick<Product, "id" | "taxable">,
  variantId: number | null,
): string | null {
  const option = catalog.options.get(product.id)?.find((o) => o.id === variantId);
  return option ? option.taxCode : stripeTaxCode(product);
}

/**
 * The options a shopper picks between. Undefined when there is nothing to pick:
 * a lone one is offered only to replace a choice since removed (`needsOption`).
 */
export function optionsToChoose(catalog: AddOnCatalog, productId: number, needsOption = false): AddOnOptionJson[] | undefined {
  const options = catalog.options.get(productId) ?? [];
  if (options.length < (needsOption ? 1 : 2)) return undefined;
  return options.map((o) => ({
    id: o.id,
    title: o.title,
    priceMinor: o.priceMinor,
    sellable: o.continueSelling || o.available > 0,
  }));
}

/** Whether any of it can be sold now. */
export function inStock(catalog: AddOnCatalog, productId: number): boolean {
  if (catalog.uncounted?.has(productId)) return true;
  const options = catalog.options.get(productId);
  return options
    ? options.some((o) => o.continueSelling || o.available > 0)
    : (catalog.stock.get(productId) ?? 0) > 0;
}

/** How an order names it, in the shape a line's title has. */
export function addOnName(product: { name: string }, picked: Pick<PickedAddOn, "optionTitle">): string {
  return picked.optionTitle ? `${product.name} — ${picked.optionTitle}` : product.name;
}

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------

/** Everything a set of lines sells, the lines' own and their add-ons', with units. `variantId` null: sold without one. */
export function soldVariants(
  lines: (LineWithAddOns & { productId: number; variantId: number | null })[],
): { productId: number; variantId: number | null; quantity: number }[] {
  return lines.flatMap((l) => [
    { productId: l.productId, variantId: l.variantId, quantity: l.quantity },
    ...(l.addOns ?? []).map((a) => ({ productId: a.productId, variantId: a.variantId ?? null, quantity: l.quantity })),
  ]);
}

/** Units of each add-on sold **without a variant**, which `products.stock` counts: one per unit of its line. */
export function countedAddOnUnits(lines: LineWithAddOns[]): Map<number, number> {
  const units = new Map<number, number>();
  for (const line of lines) {
    for (const a of line.addOns ?? []) {
      if (a.variantId == null) units.set(a.productId, (units.get(a.productId) ?? 0) + line.quantity);
    }
  }
  return units;
}

/** Units a sale takes from `products.stock`: every line and every add-on sold without a variant. */
export function countedUnits(lines: SoldLine[]): Map<number, number> {
  const units = countedAddOnUnits(lines);
  for (const line of lines) {
    if (line.variantId == null) units.set(line.productId, (units.get(line.productId) ?? 0) + line.quantity);
  }
  return units;
}

/**
 * Takes a sale out of `products.stock`. What is sold with a variant leaves
 * through the ledger instead (`consumeForSession`).
 */
export async function takeCountedStock(tx: DbHandle, lines: SoldLine[]): Promise<void> {
  await moveStock(tx, countedUnits(lines), "sold");
}

/**
 * Puts a refunded line's add-ons back: to the ledger, at the location they left
 * from, or to `products.stock`. The ids are held in JSON with no foreign key, so
 * a variant or location deleted since the sale is checked for and skipped.
 */
export async function returnAddOnStock(
  tx: DbHandle,
  lines: LineWithAddOns[],
  reason: string,
  actor: { type: "user" | "agent" | "token" | "system" | "operator"; id: string | null },
): Promise<void> {
  await moveStock(tx, countedAddOnUnits(lines), "returned");

  const moves = lines.flatMap((l) =>
    (l.addOns ?? []).flatMap((a) => {
      const variantId = a.variantId;
      if (variantId == null) return [];
      return returnsTo(a, l.returnedBefore ?? 0, l.quantity).map((part) => ({ productId: a.productId, variantId, ...part }));
    }),
  );
  if (moves.length === 0) return;
  const variantRows = await tx.select({ id: variants.id }).from(variants).where(inArray(variants.id, moves.map((m) => m.variantId)));
  const now = await locationsNow(tx, moves.map((m) => m.locationId));
  for (const m of moves) {
    const locationId = now.get(m.locationId);
    if (locationId === undefined || !variantRows.some((v) => v.id === m.variantId)) continue;
    await tx.insert(inventoryLedger).values({
      variantId: m.variantId,
      locationId,
      availableDelta: m.quantity,
      reason,
      actorType: actor.type,
      actorId: actor.id,
    });
    await returnToProduct(tx, m.productId, m.quantity);
  }
}

/**
 * Units back in a variant's ledger, whose product has since lost its options
 * (D105): it is sold by its own count now, so they join that too. Does nothing
 * while any variant is for sale.
 */
export async function returnToProduct(tx: DbHandle, productId: number, quantity: number): Promise<void> {
  await moveStock(tx, new Map([[productId, quantity]]), "returned");
}

/** Where the next `units` of a variant this sale took left from. */
export type LeftFrom = (variantId: number, units: number) => ReturnType<typeof recordedStock>;

/** Add-ons as an order line records them: what was sold, and where its stock left from. One goes with every unit. */
export function recordedAddOns(addOns: SoldAddOn[], quantity: number, leftFrom: LeftFrom): SoldAddOn[] {
  return addOns.map((a) => {
    const from = a.variantId != null ? leftFrom(a.variantId, quantity) : { locationId: null, stockFrom: null };
    return { ...a, locationId: from.locationId, ...(from.stockFrom ? { stockFrom: from.stockFrom } : {}) };
  });
}

async function moveStock(tx: DbHandle, units: Map<number, number>, direction: "sold" | "returned"): Promise<void> {
  // Ascending ids, so two orders sharing two products cannot deadlock on them.
  for (const [productId, count] of [...units].sort((a, b) => a[0] - b[0])) {
    await tx
      .update(products)
      .set({
        stock:
          direction === "sold"
            ? sql`greatest(${products.stock} - ${count}, 0)`
            : sql`${products.stock} + ${count}`,
        updatedAt: new Date(),
      })
      // A product with variants keeps its stock on them; its own counter is stale. An uncounted one has none to move.
      .where(
        and(
          eq(products.id, productId),
          eq(products.trackStock, true),
          notExists(tx.select({ one: sql`1` }).from(variants).where(and(eq(variants.productId, products.id), offered))),
        ),
      );
  }
}
