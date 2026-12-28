import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { badRequest, conflict, dateRange, enumParam, intParam, notFound, tenantBaseUrl } from "@/lib/api";
import {
  licenceKeys,
  agentTraffic,
  categories,
  collections,
  db,
  digitalAssets,
  membershipTiers,
  orders,
  productDigitalAssets,
  products,
  sites,
  type Category,
  type DbHandle,
  type Order,
  type Product,
  type Site,
} from "@/lib/db";
import { ownSites, siteScope, siteScopeForStaff, type OrgId } from "@/lib/tenancy";
import { liveStockFor } from "@/lib/commerce/live-stock";
import { orderIdsOf } from "@/lib/commerce/guest-customers";
import { hasItemLike, orderIdsWithProduct } from "@/lib/commerce/order-items";
import { salesTotals } from "@/lib/commerce/sales";
import { storeCurrencies } from "@/lib/commerce/store-currency";
import { pageViewsCountedFrom } from "@/lib/retention";
import { freeSlug, slugify } from "@/lib/slug";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

// ---------- URLs ----------

/**
 * Where this storefront actually answers.
 *
 * **A custom domain counts only once it is verified.** An unverified claim is a
 * hostname a merchant typed; `resolveCustomDomain` will not route it, so
 * returning it here would print a URL that 404s — in the dashboard, in order
 * confirmation emails, in `llms.txt`, and in every JSON-LD `url` an agent reads.
 * The Markii subdomain always works, so it is the honest fallback.
 */
export function storefrontUrl(site: Pick<Site, "slug" | "customDomain" | "domainStatus">): string {
  if (site.customDomain && site.domainStatus === "verified") {
    return `https://${site.customDomain}`;
  }
  return tenantBaseUrl(site.slug);
}

// ---------- resolvers (id or slug) ----------

/** Null when it cannot be an id: not all digits, or more than the column holds. */
const asId = (s: string): number | null => (/^\d{1,10}$/.test(s) && Number(s) <= 2_147_483_647 ? Number(s) : null);

/**
 * Resolvers take `orgId` as a **required** argument. There is no unscoped
 * variant, so "forgot the org filter" is not a mistake this file permits.
 *
 * All three answer `404`, never `403`, for a row belonging to another org.
 * A 403 would confirm the id exists, turning these into an enumeration oracle
 * across tenants.
 *
 * **"1984" can be an id or the address of a product with that name** (D125). A
 * caller that names the store is following a link, so the address wins there;
 * one that does not is using an id, so the id wins. It was always read as an id,
 * so such a product could not be opened, or another one opened in its place.
 */

export async function resolveSite(idOrSlug: string, orgId: OrgId): Promise<Site> {
  const id = asId(idOrSlug);
  const [row] = await db
    .select()
    .from(sites)
    .where(and(id === null ? eq(sites.slug, idOrSlug) : or(eq(sites.id, id), eq(sites.slug, idOrSlug)), ownSites(orgId)))
    .orderBy(desc(sql`${sites.id} = ${id ?? 0}`))
    .limit(1);
  if (!row) throw notFound("Site");
  return row;
}

/** The rows `idOrSlug` could mean, and which of them it does (above). */
function idOrSlugMatches(t: typeof products | typeof categories, idOrSlug: string, siteId?: number): SQL {
  const id = asId(idOrSlug);
  const bySlug = and(eq(t.slug, idOrSlug), siteId != null ? eq(t.siteId, siteId) : undefined)!;
  return id === null ? bySlug : or(eq(t.id, id), bySlug)!;
}

function idOrSlugOrder(t: typeof products | typeof categories, idOrSlug: string, siteId?: number): SQL[] {
  const id = asId(idOrSlug);
  if (id === null) return [];
  return [desc(siteId != null ? sql`${t.slug} = ${idOrSlug} and ${t.siteId} = ${siteId}` : sql`${t.id} = ${id}`)];
}

export async function resolveCategory(
  idOrSlug: string,
  orgId: OrgId,
  siteId?: number,
): Promise<Category> {
  const [row] = await db
    .select()
    .from(categories)
    .where(and(idOrSlugMatches(categories, idOrSlug, siteId), siteScope(orgId, categories.siteId)))
    .orderBy(...idOrSlugOrder(categories, idOrSlug, siteId))
    .limit(1);
  if (!row) throw notFound("Category");
  return row;
}

export async function resolveProduct(
  idOrSlug: string,
  orgId: OrgId,
  siteId?: number,
): Promise<Product> {
  const [row] = await db
    .select()
    .from(products)
    .where(and(idOrSlugMatches(products, idOrSlug, siteId), siteScope(orgId, products.siteId)))
    .orderBy(...idOrSlugOrder(products, idOrSlug, siteId))
    .limit(1);
  if (!row) throw notFound("Product");
  return row;
}

// ---------- refs ----------

export const siteRef = (s: Site) => ({ id: s.id, name: s.name, slug: s.slug });
export const categoryRef = (c: Category) => ({
  id: c.id,
  name: c.name,
  slug: c.slug,
  parentId: c.parentId,
});
export const productRef = (p: Product) => ({
  id: p.id,
  name: p.name,
  slug: p.slug,
  priceCents: p.priceCents,
  images: p.images,
});

async function sitesById(ids: number[]): Promise<Map<number, Site>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(sites).where(sql`${sites.id} in ${ids}`);
  return new Map(rows.map((s) => [s.id, s]));
}

async function categoriesById(ids: number[]): Promise<Map<number, Category>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(categories).where(sql`${categories.id} in ${ids}`);
  return new Map(rows.map((c) => [c.id, c]));
}

async function productsById(ids: number[], where?: SQL): Promise<Map<number, Product>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(products).where(and(sql`${products.id} in ${ids}`, where));
  return new Map(rows.map((p) => [p.id, p]));
}

const uniq = (ns: (number | null)[]) => [...new Set(ns.filter((n): n is number => n != null))];

// ---------- serializers ----------

export async function serializeSites(list: Site[]) {
  const ids = list.map((s) => s.id);
  const prodCounts = new Map<number, number>();
  const catCounts = new Map<number, number>();
  if (ids.length > 0) {
    const pc = await db
      .select({ siteId: products.siteId, c: count() })
      .from(products)
      .where(sql`${products.siteId} in ${ids}`)
      .groupBy(products.siteId);
    for (const r of pc) prodCounts.set(r.siteId, Number(r.c));
    const cc = await db
      .select({ siteId: categories.siteId, c: count() })
      .from(categories)
      .where(sql`${categories.siteId} in ${ids}`)
      .groupBy(categories.siteId);
    for (const r of cc) catCounts.set(r.siteId, Number(r.c));
  }
  const currencies = await storeCurrencies(ids);
  return list.map((s) => {
    /**
     * The verification token is dropped rather than serialized. It is not a
     * secret — it ends up in public DNS — but it belongs to one screen, and a
     * field that appears on every site payload gets read, cached, and eventually
     * relied on somewhere it was never meant to be. `GET /api/sites/:id/domain`
     * is where it is needed and where it is served.
     */
    const rest: Omit<Site, "domainVerificationToken" | "nextOrderNumber"> & {
      domainVerificationToken?: string | null;
      nextOrderNumber?: number;
    } = { ...s };
    delete rest.domainVerificationToken;
    // The database's own counter.
    delete rest.nextOrderNumber;
    return {
      ...rest,
      themeId: s.themeId ?? "studio",
      productCount: prodCounts.get(s.id) ?? 0,
      /** What its products are priced in, main one first (D122). Its organization's while it has none. */
      currencies: currencies.get(s.id) ?? [],
      categoryCount: catCounts.get(s.id) ?? 0,
      /** Verified-only. An unverified claim routes nothing, so it is not a URL. */
      storefrontUrl: storefrontUrl(s),
    };
  });
}

export async function serializeSite(site: Site) {
  const [s] = await serializeSites([site]);
  return s;
}

export async function serializeProducts(list: Product[]) {
  const siteMap = await sitesById(uniq(list.map((p) => p.siteId)));
  const catMap = await categoriesById(uniq(list.map((p) => p.categoryId)));
  const live = await liveStockFor(list.map((p) => p.id));
  return list.map((p) => {
    const site = siteMap.get(p.siteId);
    const cat = p.categoryId != null ? catMap.get(p.categoryId) : undefined;
    const l = live.get(p.id);
    return {
      ...p,
      /**
       * What can sell now — the storefront's number (`lib/commerce/live-stock.ts`).
       * `stock` stays the stored counter, which is what a save writes; once a
       * product has variants nothing reads it, so screens show this instead.
       */
      availableStock: l?.stock ?? p.stock,
      continueSelling: !p.trackStock || (l?.continueSelling ?? false),
      stockTrackedBy: l ? ("variants" as const) : ("product" as const),
      site: site ? siteRef(site) : null,
      category: cat ? categoryRef(cat) : null,
    };
  });
}

export async function serializeProductDetail(p: Product) {
  const [base] = await serializeProducts([p]);
  const relatedIds = uniq([...p.suggestedProductIds, ...p.addOns.map((a) => a.productId)]);
  // This store's only: the ids are whatever was sent, and used to show any merchant's product (D124).
  const related = await productsById(relatedIds, eq(products.siteId, p.siteId));
  const attachments = await db
    .select({
      attachmentId: productDigitalAssets.id,
      assetId: digitalAssets.id,
      fileName: digitalAssets.fileName,
      contentType: digitalAssets.contentType,
      sizeBytes: digitalAssets.sizeBytes,
      label: digitalAssets.label,
      variantId: productDigitalAssets.variantId,
      position: productDigitalAssets.position,
    })
    .from(productDigitalAssets)
    .innerJoin(digitalAssets, eq(digitalAssets.id, productDigitalAssets.assetId))
    .where(eq(productDigitalAssets.productId, p.id))
    .orderBy(asc(productDigitalAssets.position), asc(productDigitalAssets.id));
  // Counts only — a key is the thing being sold, and no read returns one.
  const [keys] = await db
    .select({
      total: count(),
      available: sql<number>`count(*) filter (where ${licenceKeys.assignedAt} is null and ${licenceKeys.revokedAt} is null)::int`,
      takenBack: sql<number>`count(*) filter (where ${licenceKeys.revokedAt} is not null)::int`,
      owed: sql<number>`(select coalesce(sum(units), 0) from owed_licence_keys where product_id = ${p.id})::int`,
    })
    .from(licenceKeys)
    .where(eq(licenceKeys.productId, p.id));
  return {
    ...base,
    licenceKeys: {
      available: Number(keys?.available ?? 0),
      total: Number(keys?.total ?? 0),
      takenBack: Number(keys?.takenBack ?? 0),
      owed: Number(keys?.owed ?? 0),
    },
    digitalAssets: attachments,
    suggestedProducts: p.suggestedProductIds
      .map((id) => related.get(id))
      .filter((x): x is Product => !!x)
      .map(productRef),
    addOns: p.addOns.map((a) => {
      const prod = related.get(a.productId);
      return {
        ...a,
        product: prod
          ? {
              ...productRef(prod),
              enabled: prod.enabled,
              currency: prod.currency,
              requiresTierId: prod.requiresTierId,
              grantsRenewalInterval: prod.grantsRenewalInterval,
            }
          : null,
      };
    }),
  };
}

export async function serializeCategories(list: Category[]) {
  const siteMap = await sitesById(uniq(list.map((c) => c.siteId)));
  const parentMap = await categoriesById(uniq(list.map((c) => c.parentId)));
  const ids = list.map((c) => c.id);
  const prodCounts = new Map<number, number>();
  if (ids.length > 0) {
    const pc = await db
      .select({ categoryId: products.categoryId, c: count() })
      .from(products)
      .where(sql`${products.categoryId} in ${ids}`)
      .groupBy(products.categoryId);
    for (const r of pc) if (r.categoryId != null) prodCounts.set(r.categoryId, Number(r.c));
  }
  return list.map((c) => {
    const site = siteMap.get(c.siteId);
    const parent = c.parentId != null ? parentMap.get(c.parentId) : undefined;
    return {
      ...c,
      productCount: prodCounts.get(c.id) ?? 0,
      site: site ? siteRef(site) : null,
      parent: parent ? { id: parent.id, name: parent.name, slug: parent.slug } : null,
    };
  });
}

export async function serializeCategoryDetail(c: Category) {
  const [base] = await serializeCategories([c]);
  const children = await db
    .select({ id: categories.id, name: categories.name, slug: categories.slug })
    .from(categories)
    .where(eq(categories.parentId, c.id));
  return { ...base, children };
}

export async function serializeOrders(list: Order[]) {
  const siteMap = await sitesById(uniq(list.map((o) => o.siteId)));
  const prodMap = await productsById(uniq(list.map((o) => o.productId)));
  return list.map((o) => {
    const site = o.siteId != null ? siteMap.get(o.siteId) : undefined;
    const prod = o.productId != null ? prodMap.get(o.productId) : undefined;
    return {
      id: o.id,
      /** What people see, counted per store (D167). `id` is what every route and action takes. */
      number: o.number,
      siteId: o.siteId,
      productId: o.productId,
      quantity: o.quantity,
      status: o.status,
      amountCents: o.amountCents,
      currency: o.currency,
      provider: o.provider,
      txHash: o.txHash,
      /**
       * §18.7. Added beside the v1 fields rather than replacing them — `status`
       * keeps its original meaning (the payment outcome) and existing screens
       * that branch on it are untouched. Money and fulfillment are separate axes.
       */
      financialStatus: o.financialStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      subtotalMinor: o.subtotalMinor,
      discountMinor: o.discountMinor,
      taxMinor: o.taxMinor,
      shippingMinor: o.shippingMinor,
      refundedMinor: o.refundedMinor,
      email: o.email,
      /** The storefront language it was bought in (D55, §30); null for the store's own. */
      language: o.language,
      cancelledAt: o.cancelledAt,
      cancelReason: o.cancelReason,
      agent: {
        userAgent: o.agentUserAgent,
        name: o.agentName,
        walletAddress: o.agentWalletAddress,
      },
      product: prod ? { id: prod.id, name: prod.name, slug: prod.slug } : null,
      site: site ? siteRef(site) : null,
      createdAt: o.createdAt,
    };
  });
}

// ---------- aggregates ----------

/**
 * Every aggregate is org-scoped. `orgId` is required and first, so an
 * accidental `trafficStats({ from })` is a compile error rather than a query
 * that quietly totals every tenant on the platform.
 */
type RangeOpts = { orgId: OrgId; siteId?: number; from?: Date; to?: Date };

function trafficWhere({ orgId, siteId, from, to }: RangeOpts): SQL | undefined {
  // Org scope is unconditional and first — `siteId` narrows it, never replaces it.
  const conds: SQL[] = [siteScope(orgId, agentTraffic.siteId)];
  if (siteId != null) conds.push(eq(agentTraffic.siteId, siteId));
  conds.push(sql`${agentTraffic.createdAt} >= ${pageViewsCountedFrom(from).toISOString()}`);
  if (to) conds.push(sql`${agentTraffic.createdAt} <= ${to.toISOString()}`);
  return conds.length ? and(...conds) : undefined;
}

export async function trafficStats(opts: RangeOpts) {
  const where = trafficWhere(opts);
  const [totalRow] = await db.select({ c: count() }).from(agentTraffic).where(where);
  const last7dWhere = trafficWhere({
    ...opts,
    from: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
  });
  const [last7dRow] = await db.select({ c: count() }).from(agentTraffic).where(last7dWhere);
  const byDay = await db
    .select({
      date: sql<string>`to_char(${agentTraffic.createdAt}, 'YYYY-MM-DD')`,
      count: count(),
    })
    .from(agentTraffic)
    .where(where)
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const byAgent = await db
    .select({ agentName: agentTraffic.agentName, count: count() })
    .from(agentTraffic)
    .where(where)
    .groupBy(agentTraffic.agentName)
    .orderBy(sql`2 desc`);
  return {
    total: Number(totalRow?.c ?? 0),
    last7d: Number(last7dRow?.c ?? 0),
    byDay: byDay.map((r) => ({ date: r.date, count: Number(r.count) })),
    byAgent: byAgent.map((r) => ({ agentName: r.agentName, count: Number(r.count) })),
  };
}

/** What sold, for an organization or one store, by the date of the order (D83). */
export function salesStats({ orgId, siteId, from, to }: RangeOpts) {
  const conds: SQL[] = [siteScope(orgId, orders.siteId)];
  if (siteId != null) conds.push(eq(orders.siteId, siteId));
  if (from) conds.push(gte(orders.createdAt, from));
  if (to) conds.push(lte(orders.createdAt, to));
  return salesTotals(and(...conds));
}

/** Shared filter set for a site's transaction list and its CSV export. */
export function transactionFilters(siteId: number, sp: URLSearchParams): SQL | undefined {
  const conds: SQL[] = [eq(orders.siteId, siteId)];
  const status = sp.get("status");
  if (status) {
    if (!["pending", "success", "cancel", "failed"].includes(status))
      throw badRequest("invalid status filter");
    conds.push(eq(orders.status, status as "pending" | "success" | "cancel" | "failed"));
  }
  const { from, to } = dateRange(sp);
  if (from) conds.push(gte(orders.createdAt, from));
  if (to) conds.push(lte(orders.createdAt, to));
  const q = sp.get("q");
  if (q) conds.push(or(ilike(products.name, `%${q}%`), hasItemLike(`%${q}%`), ilike(orders.txHash, `%${q}%`))!);
  return and(...conds);
}

// ---------- order list (§13) ----------

const ORDER_STATUSES = ["pending", "success", "cancel", "failed"] as const;
const FINANCIAL_STATUSES = ["pending", "paid", "partially_refunded", "refunded", "voided"] as const;
const FULFILLMENT_STATUSES = [
  "unfulfilled",
  "partially_fulfilled",
  "fulfilled",
  "not_required",
] as const;
const PROVIDERS = ["x402", "stripe", "free"] as const;

/**
 * §13's speculative filters, refused **by name** rather than left unread.
 *
 * Leaving them unread is the same silent no-op as accepting them: a caller
 * asking for `?exception=true` would be handed every order and have no way to
 * know the filter never ran. Each one names what to use instead, or why there is
 * nothing to use.
 */
const UNSUPPORTED_ORDER_FILTERS: Record<string, string> = {
  channelId: "there is no channel model yet (§11 is planned)",
  environment: "orders carry no test/production flag — test orders are excluded at write time",
  exception: "orders carry no exception column; filter on status or fulfillmentStatus instead",
  paymentRail: "use `provider` (x402 | stripe)",
  paymentStatus: "use `financialStatus`",
};

/**
 * Shared filter set for `GET /api/orders` and its CSV export.
 *
 * **Both routes call this or neither is trustworthy.** An export that quietly
 * applied a wider filter than the list it was launched from hands a merchant a
 * file that disagrees with the screen they were reading — and a CSV is what ends
 * up in the accountant's inbox, so it is the copy that has to be right.
 *
 * Scope is built here from the session rather than passed in already-composed,
 * so a caller cannot supply a filter set that forgot its tenancy (`lib/tenancy`).
 *
 * The filters are the columns that exist. §13 was written against a planned
 * schema; `channelId`, `environment`, `paymentRail`, `paymentStatus`, and
 * `exception` have nothing behind them and are refused.
 */
export function orderListFilters(
  scope: { orgId: OrgId; storeIds: number[] | "all" },
  sp: URLSearchParams,
): SQL {
  for (const [name, why] of Object.entries(UNSUPPORTED_ORDER_FILTERS)) {
    if (sp.has(name)) throw badRequest(`${name} is not a supported filter: ${why}`);
  }

  // Org scope first and unconditional; every filter below only narrows it.
  // Staff scoped to a subset of stores never see the rest of the org's orders.
  const conds: SQL[] = [siteScopeForStaff(scope.orgId, scope.storeIds, orders.siteId)];

  const siteId = intParam(sp, "siteId");
  if (siteId != null) conds.push(eq(orders.siteId, siteId));
  const customerId = intParam(sp, "customerId");
  if (customerId != null) conds.push(inArray(orders.id, orderIdsOf(customerId)));
  const productId = intParam(sp, "productId");
  if (productId != null) conds.push(inArray(orders.id, orderIdsWithProduct(productId)));

  const number = intParam(sp, "number");
  if (number != null) conds.push(eq(orders.number, number));

  const status = enumParam(sp, "status", ORDER_STATUSES);
  if (status) conds.push(eq(orders.status, status));
  const financialStatus = enumParam(sp, "financialStatus", FINANCIAL_STATUSES);
  if (financialStatus) conds.push(eq(orders.financialStatus, financialStatus));
  const fulfillmentStatus = enumParam(sp, "fulfillmentStatus", FULFILLMENT_STATUSES);
  if (fulfillmentStatus) conds.push(eq(orders.fulfillmentStatus, fulfillmentStatus));
  const provider = enumParam(sp, "provider", PROVIDERS);
  if (provider) conds.push(eq(orders.provider, provider));

  const { from, to } = dateRange(sp);
  if (from) conds.push(gte(orders.createdAt, from));
  if (to) conds.push(lte(orders.createdAt, to));

  /**
   * `q` searches what a merchant actually has in hand: the order number from a
   * support email, the buyer's address, the transaction hash, the name or SKU of
   * anything on the order.
   * `orders.email` is the copy frozen at checkout, so it still finds the order
   * after the customer record is erased (§18.3).
   *
   * Callers must `leftJoin(products)`: orders from before there were lines are
   * found by their one product's name.
   */
  const q = sp.get("q")?.trim();
  if (q) {
    const like = `%${q}%`;
    const terms: SQL[] = [
      ilike(orders.email, like),
      ilike(orders.txHash, like),
      ilike(products.name, like),
      hasItemLike(like),
      ilike(orders.agentName, like),
    ];
    const number = /^#?(\d{1,9})$/.exec(q)?.[1];
    if (number) terms.push(eq(orders.number, Number(number)));
    conds.push(or(...terms)!);
  }

  return and(...conds)!;
}

// ---------- slug helpers ----------

/**
 * Returns `base`, or `base-2`, `base-3`, … — first slug free on the site.
 *
 * Pass the transaction when writing several in one: without it, a slug the
 * transaction just took still looks free.
 */
export async function uniqueProductSlug(siteId: number, base: string, handle: DbHandle = db): Promise<string> {
  const taken = new Set(
    (
      await handle
        .select({ slug: products.slug })
        .from(products)
        .where(and(eq(products.siteId, siteId), sql`${products.slug} like ${base + "%"}`))
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export async function uniqueCategorySlug(siteId: number, base: string, handle: DbHandle = db): Promise<string> {
  const taken = new Set(
    (
      await handle
        .select({ slug: categories.slug })
        .from(categories)
        .where(and(eq(categories.siteId, siteId), sql`${categories.slug} like ${base + "%"}`))
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

const NAMED = {
  product: { table: products, name: products.name, slug: products.slug, siteId: products.siteId },
  category: { table: categories, name: categories.name, slug: categories.slug, siteId: categories.siteId },
  collection: { table: collections, name: collections.title, slug: collections.handle, siteId: collections.siteId },
  tier: { table: membershipTiers, name: membershipTiers.name, slug: membershipTiers.handle, siteId: membershipTiers.siteId },
} as const;

/**
 * The address for something new that was given a name and no address (D125).
 *
 * Two different names can come to the same address, and in many scripts all of
 * them do, so one that is taken is numbered. **Null when what holds it has this
 * very name, or something else on the store does**: that is the same thing being
 * added again, by a repeated request or a repeated import.
 */
export async function addressFor(
  kind: keyof typeof NAMED,
  siteId: number,
  name: string,
  handle: DbHandle = db,
): Promise<string | null> {
  const t = NAMED[kind];
  const base = slugify(name, kind);
  const rows = await handle
    .select({ slug: t.slug, name: t.name })
    .from(t.table)
    .where(and(eq(t.siteId, siteId), or(sql`${t.slug} like ${base + "%"}`, sameName(t.name, name))));
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  if (rows.some((r) => r.name.trim().toLowerCase() === name.trim().toLowerCase())) return null;
  return freeSlug(base, taken);
}

export const sameName = (column: AnyPgColumn, name: string): SQL => sql`lower(trim(${column})) = lower(trim(${name}))`;

/** As `addressFor`, for an action: the same thing again is refused. */
export async function newAddress(kind: keyof typeof NAMED, siteId: number, name: string, handle: DbHandle): Promise<string> {
  const slug = await addressFor(kind, siteId, name, handle);
  if (slug === null) throw conflict(`This store already has a ${kind} called "${name}". Give this one another name, or its own address.`);
  return slug;
}

export async function pendingCountsBySite(orgId: OrgId): Promise<Map<number, number>> {
  const rows = await db
    .select({ siteId: orders.siteId, c: count() })
    .from(orders)
    .where(and(eq(orders.status, "pending"), siteScope(orgId, orders.siteId)))
    .groupBy(orders.siteId);
  const map = new Map<number, number>();
  for (const r of rows) if (r.siteId != null) map.set(r.siteId, Number(r.c));
  return map;
}

/**
 * Rejects a product's membership tier ids unless they belong to the target site.
 *
 * **This closes a cross-tenant write.** `requiresTierId` and `grantsTierId`
 * became settable through `productCreateSchema` on 2026-08-10; before that zod
 * stripped them, so nothing validated them and nothing needed to. Both columns
 * carry a foreign key to `membership_tiers`, which proves the tier *exists* and
 * says nothing about who owns it — so any merchant could name any tier id in
 * the database.
 *
 * `grantsTierId` is the sharp end: `grantMembershipsForOrder` joins the tier
 * with no site scope of its own, so a purchase would write a membership row
 * pointing at another merchant's tier and hand that tier's **name** back to the
 * buying merchant's shopper. `requiresTierId` is milder — a product gated on a
 * tier your customers can never hold — but it is the same mistake.
 *
 * Validated here at the write rather than patched at the read, because the read
 * paths are many and the write paths are two.
 */
export async function assertTiersOnSite(
  orgId: OrgId,
  siteId: number,
  tierIds: (number | null | undefined)[],
  handle: DbHandle = db,
) {
  const wanted = [...new Set(tierIds.filter((id): id is number => id != null))];
  if (wanted.length === 0) return;

  const rows = await handle
    .select({ id: membershipTiers.id, siteId: membershipTiers.siteId })
    .from(membershipTiers)
    .where(
      and(inArray(membershipTiers.id, wanted), siteScope(orgId, membershipTiers.siteId)),
    );

  const found = new Map(rows.map((r) => [r.id, r.siteId]));
  for (const id of wanted) {
    const owned = found.get(id);
    // Not found and not-yours are the same answer on purpose: confirming a tier
    // exists on someone else's store is itself a leak.
    if (owned == null) throw notFound(`Membership tier ${id}`);
    if (owned !== siteId) throw badRequest(`membership tier ${id} belongs to a different site`);
  }
}
