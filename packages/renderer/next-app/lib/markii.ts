import "server-only";
import { cache } from "react";
import type { ProductQuery, RenderCategory, RenderCollection, RenderPost, RenderProduct } from "@markii/renderer/catalog";
import type { FormField } from "@markii/renderer/forms";
import { pageOf, PRODUCTS_PER_PAGE } from "@markii/renderer/paging";
import type { ThemePackage } from "@markii/renderer/theme-package";
import { isLanguageParam, languagePrefix, OWN_LANGUAGE, type StoreLanguages } from "./language";
import { currentShopperEmail } from "./shopper";

/**
 * This store's data, read from its Markii storefront API (`docs/API.md` §23 in
 * the Markii repository). Catalogue and design are public reads, cached for a
 * minute; anything about a particular shopper is sent from this server with
 * your storefront key and never cached.
 *
 * **Every read takes the page's language** (`lib/language.ts`) and asks the
 * store under the same prefix — `/fr/api/products` — so names, descriptions,
 * option labels, pages and forms arrive in it, and every `url` stays in it.
 *
 * Environment (see `.env.example`):
 * - `MARKII_STORE_URL` — the store on Markii, e.g. `https://leaf.markii.shop`. Required.
 * - `SITE_URL` — where this app is served, e.g. `https://shop.example.com`. Links and
 *   structured data use it; without it links are relative and JSON-LD URLs are not absolute.
 * - `MARKII_STOREFRONT_KEY` — the store's secret key (`mksk_live_…`), for members-only
 *   products. **Server only — never expose it to the browser.**
 */

const REVALIDATE_SECONDS = 60;

export function storeUrl(): string {
  const url = process.env.MARKII_STORE_URL;
  if (!url) throw new Error("MARKII_STORE_URL is not set — see .env.example");
  return url.replace(/\/$/, "");
}

export function siteUrl(): string {
  return (process.env.SITE_URL ?? "").replace(/\/$/, "");
}

/** This site's root in `lang` — where its links point. `/fr` on a French page; `SITE_URL` alone in the store's own language. */
export function siteBase(lang: string): string {
  return `${siteUrl()}${languagePrefix(lang)}`;
}

/** The store on Markii in `lang` — its hosted cart and its forms answer in the shopper's language there too. */
export function storeBase(lang: string): string {
  return `${storeUrl()}${languagePrefix(lang)}`;
}

export type StoreJson = {
  store: {
    name: string;
    slug: string;
    url: string;
    themeId: string;
    agentDiscovery: boolean;
    purchasesEnabled: boolean;
    rails: { stripe: boolean; x402: boolean };
    /** Every product on sale, in any category or none. */
    productCount: number;
  } & StoreLanguages;
  categories: RenderCategory[];
  collections: (RenderCollection & { url: string })[];
  /** The published design, or null when the store has never published one. */
  design: ThemePackage | null;
  /**
   * Members-only pages. Their tree in `design` is empty — the content is the
   * members' — and `getPage` fetches it for a shopper who holds the tier.
   */
  membersOnlyPages: { handle: string; requiresTierId: number }[];
};

type ProductJson = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  sku: string | null;
  /** These three are absent from a Markii that predates them. */
  brand?: string | null;
  gtin?: string | null;
  condition?: "new" | "refurbished" | "used";
  priceMinor: number;
  /** The dearest variant's price when variants differ. Absent from a Markii that predates it — one price. */
  priceMaxMinor?: number | null;
  /** Its price before a sale, for a product without variants. Null when it is not on sale; absent from a Markii that predates it. */
  compareAtMinor?: number | null;
  currency: string;
  /** Null: the store keeps no count of it, or keeps the count to itself. `inStock` says whether it can be bought. */
  stock: number | null;
  inStock?: boolean;
  /** Sold past zero: buyable at any stock. Absent from a Markii that predates it — read as false. */
  continueSelling?: boolean;
  /** False: nothing is counted, so there is no stock line to show. Absent from a Markii that predates it. */
  trackStock?: boolean;
  images: string[];
  categoryId: number | null;
  suggestedProductIds: number[];
  membersOnly: boolean;
  requiresTierId: number | null;
};

/** With `variants` it comes in several options, and one is picked — posted as `addOnVariantIds`. */
export type AddOnJson = {
  productId: number;
  slug: string;
  name: string;
  priceMinor: number;
  /** The dearest option's price, when they differ; `priceMinor` is then the cheapest's. */
  priceMaxMinor?: number;
  variants?: { id: number; title: string; priceMinor: number; sellable: boolean }[];
};

export type ProductDetailJson = ProductJson & {
  requiresTier: { id: number; name: string } | null;
  /** Why it cannot be bought whatever its stock. Absent from a Markii that predates it. */
  blockedBy?: "add_on_currency" | null;
  /** `name` / `values` are what a variant matches on; `label` / `valueLabels` are what to show, when translated. */
  options: { name: string; position: number; values: string[]; label?: string; valueLabels?: string[] }[];
  /** `title` is in the page's language; `optionValues` never are. */
  /**
   * `continueSelling`: the merchant sells it past zero, so it can be bought whatever `available` says.
   * Absent from a Markii that predates it — read as false, which is what that Markii's own page showed.
   */
  variants: { id: number; title: string; optionValues: Record<string, string>; priceMinor: number; compareAtMinor?: number | null; gtin?: string | null; available: number | null; continueSelling?: boolean; inStock?: boolean }[];
  /**
   * Charged with every unit, chosen or not — show them beside the buy button.
   * Absent from a Markii that predates it, which still charged them.
   */
  requiredAddOns?: AddOnJson[];
  /** On offer: the buy form ticks them and posts their ids as `addOnIds`. Absent from a Markii that predates it. */
  optionalAddOns?: AddOnJson[];
  /** The products in `suggestedProductIds`, in no order. Absent from a Markii that predates it. */
  relatedProducts?: ProductJson[];
};

/** The API's product as the renderer draws it — the one place the two shapes meet. */
export function toRenderProduct(p: ProductJson): RenderProduct {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    enabled: true,
    categoryId: p.categoryId,
    description: p.description,
    priceCents: p.priceMinor,
    priceMaxCents: p.priceMaxMinor ?? null,
    currency: p.currency,
    sku: p.sku,
    brand: p.brand,
    gtin: p.gtin,
    condition: p.condition,
    compareAtMinor: p.compareAtMinor,
    stock: p.stock,
    continueSelling: p.continueSelling === true,
    trackStock: p.trackStock,
    inStock: p.inStock,
    images: p.images,
    suggestedProductIds: p.suggestedProductIds,
  };
}

async function read<T>(lang: string, path: string): Promise<T | null> {
  // Every path reaches `app/[lang]`, so `lang` may be anything a visitor typed: only a language is asked about.
  if (!isLanguageParam(lang)) return null;
  const res = await fetch(`${storeBase(lang)}${path}`, { next: { revalidate: REVALIDATE_SECONDS } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Markii answered ${res.status} for ${path}`);
  return (await res.json()) as T;
}

/**
 * The store in `lang`, or null when Markii says it is unavailable (paused, or
 * not found) — or the store does not offer that language.
 */
export const getStore = cache((lang: string) => read<StoreJson>(lang, "/api/store"));

type ProductList = { items: RenderProduct[]; total: number };

const productList = cache(async (lang: string, path: string): Promise<ProductList> => {
  const res = await read<{ products: ProductJson[]; total: number }>(lang, path);
  return res ? { items: res.products.map(toRenderProduct), total: res.total } : { items: [], total: 0 };
});

/**
 * The products a page draws, and never the whole catalogue: a store can have
 * thousands. `total` is how many match in all.
 */
export function getProducts(
  lang: string,
  { ids, slug, categoryId, categoryIds, limit, offset = 0 }: ProductQuery & { categoryIds?: number[]; offset?: number },
): Promise<ProductList> {
  if (ids?.length === 0) return Promise.resolve({ items: [], total: 0 });
  const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (ids) q.set("ids", ids.join(","));
  if (slug !== undefined) q.set("slug", slug);
  const categories = categoryId !== undefined ? [categoryId] : categoryIds;
  if (categories) q.set("categoryIds", categories.join(","));
  return productList(lang, `/api/products?${q}`);
}

/** One page of a list that may be long. */
export type ProductPage = { items: RenderProduct[]; total: number; page: number; pages: number; offset: number };

/** A page of the catalogue, or of some categories. */
export async function getProductPage(lang: string, page: number, within: { categoryIds?: number[] } = {}): Promise<ProductPage> {
  const { items, total } = await getProducts(lang, { ...within, limit: PRODUCTS_PER_PAGE, offset: (page - 1) * PRODUCTS_PER_PAGE });
  return { ...pageOf(total, page, PRODUCTS_PER_PAGE), items };
}

export const getProduct = cache((lang: string, slug: string) => read<ProductDetailJson>(lang, `/api/products/${encodeURIComponent(slug)}`));

export function getCollectionProducts(lang: string, handle: string, limit: number, offset = 0): Promise<ProductList> {
  return productList(lang, `/api/collections/${encodeURIComponent(handle)}?limit=${limit}&offset=${offset}`);
}

/**
 * A page of a collection, in your order. `size` is how many the collection's
 * design lists; with a design that lists none, the first are still read for the
 * page's structured data, and there are no other pages.
 */
export async function getCollectionPage(lang: string, handle: string, page: number, size: number): Promise<ProductPage> {
  if (size === 0) return { ...(await getCollectionProducts(lang, handle, PRODUCTS_PER_PAGE)), page, pages: 1, offset: 0 };
  const { items, total } = await getCollectionProducts(lang, handle, size, (page - 1) * size);
  return { ...pageOf(total, page, size), items };
}

/** A store form as Markii serves it (`GET /api/forms/{handle}`) — what a `form` block and `/forms/{handle}` draw. */
export type FormJson = {
  handle: string;
  name: string;
  fields: FormField[];
  submitLabel: string;
  successMessage: string;
  url: string;
  submitUrl: string;
  /** In another language: what to show for each choice field's `options`, index for index. Post the original option. */
  optionLabels?: Record<string, string[]>;
};

export const getForm = cache((lang: string, handle: string) => read<FormJson>(lang, `/api/forms/${encodeURIComponent(handle)}`));

/** A live post as Markii lists it (`GET /api/blog/posts`). Drafts and scheduled posts are never served. */
export type PostSummaryJson = {
  handle: string;
  title: string;
  excerpt: string;
  coverImage: string | null;
  coverAlt: string;
  author: string;
  publishedAt: string;
  updatedAt: string;
  url: string;
  /** Members-only: listed with its title and excerpt; the body is for the tier's members. */
  membersOnly: boolean;
  requiresTierId: number | null;
};

/** Who a members-only page or post is for, and the products that grant it. */
export type GateJson = { tierName: string | null; join: { name: string; slug: string; url: string }[] };

/**
 * One post (`GET /api/blog/posts/{handle}`). `body` is the Markdown subset
 * `@markii/renderer/article` draws — empty, with `locked: true`, on a
 * members-only post this shopper may not read.
 */
export type PostJson = PostSummaryJson & {
  locked: boolean;
  gate: GateJson | null;
  body: string;
  description: string;
  seo: { title?: string; description?: string; ogImage?: string; noindex?: boolean };
};

export type PostPage = { posts: PostSummaryJson[]; page: number; pages: number; total: number };

/** A page of the store's live posts, newest first. Null when the store is unavailable. */
export const getPosts = cache((lang: string, page: number, limit = 20) => read<PostPage>(lang, `/api/blog/posts?page=${page}&limit=${limit}`));

/**
 * One post. A public post is a cached read like the catalogue. A members-only
 * one is asked for again **as the shopper** (your storefront key and their
 * verified email), never cached, because Markii sends its body only to a
 * member — and what one shopper may read must not be cached for the next.
 */
export const getPost = cache(async (lang: string, handle: string): Promise<PostJson | null> => {
  const path = `/api/blog/posts/${encodeURIComponent(handle)}`;
  const post = await read<PostJson>(lang, path);
  if (!post?.membersOnly) return post;
  return (await readAsShopper<PostJson>(lang, path)) ?? post;
});

/** A published page (`GET /api/pages/{handle}`): its tree, or `locked` with none for a members-only page this shopper may not read. */
export type PageJson = {
  handle: string;
  title: string;
  seo: { title?: string; description?: string; ogImage?: string; noindex?: boolean };
  url: string;
  membersOnly: boolean;
  requiresTierId: number | null;
  locked: boolean;
  gate: GateJson | null;
  tree: unknown | null;
};

/** A members-only page, asked for as the shopper — never cached, for the reason on `getPost`. */
export const getPage = cache((lang: string, handle: string) => readAsShopper<PageJson>(lang, `/api/pages/${encodeURIComponent(handle)}`));

async function readAsShopper<T>(lang: string, path: string): Promise<T | null> {
  const res = await asShopper(lang, path);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Markii answered ${res.status} for ${path}`);
  return (await res.json()) as T;
}

/** The API's post as the renderer lists it. */
export function toRenderPost(p: PostSummaryJson): RenderPost {
  return {
    handle: p.handle,
    title: p.title,
    excerpt: p.excerpt,
    coverImage: p.coverImage,
    coverAlt: p.coverAlt,
    author: p.author,
    publishedAt: p.publishedAt,
    membersOnly: p.membersOnly,
  };
}

/**
 * A call to the store **as the signed-in shopper**: your storefront key plus
 * the email your sign-in verified. From this server only — Markii refuses a
 * key that arrives from a browser. Without a shopper or a key it is a guest call.
 * In `lang`, so what Markii says back — a cart's line names, a refusal — is in
 * the shopper's language, and a cart remembers it for the order's emails.
 */
export async function asShopper(lang: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const key = process.env.MARKII_STOREFRONT_KEY;
  const email = await currentShopperEmail();
  if (key) headers.authorization = `Bearer ${key}`;
  if (key && email) headers["markii-shopper-email"] = email;
  return fetch(`${storeBase(lang)}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
}

/** The membership tiers the signed-in shopper holds now, or none. */
export const memberTierIds = cache(async (): Promise<Set<number>> => {
  if (!process.env.MARKII_STOREFRONT_KEY || !(await currentShopperEmail())) return new Set();
  const res = await asShopper(OWN_LANGUAGE, "/api/account/memberships");
  if (!res.ok) return new Set();
  const body = (await res.json()) as { memberships: { tier: { id: number }; status: string }[] };
  return new Set(body.memberships.filter((m) => m.status === "active").map((m) => m.tier.id));
});
