import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { badRequest } from "../api";
import { db, licenceKeys, orderEvents, orders, owedLicenceKeys, products, type DbHandle, type OrderLine } from "../db";

/**
 * Who holds which licence key (§18.8, D97). The merchant loads the keys; Markii
 * never makes one up.
 *
 * - **Sold**: one key per unit. Units the pool cannot cover are written down as owed.
 * - **Owed**: the next keys loaded go to those orders first, oldest first.
 * - **Taken back**: as many keys as units refunded, never all of them. A key taken
 *   back stays off sale, because the customer has seen it.
 *
 * Locks are always taken in this order, or two of these could wait on each other:
 * the product's pool, then an order, then its owed rows and keys.
 */

/** Held to the end of the transaction, so keys being loaded and a sale that found none cannot miss each other. */
export async function lockKeyPool(tx: DbHandle, productId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('licence-keys'), ${productId})`);
}

type Buyer = { orderId: number; orderLineId: number; customerId: number | null };
type Wanted = { productId: number; variantId: number | null; units: number };
type ClaimedKey = { id: number; key: string; productId: number };

/**
 * One statement that picks and takes, so two orders after the last key cannot
 * both get it. `skip locked` moves a second order on to the next key rather than
 * waiting. `array(…)` makes the pick run once, which `in (… limit)` does not promise.
 */
async function claimKeys(tx: DbHandle, want: Wanted, buyer: Buyer, now: Date): Promise<ClaimedKey[]> {
  return tx
    .update(licenceKeys)
    .set({ ...buyer, assignedAt: now })
    .where(
      sql`${licenceKeys.id} = any(array(
        select id from ${licenceKeys}
        where product_id = ${want.productId}
          and assigned_at is null
          and revoked_at is null
          and (variant_id is null or variant_id = ${want.variantId})
        order by id
        limit ${want.units}
        for update skip locked
      ))`,
    )
    .returning({ id: licenceKeys.id, key: licenceKeys.key, productId: licenceKeys.productId });
}

async function sellsKeys(tx: DbHandle, productId: number): Promise<boolean> {
  const [row] = await tx.select({ id: licenceKeys.id }).from(licenceKeys).where(eq(licenceKeys.productId, productId)).limit(1);
  return row !== undefined;
}

/**
 * Gives an order its keys. **An empty pool does not fail the order**: the shopper
 * has paid. What is missing is owed.
 */
export async function issueKeys(
  tx: DbHandle,
  order: { orderId: number; orgId: string; customerId: number | null },
  items: (Wanted & { orderLineId: number })[],
  now: Date,
): Promise<{ keys: ClaimedKey[]; owed: { productId: number; units: number }[] }> {
  const keys: ClaimedKey[] = [];
  const short: typeof items = [];
  const buyer = (item: { orderLineId: number }) => ({
    orderId: order.orderId,
    orderLineId: item.orderLineId,
    customerId: order.customerId,
  });

  for (const item of items) {
    const got = await claimKeys(tx, item, buyer(item), now);
    keys.push(...got);
    if (got.length < item.units && (await sellsKeys(tx, item.productId))) {
      short.push({ ...item, units: item.units - got.length });
    }
  }

  const owed: { productId: number; units: number }[] = [];
  // In product order, so two orders short of the same two products lock them the same way round.
  for (const item of short.sort((a, b) => a.productId - b.productId)) {
    await lockKeyPool(tx, item.productId);
    // Keys may have been loaded while we waited.
    const got = await claimKeys(tx, item, buyer(item), now);
    keys.push(...got);
    const units = item.units - got.length;
    if (units === 0) continue;
    await tx.insert(owedLicenceKeys).values({
      orgId: order.orgId,
      orderId: order.orderId,
      orderLineId: item.orderLineId,
      productId: item.productId,
      variantId: item.variantId,
      units,
    });
    owed.push({ productId: item.productId, units });
  }
  return { keys, owed };
}

/**
 * Hands a product's free keys to the orders still waiting for one, oldest order
 * first. Call it in the transaction that frees or loads keys; the caller emails
 * the orders returned, once that has committed.
 */
export async function settleOwedKeys(tx: DbHandle, productId: number, now = new Date()): Promise<{ orderId: number; keys: number }[]> {
  await lockKeyPool(tx, productId);
  const waiting = await tx
    .select({ id: owedLicenceKeys.id, orderId: owedLicenceKeys.orderId })
    .from(owedLicenceKeys)
    .where(eq(owedLicenceKeys.productId, productId))
    .orderBy(asc(owedLicenceKeys.orderId), asc(owedLicenceKeys.id));
  if (waiting.length === 0) return [];

  let free = await availableKeys(tx, productId);
  const settled = new Map<number, number>();
  for (const { id, orderId } of waiting) {
    if (free === 0) break;
    const [order] = await tx.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, orderId)).for("update");
    // Read again: a refund may have cancelled it while we waited for the order.
    const [owed] = await tx.select().from(owedLicenceKeys).where(eq(owedLicenceKeys.id, id)).for("update");
    if (!order || !owed) continue;
    const got = await claimKeys(tx, owed, { orderId, orderLineId: owed.orderLineId, customerId: order.customerId }, now);
    if (got.length === 0) continue;
    await reduceOwed(tx, id, owed.units - got.length);
    free -= got.length;
    settled.set(orderId, (settled.get(orderId) ?? 0) + got.length);
  }

  if (settled.size > 0) {
    await tx.insert(orderEvents).values(
      [...settled].map(([orderId, n]) => ({
        orderId,
        type: "note" as const,
        message: `Gave this order ${n} licence ${n === 1 ? "key" : "keys"} it was owed.`,
        data: { licenceKeysIssued: n },
        visibility: "internal" as const,
        actorType: "system" as const,
        actorLabel: "Markii",
      })),
    );
  }
  return [...settled].map(([orderId, keys]) => ({ orderId, keys }));
}

/**
 * The hourly safety net: a sale that found every key held by another, unfinished
 * sale is owed one that may have been freed since.
 */
export async function settleWaitingOrders(onlyOrgId?: string): Promise<number[]> {
  const waiting = await db
    .selectDistinct({ id: owedLicenceKeys.productId })
    .from(owedLicenceKeys)
    .innerJoin(
      licenceKeys,
      and(eq(licenceKeys.productId, owedLicenceKeys.productId), isNull(licenceKeys.assignedAt), isNull(licenceKeys.revokedAt)),
    )
    .where(onlyOrgId ? eq(owedLicenceKeys.orgId, onlyOrgId) : undefined);
  const orderIds: number[] = [];
  for (const { id } of waiting) {
    const settled = await db.transaction((tx) => settleOwedKeys(tx, id));
    orderIds.push(...settled.map((s) => s.orderId));
  }
  return [...new Set(orderIds)];
}

async function reduceOwed(tx: DbHandle, id: number, units: number): Promise<void> {
  if (units > 0) await tx.update(owedLicenceKeys).set({ units }).where(eq(owedLicenceKeys.id, id));
  else await tx.delete(owedLicenceKeys).where(eq(owedLicenceKeys.id, id));
}

/** Keys that can still be sold, every option's included. */
export async function availableKeys(tx: DbHandle, productId: number): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(licenceKeys)
    .where(and(eq(licenceKeys.productId, productId), isNull(licenceKeys.assignedAt), isNull(licenceKeys.revokedAt)));
  return Number(row?.n ?? 0);
}

/** Keys a customer holds, or is still owed. A product with any cannot be deleted. */
export async function keysPromised(tx: DbHandle, productId: number): Promise<{ sold: number; owed: number }> {
  // Locked, so a sale claiming one right now is waited for and counted rather than missed.
  const keys = await tx
    .select({ id: licenceKeys.id })
    .from(licenceKeys)
    .where(and(eq(licenceKeys.productId, productId), isNotNull(licenceKeys.assignedAt), isNull(licenceKeys.revokedAt)))
    .for("update");
  const [row] = await tx
    .select({ units: sql<number>`coalesce(sum(${owedLicenceKeys.units}), 0)::int` })
    .from(owedLicenceKeys)
    .where(eq(owedLicenceKeys.productId, productId));
  return { sold: keys.length, owed: Number(row?.units ?? 0) };
}

export async function owedForOrder(tx: DbHandle, orderId: number) {
  return tx
    .select({
      orderLineId: owedLicenceKeys.orderLineId,
      productId: owedLicenceKeys.productId,
      productName: products.name,
      units: owedLicenceKeys.units,
    })
    .from(owedLicenceKeys)
    .innerJoin(products, eq(products.id, owedLicenceKeys.productId))
    .where(eq(owedLicenceKeys.orderId, orderId))
    .orderBy(asc(owedLicenceKeys.id));
}

export type KeyTakeBack = { keyIds: number[]; owed: { id: number; unitsLeft: number }[]; owedCancelled: number };

/**
 * What a refund takes back: down to one key per unit the customer still has, on
 * each line refunded. Pass the lines **as they were before** this refund.
 *
 * Keys the merchant chose go first, then any still owed, then the last ones given
 * out. Worked out before any money moves, so a wrong choice refuses the refund
 * rather than half-finishing it. `takeBackKeys` then does it.
 */
export async function planKeyTakeBack(
  tx: DbHandle,
  orderId: number,
  refunded: { line: Pick<OrderLine, "id" | "title" | "productId" | "quantity" | "quantityRefunded" | "addOns">; units: number }[],
  chosenIds: number[] = [],
): Promise<KeyTakeBack> {
  const plan: KeyTakeBack = { keyIds: [], owed: [], owedCancelled: 0 };
  const owed = await tx.select().from(owedLicenceKeys).where(eq(owedLicenceKeys.orderId, orderId)).orderBy(asc(owedLicenceKeys.id)).for("update");
  const held = await tx
    .select({ id: licenceKeys.id, orderLineId: licenceKeys.orderLineId, productId: licenceKeys.productId })
    .from(licenceKeys)
    .where(and(eq(licenceKeys.orderId, orderId), isNull(licenceKeys.revokedAt)))
    .orderBy(sql`${licenceKeys.assignedAt} desc`, sql`${licenceKeys.id} desc`)
    .for("update");

  const chosen = new Set(chosenIds);
  for (const { line, units } of refunded) {
    const left = line.quantity - line.quantityRefunded - units;
    const bought = [line.productId, ...line.addOns.map((a) => a.productId)];
    const lineKeys = held.filter((k) => k.orderLineId === line.id);
    const lineOwed = owed.filter((o) => o.orderLineId === line.id);

    for (const productId of new Set([...lineKeys, ...lineOwed].map((x) => x.productId))) {
      const keys = lineKeys.filter((k) => k.productId === productId);
      const waiting = lineOwed.filter((o) => o.productId === productId);
      const keeps = left * bought.filter((id) => id === productId).length;
      let over = keys.length + waiting.reduce((n, o) => n + o.units, 0) - keeps;

      const picked = keys.filter((k) => chosen.delete(k.id));
      if (picked.length > Math.max(over, 0)) {
        throw badRequest(
          `You chose ${picked.length} licence keys for "${line.title}", but this refund takes back ${Math.max(over, 0)}.`,
        );
      }
      plan.keyIds.push(...picked.map((k) => k.id));
      over -= picked.length;

      for (const o of waiting) {
        if (over <= 0) break;
        const cut = Math.min(over, o.units);
        plan.owed.push({ id: o.id, unitsLeft: o.units - cut });
        plan.owedCancelled += cut;
        over -= cut;
      }
      if (over > 0) plan.keyIds.push(...keys.filter((k) => !picked.includes(k)).slice(0, over).map((k) => k.id));
    }
  }
  if (chosen.size > 0) {
    throw badRequest("A chosen licence key is not one the customer holds on an item being refunded", { licenceKeyIds: [...chosen] });
  }
  return plan;
}

export async function takeBackKeys(tx: DbHandle, plan: KeyTakeBack, now = new Date()): Promise<void> {
  if (plan.keyIds.length > 0) await tx.update(licenceKeys).set({ revokedAt: now }).where(inArray(licenceKeys.id, plan.keyIds));
  for (const o of plan.owed) await reduceOwed(tx, o.id, o.unitsLeft);
}
