import { and, asc, count, eq, getTableColumns, inArray, type SQL } from "drizzle-orm";
import { cache } from "react";
import type { ProductQuery } from "@markii/renderer/catalog";
import type { PageNode } from "@markii/renderer/types";
import { withLiveStock, type StorefrontProduct } from "@/lib/commerce/live-stock";
import { countMembers, membersOf } from "@/lib/commerce/collection-queries";
import { db, products, type Collection, type Product } from "@/lib/db";
import { bundleFromDb, type Bundle } from "@/lib/generators";
import { applyProduct } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import type { SiteData } from "@/lib/storefront";

/**
 * The store's products as a storefront shows them: enabled only, in the
 * shopper's language, at live stock (D142).
 *
 * **Every page asks for the products it draws, and no more.** `loadSite` used to
 * carry the whole catalogue, twice per page, into the cart and the account page
 * too. Only a document that lists everything (`llms.txt`, the sitemap) calls
 * `catalogueOf`.
 */

/** How many products a category, a collection or the plain home page shows at once. */
export const PRODUCTS_PER_PAGE = 48;

type Shown = Pick<SiteData, "site" | "lang" | "defaultLanguage">;

/** Everything but the search index, which is as long as the description and is never drawn. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { searchVector: _searchVector, ...columns } = getTableColumns(products);
type Row = Omit<Product, "searchVector">;

/** Rows as a shopper reads them. Related products that cannot be shown are left out. */
async function shown(data: Shown, rows: Row[]): Promise<StorefrontProduct[]> {
  const named =
    data.lang === data.defaultLanguage
      ? rows
      : await translationsFor(data.site.id, data.lang, "product").then((t) => rows.map((p) => applyProduct(p, t.get(p.id))));
  const related = [...new Set(rows.flatMap((p) => p.suggestedProductIds))];
  const [live, visible] = await Promise.all([
    withLiveStock(named),
    related.length === 0
      ? []
      : db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.siteId, data.site.id), eq(products.enabled, true), inArray(products.id, related))),
  ]);
  const canShow = new Set(visible.map((r) => r.id));
  return live.map((p) => ({ ...p, suggestedProductIds: p.suggestedProductIds.filter((id) => canShow.has(id)) }));
}

const inStore = (data: Shown, ...more: (SQL | undefined)[]) =>
  and(eq(products.siteId, data.site.id), eq(products.enabled, true), ...more);

async function read(data: Shown, where: SQL | undefined, page: { limit?: number; offset?: number } = {}): Promise<StorefrontProduct[]> {
  /** Oldest first: a stable order, so no product is on two pages or on none. */
  const query = db.select(columns).from(products).where(inStore(data, where)).orderBy(asc(products.id)).$dynamic();
  if (page.limit !== undefined) query.limit(page.limit).offset(page.offset ?? 0);
  return shown(data, await query);
}

/**
 * What the renderer's blocks ask (`ProductsOf`). Once per request for the same
 * question: a listing and its structured data both ask it.
 */
const asked = cache(async (siteId: number, lang: string, defaultLanguage: string, which: string) => {
  const { ids, slug, categoryId, limit } = JSON.parse(which) as ProductQuery;
  if (ids?.length === 0) return [];
  return read(
    { site: { id: siteId } as SiteData["site"], lang, defaultLanguage },
    and(
      ids ? inArray(products.id, ids) : undefined,
      slug !== undefined ? eq(products.slug, slug) : undefined,
      categoryId !== undefined ? eq(products.categoryId, categoryId) : undefined,
    ),
    { limit },
  );
});

export function productsOf(data: Shown): (which: ProductQuery) => Promise<StorefrontProduct[]> {
  return ({ ids, slug, categoryId, limit }) =>
    asked(data.site.id, data.lang, data.defaultLanguage, JSON.stringify({ ids, slug, categoryId, limit }));
}

export async function productBySlug(data: Shown, slug: string): Promise<StorefrontProduct | null> {
  return (await productsOf(data)({ slug, limit: 1 }))[0] ?? null;
}

export async function productsById(data: Shown, ids: number[]): Promise<StorefrontProduct[]> {
  return ids.length === 0 ? [] : productsOf(data)({ ids, limit: ids.length });
}

/** The catalogue from `offset` on, for the read API (§23). */
export function productsFrom(data: Shown, offset: number, limit: number): Promise<StorefrontProduct[]> {
  return read(data, undefined, { limit, offset });
}

/** One page of a list that may be long. */
export type ProductPage = { items: StorefrontProduct[]; total: number; page: number; pages: number; offset: number };

function pageOf(total: number, page: number, size: number) {
  return { total, page, pages: Math.max(1, Math.ceil(total / size)), offset: (page - 1) * size };
}

export async function productPage(
  data: Shown,
  page: number,
  within: { categoryIds?: number[] } = {},
  size = PRODUCTS_PER_PAGE,
): Promise<ProductPage> {
  const where = within.categoryIds ? inArray(products.categoryId, within.categoryIds) : undefined;
  const [row] = await db.select({ n: count() }).from(products).where(inStore(data, where));
  const at = pageOf(Number(row?.n ?? 0), page, size);
  return { ...at, items: await read(data, where, { limit: size, offset: at.offset }) };
}

/** A collection's products in the merchant's order, minus anything switched off (§18.2). */
export async function collectionPage(
  data: Shown,
  collection: Collection,
  page: number,
  size = PRODUCTS_PER_PAGE,
): Promise<ProductPage> {
  const total = (await countMembers([collection], { enabledOnly: true })).get(collection.id) ?? 0;
  /** A design that lists none still says in its structured data what the collection holds. */
  if (size === 0) return { items: await storefrontMembersOf(data, collection, PRODUCTS_PER_PAGE), total, page, pages: 1, offset: 0 };
  const at = pageOf(total, page, size);
  return { ...at, items: await storefrontMembersOf(data, collection, size, at.offset) };
}

/**
 * How many products one page of a collection template draws: its largest listing
 * of the collection. With none it is 0, and the page has no other pages.
 */
export function collectionListSize(tree: PageNode): number {
  let size = 0;
  const walk = (n: PageNode) => {
    const p = n.props as { source?: string; limit?: number };
    if ((n.type === "productGrid" && p.source === "current") || (n.type === "repeater" && p.source === "collection.products")) {
      size = Math.max(size, Number(p.limit ?? 12));
    }
    n.children?.forEach(walk);
  };
  walk(tree);
  return size;
}

export async function storefrontMembersOf(data: Shown, collection: Collection, limit: number, offset = 0): Promise<StorefrontProduct[]> {
  return shown(data, await membersOf(collection, limit, offset, { enabledOnly: true }));
}

/**
 * The renderer's collection lookup (`MembersOf`), bound to the store's published
 * collections. The drawing code asks by handle; this is Markii's side of that line.
 */
export function membersByHandle(data: Shown & Pick<SiteData, "colls">): (handle: string, limit: number) => Promise<StorefrontProduct[]> {
  return async (handle, limit) => {
    const collection = data.colls.find((c) => c.handle === handle);
    return collection ? storefrontMembersOf(data, collection, limit) : [];
  };
}

/** **Every** product. For a document that lists them all, never for a page. */
export function catalogueOf(data: Shown): Promise<StorefrontProduct[]> {
  return read(data, undefined);
}

export async function bundleOf(data: SiteData): Promise<Bundle> {
  return bundleFromDb(data.site, data.cats, await catalogueOf(data), data.colls);
}

/** Every product's address and nothing else, for the sitemap. */
export async function productAddresses(data: Shown): Promise<string[]> {
  const rows = await db.select({ slug: products.slug }).from(products).where(inStore(data)).orderBy(asc(products.id));
  return rows.map((r) => r.slug);
}

/** `?page=` as asked. Null for anything that is not a page number, which is a 404 like any other wrong address. */
export function pageAsked(raw: string | string[] | undefined): number | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === undefined || v === "") return 1;
  return /^[1-9]\d{0,5}$/.test(v) ? Number(v) : null;
}
