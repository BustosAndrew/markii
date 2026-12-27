import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import {
  collectionProducts,
  collections,
  db,
  products,
  type Collection,
  type Product,
} from "../db";
import { siteScope, type OrgId } from "../tenancy";
import { collectionOrderBy, rulesToCondition } from "./collections";
import { unitsSold } from "./sales";

/**
 * Membership resolution for collections (§18.2).
 *
 * Manual collections read their join table; automated ones evaluate their rules
 * against the catalog at read time. Rule results are **not** materialised — a
 * cached membership goes stale the moment a product's price or stock changes,
 * and a "Under £20" collection showing a £30 item is worse than a slower query.
 */

/**
 * Products in a collection, honouring its type and sort order. `manual` is the
 * order they were put in for a hand-picked one, and the order they were added to
 * the store for a rule-based one.
 */
export async function membersOf(
  collection: Collection,
  limit = 100,
  offset = 0,
  /** What a shopper may see. Asked of the database, so a page of a long list is never short. */
  { enabledOnly = false }: { enabledOnly?: boolean } = {},
): Promise<Product[]> {
  const { siteId, sortOrder } = collection;
  const picked = collection.type === "manual";
  const { condition } = picked ? { condition: null } : rulesToCondition(collection.rules, collection.rulesMatch);
  // No usable rules means an empty collection, never the whole catalog. Widening
  // is the dangerous direction to fail in.
  if (!picked && !condition) return [];

  let query = db.select({ product: products }).from(products).$dynamic();
  if (picked) {
    query = query.innerJoin(
      collectionProducts,
      and(eq(collectionProducts.productId, products.id), eq(collectionProducts.collectionId, collection.id)),
    );
  }
  if (sortOrder === "best_selling") query = query.leftJoin(unitsSold(siteId), sql`sold.product_id = ${products.id}`);

  const order =
    sortOrder !== "manual"
      ? collectionOrderBy(sortOrder)
      : [...(picked ? [asc(collectionProducts.position)] : []), asc(products.id)];
  const rows = await query
    .where(and(eq(products.siteId, siteId), condition ?? undefined, enabledOnly ? eq(products.enabled, true) : undefined))
    /** The id last, so equal prices or names cannot move a product between pages. */
    .orderBy(...order, asc(products.id))
    .limit(limit)
    .offset(offset);
  return rows.map((r) => r.product);
}

/**
 * Which of `productIds` each collection holds, by collection id. **For any question
 * of the form "is this product in that collection?"**: `collection_products` alone
 * answers it for hand-picked collections only, which is how a discount on a
 * rule-based one never applied (D95).
 *
 * With `forCartId`, a cart paying for the last one does not take it out of an "in
 * stock" collection, and with it the shopper's own discount.
 */
export async function membersAmong(
  list: Collection[],
  productIds: number[],
  forCartId?: number,
): Promise<Map<number, Set<number>>> {
  const members = new Map(list.map((c) => [c.id, new Set<number>()]));
  if (list.length === 0 || productIds.length === 0) return members;

  const manual = list.filter((c) => c.type === "manual").map((c) => c.id);
  if (manual.length > 0) {
    const rows = await db
      .select({ collectionId: collectionProducts.collectionId, productId: collectionProducts.productId })
      .from(collectionProducts)
      .where(and(inArray(collectionProducts.collectionId, manual), inArray(collectionProducts.productId, productIds)));
    for (const r of rows) members.get(r.collectionId)?.add(r.productId);
  }

  for (const c of list.filter((c) => c.type === "automated")) {
    const { condition } = rulesToCondition(c.rules, c.rulesMatch, forCartId);
    // As in `membersOf`: no usable rules is an empty collection, never the whole catalog.
    if (!condition) continue;
    const rows = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.siteId, c.siteId), inArray(products.id, productIds), condition));
    for (const r of rows) members.get(c.id)?.add(r.id);
  }
  return members;
}

/** Member counts for a page of collections, in as few queries as the two types allow. */
export async function countMembers(
  list: Collection[],
  { enabledOnly = false }: { enabledOnly?: boolean } = {},
): Promise<Map<number, number>> {
  const visible = enabledOnly ? eq(products.enabled, true) : undefined;
  const counts = new Map<number, number>();
  const manual = list.filter((c) => c.type === "manual");
  const automated = list.filter((c) => c.type === "automated");

  if (manual.length > 0) {
    const rows = await db
      .select({ collectionId: collectionProducts.collectionId, c: count() })
      .from(collectionProducts)
      .innerJoin(products, eq(products.id, collectionProducts.productId))
      .where(and(inArray(collectionProducts.collectionId, manual.map((c) => c.id)), visible))
      .groupBy(collectionProducts.collectionId);
    for (const r of rows) counts.set(r.collectionId, Number(r.c));
  }

  // Automated collections each need their own count: the rules differ per row,
  // so there is no single grouped query that answers all of them.
  for (const c of automated) {
    const { condition } = rulesToCondition(c.rules, c.rulesMatch);
    if (!condition) {
      counts.set(c.id, 0);
      continue;
    }
    const [row] = await db
      .select({ c: count() })
      .from(products)
      .where(and(eq(products.siteId, c.siteId), condition, visible));
    counts.set(c.id, Number(row?.c ?? 0));
  }

  for (const c of list) if (!counts.has(c.id)) counts.set(c.id, 0);
  return counts;
}

/** Resolve by numeric id or handle, org-scoped. `handle` needs `siteId` to disambiguate. */
export async function resolveCollection(
  idOrHandle: string,
  orgId: OrgId,
  siteId?: number,
): Promise<Collection | null> {
  const isNumeric = /^\d+$/.test(idOrHandle);
  const base = isNumeric
    ? eq(collections.id, Number(idOrHandle))
    : siteId != null
      ? and(eq(collections.handle, idOrHandle), eq(collections.siteId, siteId))!
      : eq(collections.handle, idOrHandle);

  const [row] = await db
    .select()
    .from(collections)
    .where(and(base, siteScope(orgId, collections.siteId)))
    .limit(1);
  return row ?? null;
}
