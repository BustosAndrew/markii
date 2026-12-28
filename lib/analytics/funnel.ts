import "server-only";

import { and, asc, count, desc, eq, gte, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { salesBySource, unitsSoldIn, type Sales } from "../commerce/sales";
import { agentTraffic, db, orders, products, searchTerms, shopEvents, sites } from "../db";
import { pageViewsCountedFrom } from "../retention";
import { siteScope } from "../tenancy";
import { isTrafficSource, SOURCES, type SourceKind } from "../traffic-source";

/**
 * How shoppers get from looking at a product to buying it (D161).
 *
 * **Every step is counted over the same days**, which start no earlier than the day
 * Markii began to count carts. Page views and orders go back further, and next to
 * a cart count that does not, they would show a store losing nearly everyone.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_DAYS = 28;

type Range = { orgId: string; siteId?: number; from: Date; to: Date };

const within = (r: Range, siteId: AnyPgColumn, at: AnyPgColumn): SQL =>
  and(siteScope(r.orgId, siteId), r.siteId ? eq(siteId, r.siteId) : undefined, gte(at, r.from), lte(at, r.to))!;

/** When Markii began to count carts, or null when it has not seen one. The first row is the oldest. */
export async function cartsCountedFrom(): Promise<Date | null> {
  const [first] = await db.select({ at: shopEvents.createdAt }).from(shopEvents).orderBy(asc(shopEvents.id)).limit(1);
  return first?.at ?? null;
}

/** People only: `Other` is every visitor Markii does not recognise as an assistant or a search engine. */
const byPeople = eq(agentTraffic.agentName, "Other");

type Stages = { views: number; carts: number; checkouts: number; orders: number };

async function stages(r: Range): Promise<Stages> {
  const [[views], events, sold] = await Promise.all([
    db
      .select({ n: count() })
      .from(agentTraffic)
      .where(and(within(r, agentTraffic.siteId, agentTraffic.createdAt), byPeople, isNotNull(agentTraffic.productId))),
    db
      .select({ kind: shopEvents.kind, n: count() })
      .from(shopEvents)
      .where(within(r, shopEvents.siteId, shopEvents.createdAt))
      .groupBy(shopEvents.kind),
    salesBySource(within(r, orders.siteId, orders.createdAt)),
  ]);
  const of = (kind: string) => Number(events.find((e) => e.kind === kind)?.n ?? 0);
  return { views: Number(views.n), carts: of("cart"), checkouts: of("checkout"), orders: sold.orderCount };
}

export type SourceRow = {
  /** Null for "not known". */
  source: string | null;
  name: string;
  kind: SourceKind | null;
  /** Pages opened from there. Null for "not known", which is most of what a shop's pages see. */
  visits: number | null;
  carts: number;
  checkouts: number;
  orders: number;
  sales: Sales["sales"];
};

async function bySource(r: Range): Promise<SourceRow[]> {
  const [visits, events, sold] = await Promise.all([
    db
      .select({ source: agentTraffic.source, n: count() })
      .from(agentTraffic)
      .where(and(within(r, agentTraffic.siteId, agentTraffic.createdAt), byPeople, isNotNull(agentTraffic.source)))
      .groupBy(agentTraffic.source),
    db
      .select({ source: shopEvents.source, kind: shopEvents.kind, n: count() })
      .from(shopEvents)
      .where(within(r, shopEvents.siteId, shopEvents.createdAt))
      .groupBy(shopEvents.source, shopEvents.kind),
    salesBySource(within(r, orders.siteId, orders.createdAt)),
  ]);
  const keys = new Set<string | null>([
    ...visits.map((v) => v.source),
    ...events.map((e) => e.source),
    ...[...sold.bySource].filter(([, s]) => s.orderCount > 0).map(([k]) => k),
  ]);
  const rows = [...keys].map((source): SourceRow => {
    const known = isTrafficSource(source) ? SOURCES[source] : null;
    const events_ = (kind: string) => Number(events.find((e) => e.source === source && e.kind === kind)?.n ?? 0);
    const s = sold.bySource.get(source);
    return {
      source,
      name: known?.name ?? "Not known",
      kind: known?.kind ?? null,
      visits: source === null ? null : Number(visits.find((v) => v.source === source)?.n ?? 0),
      carts: events_("cart"),
      checkouts: events_("checkout"),
      orders: s?.orderCount ?? 0,
      sales: s?.sales ?? [],
    };
  });
  // "Not known" last: it is a remainder, not a place.
  return rows.sort(
    (a, b) =>
      Number(a.source === null) - Number(b.source === null) ||
      b.orders - a.orders || b.carts - a.carts || (b.visits ?? 0) - (a.visits ?? 0) || a.name.localeCompare(b.name),
  );
}

export type ViewedProduct = { productId: number; name: string; slug: string; siteName: string; views: number; sold: number };

async function mostViewed(r: Range): Promise<ViewedProduct[]> {
  const views = db
    .select({ productId: agentTraffic.productId, n: count().as("n") })
    .from(agentTraffic)
    .where(and(within(r, agentTraffic.siteId, agentTraffic.createdAt), byPeople, isNotNull(agentTraffic.productId)))
    .groupBy(agentTraffic.productId)
    .orderBy(desc(count()))
    .limit(10)
    .as("viewed");
  const rows = await db
    .select({
      productId: products.id,
      name: products.name,
      slug: products.slug,
      siteName: sites.name,
      views: views.n,
      sold: sql<string>`coalesce(sold.units, 0)`,
    })
    .from(views)
    .innerJoin(products, eq(products.id, views.productId))
    .innerJoin(sites, eq(sites.id, products.siteId))
    .leftJoin(unitsSoldIn(within(r, orders.siteId, orders.createdAt)), sql`sold.product_id = ${products.id}`)
    .orderBy(desc(views.n), asc(products.id));
  return rows.map((p) => ({ ...p, views: Number(p.views), sold: Number(p.sold) }));
}

export type SalesFunnel = {
  from: string;
  to: string;
  /** When counting of carts began, if that is why the period starts later than asked. */
  countedFrom: string | null;
  /** Null when Markii has not counted anything yet. */
  stages: Stages | null;
  /** The same number of days just before. Null when Markii was not counting for all of them. */
  previous: Stages | null;
  sources: SourceRow[];
  products: ViewedProduct[];
  /** Completed x402 orders, left out of everything here. */
  testOrderCount: number;
};

export async function salesFunnel(input: { orgId: string; siteId?: number; from?: Date; to?: Date }, now = new Date()): Promise<SalesFunnel> {
  const to = input.to && input.to < now ? input.to : now;
  const asked = pageViewsCountedFrom(input.from ?? new Date(to.getTime() - DEFAULT_DAYS * DAY_MS), now);
  const began = await cartsCountedFrom();
  if (!began || began > to) {
    return { from: asked.toISOString(), to: to.toISOString(), countedFrom: null, stages: null, previous: null, sources: [], products: [], testOrderCount: 0 };
  }
  const late = began > asked;
  const range: Range = { orgId: input.orgId, siteId: input.siteId, from: late ? began : asked, to };
  const before = new Date(range.from.getTime() - (to.getTime() - range.from.getTime()));
  const [now_, previous, sources, viewed, sold] = await Promise.all([
    stages(range),
    !late && before >= began ? stages({ ...range, from: before, to: new Date(range.from.getTime() - 1) }) : null,
    bySource(range),
    mostViewed(range),
    salesBySource(within(range, orders.siteId, orders.createdAt)),
  ]);
  return {
    from: range.from.toISOString(),
    to: to.toISOString(),
    countedFrom: late ? began.toISOString() : null,
    stages: now_,
    previous,
    sources,
    products: viewed,
    testOrderCount: sold.testOrderCount,
  };
}

export type SearchTermRow = { term: string; searches: number; found: number; lastAt: string };
export type StoreSearches = {
  from: string;
  to: string;
  /** Null when no search has been counted on any store yet. */
  total: number | null;
  top: SearchTermRow[];
  /** Searches that found nothing the last time they were made. */
  nothing: SearchTermRow[];
};

/** What shoppers and assistants typed into a store's search. Whole days in UTC, which is how they are counted. */
export async function storeSearches(input: { orgId: string; siteId?: number; from?: Date; to?: Date; limit?: number }, now = new Date()): Promise<StoreSearches> {
  const to = input.to && input.to < now ? input.to : now;
  const from = pageViewsCountedFrom(input.from ?? new Date(to.getTime() - DEFAULT_DAYS * DAY_MS), now);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const where = and(
    siteScope(input.orgId, searchTerms.siteId),
    input.siteId ? eq(searchTerms.siteId, input.siteId) : undefined,
    gte(searchTerms.day, day(from)),
    lte(searchTerms.day, day(to)),
  );
  const searches = sql<string>`sum(${searchTerms.searches})`;
  /** The answer it gave last: a product added since fixes a search that used to find nothing. */
  const found = sql<number>`(array_agg(${searchTerms.found} order by ${searchTerms.lastAt} desc))[1]`;
  const list = (having?: SQL) =>
    db
      .select({ term: searchTerms.term, searches, found, lastAt: sql<string>`max(${searchTerms.lastAt})` })
      .from(searchTerms)
      .where(where)
      .groupBy(searchTerms.term)
      .having(having)
      .orderBy(sql`2 desc`, asc(searchTerms.term))
      .limit(input.limit ?? 20);
  const [[any], [all], top, nothing] = await Promise.all([
    db.select({ id: searchTerms.id }).from(searchTerms).limit(1),
    db.select({ n: sql<string>`coalesce(sum(${searchTerms.searches}), 0)` }).from(searchTerms).where(where),
    list(),
    list(sql`${found} = 0`),
  ]);
  const row = (r: (typeof top)[number]): SearchTermRow => ({
    term: r.term,
    searches: Number(r.searches),
    found: Number(r.found),
    lastAt: new Date(r.lastAt).toISOString(),
  });
  return { from: from.toISOString(), to: to.toISOString(), total: any ? Number(all.n) : null, top: top.map(row), nothing: nothing.map(row) };
}
