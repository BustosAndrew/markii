import type { BlogPost, Category, Collection, SiteForm } from "@/lib/db";
import { descriptionOf, excerptOf } from "@/lib/blog/rules";
import type { ContentGate } from "@/lib/commerce/memberships";
import type { FormField } from "@markii/renderer/forms";
import { languageInfo } from "@markii/renderer/languages";
import type { ThemePackage } from "@markii/renderer/theme-package";
import type { SiteData } from "@/lib/storefront";
import type { StorefrontProduct } from "@/lib/commerce/live-stock";
import type { ProductFilter } from "@/lib/storefront/catalogue";
import { regularPriceOf } from "@markii/renderer/money";
import { isSellable, publicStock } from "@markii/renderer/stock";

/**
 * The storefront read API (D53) — what a headless storefront, an exported
 * Next.js app above all, reads a store's catalogue and published design from.
 * `GET /api/store`, `/api/products`, `/api/products/{slug}` and
 * `/api/collections/{handle}`, `/api/forms/{handle}` and `/api/blog/posts[/{handle}]` on the
 * store's own host.
 *
 * **Nothing here is new information.** Every field is already public on the
 * store's own pages — the product page, the collection pages, the JSON-LD,
 * `llms.txt` — so the API widens no one's view of a store; it changes only the
 * shape. That is the test a field must pass to be added: a shopper standing on
 * the storefront can already see it. Cost price, stock ledgers, tax codes,
 * customer anything, and the merchant's **head code** fail it — head code never
 * travels in any package (D53), and the design here is a theme package.
 *
 * Pure, so the shapes are asserted against what the routes build.
 *
 * **In the store's other languages too** (D55): the same paths under
 * `/{code}/` — `/fr/api/products` — answer with the merchant's translations
 * applied wherever a page would show them: product names and descriptions,
 * option labels, collections, posts, builder pages and regions, forms. Every
 * `url` then stays in that language. What a client *sends back* never
 * changes: option values, variant ids, form field names and choice values are
 * the original's in every language, exactly as on the pages.
 *
 * **Money is `priceMinor` + `currency`** (D31/D50), like every newer surface.
 * The renderer's own `RenderProduct` still names it `priceCents`; an export
 * maps one to the other in one place rather than this API inheriting the
 * legacy name.
 */

/** Plain-text summary, the rule `llms.txt` and `/api/search` use. */
const strip = (s: string | null | undefined) => (s ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

export type StorefrontCategoryJson = {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  description: string | null;
};

export type StorefrontCollectionJson = {
  id: number;
  handle: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  url: string;
};

export type StorefrontProductJson = {
  id: number;
  slug: string;
  name: string;
  url: string;
  /** The merchant's description as stored — the renderer draws it, as on the product page. */
  description: string | null;
  /** Plain text, tags stripped, at most 160 characters. */
  summary: string | null;
  sku: string | null;
  brand: string | null;
  /** The barcode number (UPC, EAN, JAN or ISBN-13). */
  gtin: string | null;
  condition: "new" | "refurbished" | "used";
  /** With variants, the cheapest variant's price — each variant's own is in `variants[].priceMinor`. */
  priceMinor: number;
  /** The dearest variant's price when they differ; null otherwise. Show the two as a range. */
  priceMaxMinor: number | null;
  /** Its price before a sale, only while it is on sale. Always null with variants: each has its own. */
  compareAtMinor: number | null;
  currency: string;
  /**
   * The ledger's for a product with variants (summed, never below zero per
   * variant). **Null when there is no number to show** (D61): `trackStock` is
   * false, or the merchant keeps the count private. Read `inStock`, not this, to
   * decide whether it can be bought.
   */
  stock: number | null;
  /** Buyable. What the cart answers, whatever `stock` says. */
  inStock: boolean;
  /** Buyable at any stock: nothing is counted, or some variant is sold past zero ("Available to order"). */
  continueSelling: boolean;
  /** False: no count is kept — most downloads and memberships. Always available; say nothing about stock. */
  trackStock: boolean;
  images: string[];
  categoryId: number | null;
  /** Enabled ones only — a disabled product is not on the storefront to suggest. */
  suggestedProductIds: number[];
  /**
   * Gated to a membership tier (§18.9). Said outright so a headless store does
   * not walk a shopper into a checkout that refuses them. An exported store
   * unlocks one by calling the cart and checkout from its **server** with a
   * storefront secret key naming the shopper (`lib/auth/storefront-keys.ts`);
   * compare `requiresTierId` with the tiers `GET /api/account/memberships`
   * answers for that shopper.
   */
  membersOnly: boolean;
  requiresTierId: number | null;
};

export type StorefrontVariantJson = {
  id: number;
  /** For display — in the request's language. Match on `optionValues`, which never are. */
  title: string;
  optionValues: Record<string, string>;
  priceMinor: number;
  /** Its price before a sale. Null when it is not on sale. */
  compareAtMinor: number | null;
  /** Its own barcode number, when the merchant gave a real one. */
  gtin: string | null;
  /** Sellable now, summed across locations — what the product page's picker shows. Null as `stock` is. */
  available: number | null;
  /** It can be added to a cart. Decide on this. */
  inStock: boolean;
  /**
   * The merchant sells this variant past zero (inventory policy `continue`):
   * it can be added to a cart however low `available` is. Also true when the
   * product's stock is not counted.
   */
  continueSelling: boolean;
};

/**
 * An add-on. **With `variants` it comes in several options and one must be
 * picked**, required or not: send its `id` in `addOnVariantIds` (that alone
 * chooses the add-on). Then `priceMinor` is the cheapest option's, and
 * `priceMaxMinor` the dearest's when they differ. `sellable: false` is sold out.
 */
export type StorefrontAddOnJson = {
  productId: number;
  slug: string;
  name: string;
  priceMinor: number;
  priceMaxMinor?: number;
  variants?: { id: number; title: string; priceMinor: number; sellable: boolean }[];
};

export type StorefrontProductDetailJson = StorefrontProductJson & {
  /** The tier's name, as the product page's lock shows it. Null when ungated, or the tier is gone. */
  requiresTier: { id: number; name: string } | null;
  /**
   * Why it cannot be bought whatever its stock: `add_on_currency` is a required
   * add-on priced in another currency (D128). `inStock` is then false, on every
   * variant too. Null when nothing is in the way.
   */
  blockedBy: "add_on_currency" | null;
  /**
   * `name` and `values` are what a variant's `optionValues` hold and what a
   * cart is matched on, in every language. `label` and `valueLabels[i]` (for
   * `values[i]`) are what to show, present only where the merchant has a
   * current translation — fall back to `name` / `values[i]`.
   */
  options: { name: string; position: number; values: string[]; label?: string; valueLabels?: string[] }[];
  variants: StorefrontVariantJson[];
  /**
   * Add-ons the cart adds to every line of this product whether or not they
   * were chosen, each at `priceMinor` per unit — so one costs `priceMinor` (or
   * the variant's) **plus all of these**. Show them beside the buy button.
   * `name` is in the request's language; `slug` is the add-on's own product.
   */
  requiredAddOns: StorefrontAddOnJson[];
  /**
   * Add-ons a buyer may choose, each at `priceMinor` per unit — send the chosen
   * `productId`s as `addOnIds` when adding to a cart (`POST /api/cart`, or
   * `PATCH /api/cart/{token}` `add`). Members-only products are never offered here.
   */
  optionalAddOns: StorefrontAddOnJson[];
  /**
   * The products in `suggestedProductIds`, whole, so a page showing them needs no
   * second request (D144): a headless store's server is one address to the
   * storefront's request limit. In no order; `suggestedProductIds` has the merchant's.
   */
  relatedProducts: StorefrontProductJson[];
};

export type StorefrontStoreJson = {
  store: {
    name: string;
    slug: string;
    url: string;
    /**
     * The published theme (`sites.themeId`). With a published design this is
     * `design.theme.themeId` too; without one it is the only theme there is.
     */
    themeId: string;
    /** Whether the store publishes `llms.txt` / `agent.md` — the merchant's switch, already visible as those documents existing or not. */
    agentDiscovery: boolean;
    /** Whether the store takes orders at all right now — the merchant's switch. */
    purchasesEnabled: boolean;
    /** The rails checkout accepts (`POST /api/checkout/session` `rail`). */
    rails: { stripe: boolean; x402: boolean };
    /** How many products are on sale here: enabled, in any category or none. */
    productCount: number;
    /** The language this answer is in — the `/{code}/` it was asked under, else the store's own. */
    language: string;
    /** The store's own language: the one with no prefix. */
    defaultLanguage: string;
    /**
     * Every language the store offers, its own first, each with its storefront
     * root. One entry when the store is in one language. Read another by
     * asking `{url}/api/…`.
     */
    languages: { code: string; nativeName: string; url: string }[];
  };
  categories: StorefrontCategoryJson[];
  collections: StorefrontCollectionJson[];
  /**
   * The published design as a theme package, **without head code and without
   * saved blocks** (those are the editor's, not the store's). `null` when the
   * store has never published one: Markii then draws its fixed layout, and so
   * must the headless store.
   *
   * **Members-only pages (§18.9) arrive with an empty tree** — the tree is the
   * paid content and this answer is public. They are listed in
   * `membersOnlyPages`; fetch one's tree from `GET /api/pages/{handle}` on a
   * shopper's behalf.
   */
  design: ThemePackage | null;
  membersOnlyPages: { handle: string; requiresTierId: number }[];
};

export function categoryJson(c: Category): StorefrontCategoryJson {
  return { id: c.id, parentId: c.parentId ?? null, name: c.name, slug: c.slug, description: c.description ?? null };
}

export function collectionJson(data: Pick<SiteData, "baseUrl">, c: Collection): StorefrontCollectionJson {
  return {
    id: c.id,
    handle: c.handle,
    title: c.title,
    description: c.description ?? null,
    imageUrl: c.imageUrl ?? null,
    url: `${data.baseUrl}/collections/${c.handle}`,
  };
}

/** `p` comes from `lib/storefront/catalogue.ts`, which leaves out related products that cannot be shown. */
export function productJson(data: Pick<SiteData, "baseUrl">, p: StorefrontProduct): StorefrontProductJson {
  const summary = strip(p.description).slice(0, 160);
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    url: `${data.baseUrl}/p/${p.slug}`,
    description: p.description ?? null,
    summary: summary || null,
    sku: p.sku ?? null,
    brand: p.brand,
    gtin: p.gtin,
    condition: p.condition,
    priceMinor: p.priceCents,
    priceMaxMinor: p.priceMaxCents,
    compareAtMinor: regularPriceOf(p.priceCents, p.compareAtMinor),
    currency: p.currency,
    stock: publicStock(p),
    inStock: isSellable(p),
    continueSelling: p.continueSelling,
    trackStock: p.trackStock,
    images: p.images ?? [],
    categoryId: p.categoryId ?? null,
    suggestedProductIds: p.suggestedProductIds ?? [],
    membersOnly: p.requiresTierId != null,
    requiresTierId: p.requiresTierId ?? null,
  };
}

/** Enabled categories only — the storefront's own navigation hides the rest. */
export function storeJson(
  data: SiteData,
  design: ThemePackage | null,
  membersOnlyPages: { handle: string; requiresTierId: number }[] = [],
): StorefrontStoreJson {
  const { site } = data;
  return {
    store: {
      name: site.name,
      slug: site.slug,
      url: data.baseUrl,
      themeId: site.themeId,
      agentDiscovery: site.agentDiscovery,
      purchasesEnabled: site.purchasesEnabled,
      rails: { stripe: Boolean(site.paymentProviders?.stripe), x402: Boolean(site.paymentProviders?.x402) },
      language: data.lang,
      defaultLanguage: data.defaultLanguage,
      productCount: data.productCount,
      languages: data.languages.map((code) => ({
        code,
        nativeName: languageInfo(code).nativeName,
        url: code === data.defaultLanguage ? data.rootUrl : `${data.rootUrl}/${code}`,
      })),
    },
    categories: data.cats.filter((c) => c.enabled).map(categoryJson),
    collections: data.colls.map((c) => collectionJson(data, c)),
    design: design ? { ...design, savedBlocks: [] } : null,
    membersOnlyPages,
  };
}

/**
 * One published builder page (`GET /api/pages/{handle}`) — what its route
 * draws. `tree` is null and `locked` true on a members-only page the caller
 * may not read; its title and SEO are public, as on its own page.
 */
export type StorefrontPageJson = {
  handle: string;
  title: string;
  seo: { title?: string; description?: string; ogImage?: string; noindex?: boolean };
  url: string;
  membersOnly: boolean;
  requiresTierId: number | null;
  locked: boolean;
  gate: StorefrontGateJson | null;
  tree: unknown | null;
};

export function pageJson(
  data: Pick<SiteData, "baseUrl">,
  page: { handle: string; title: string; seo: StorefrontPageJson["seo"]; tree: unknown; requiresTierId: number | null },
  gate: ContentGate | null = null,
): StorefrontPageJson {
  const base = data.baseUrl.replace(/\/$/, "");
  const locked = page.requiresTierId != null && !gate?.unlocked;
  return {
    handle: page.handle,
    title: page.title,
    seo: page.seo,
    url: page.handle === "home" ? `${base}/` : `${base}/pages/${page.handle}`,
    membersOnly: page.requiresTierId != null,
    requiresTierId: page.requiresTierId,
    locked,
    gate: page.requiresTierId != null ? (gateJson(data, gate) ?? { tierName: null, join: [] }) : null,
    tree: locked ? null : page.tree,
  };
}

/**
 * A form as its page shows it — the fields, the button and the thank-you
 * message, all on `/forms/{handle}` already. **`notifyEmail` is not here**: where
 * a merchant's submissions are mailed is theirs, not a shopper's.
 */
export type StorefrontFormJson = {
  handle: string;
  name: string;
  fields: FormField[];
  submitLabel: string;
  successMessage: string;
  /** The form's own page on the store. */
  url: string;
  /** Where a submission is posted — `application/x-www-form-urlencoded` or JSON. */
  submitUrl: string;
  /**
   * In another language: what to show for a choice field's `options`, by field
   * name, index for index. Post the **original** option — a submission is
   * matched on it in every language.
   */
  optionLabels?: Record<string, string[]>;
};

export function formJson(
  data: Pick<SiteData, "baseUrl">,
  f: Pick<SiteForm, "handle" | "name" | "fields" | "submitLabel" | "successMessage"> & { optionLabels?: Record<string, string[]> },
): StorefrontFormJson {
  const base = data.baseUrl.replace(/\/$/, "");
  return {
    handle: f.handle,
    name: f.name,
    fields: f.fields,
    submitLabel: f.submitLabel,
    successMessage: f.successMessage,
    url: `${base}/forms/${f.handle}`,
    submitUrl: `${base}/api/forms/${f.handle}`,
    ...(f.optionLabels ? { optionLabels: f.optionLabels } : {}),
  };
}

/**
 * A live post as `/blog` lists it. Live only — the read API never serves the
 * preview, so a draft or a scheduled post is not here until its time comes.
 */
export type StorefrontPostSummaryJson = {
  handle: string;
  title: string;
  excerpt: string;
  coverImage: string | null;
  coverAlt: string;
  author: string;
  publishedAt: string;
  updatedAt: string;
  url: string;
  /**
   * Members-only (§18.9). Listed like any post — title, merchant excerpt,
   * cover — with the body behind the gate. Compare `requiresTierId` with the
   * shopper's tiers, as for a members-only product.
   */
  membersOnly: boolean;
  requiresTierId: number | null;
};

/**
 * One post as `/blog/{handle}` shows it. `body` is the Markdown subset
 * `@markii/renderer/article` parses — `""` and `locked: true` on a members-only
 * post the caller may not read.
 */
export type StorefrontPostJson = StorefrontPostSummaryJson & {
  locked: boolean;
  /** On a members-only post: who it is for and what to buy to join, for the notice in its place. Null on a public one. */
  gate: StorefrontGateJson | null;
  body: string;
  /** The meta description: the post's SEO description, else its excerpt. */
  description: string;
  seo: { title?: string; description?: string; ogImage?: string; noindex?: boolean };
};

export function postSummaryJson(data: Pick<SiteData, "baseUrl">, p: BlogPost): StorefrontPostSummaryJson {
  const base = data.baseUrl.replace(/\/$/, "");
  return {
    handle: p.handle,
    title: p.title,
    excerpt: excerptOf(p),
    coverImage: p.coverImage,
    coverAlt: p.coverAlt,
    author: p.author,
    // Live posts only reach here, so the date is always set.
    publishedAt: (p.publishedAt ?? p.createdAt).toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    url: `${base}/blog/${p.handle}`,
    membersOnly: p.requiresTierId != null,
    requiresTierId: p.requiresTierId ?? null,
  };
}

/** A members-only page's or post's gate as the read API reports it (§18.9). */
export type StorefrontGateJson = {
  tierName: string | null;
  /** Products that grant the tier — where a "Join" link goes. */
  join: { name: string; slug: string; url: string }[];
};

function gateJson(data: Pick<SiteData, "baseUrl">, gate: ContentGate | null): StorefrontGateJson | null {
  if (!gate) return null;
  const base = data.baseUrl.replace(/\/$/, "");
  return { tierName: gate.tierName, join: gate.join.map((j) => ({ ...j, url: `${base}/p/${j.slug}` })) };
}

/**
 * `gate` is the caller's view of a members-only post (`contentGateFor`); the
 * body is sent only when it is unlocked. A members-only post with no gate given
 * is locked — the safe reading of a caller that forgot to ask.
 */
export function postJson(data: Pick<SiteData, "baseUrl">, p: BlogPost, gate: ContentGate | null = null): StorefrontPostJson {
  const { title, description, ogImage, noindex } = p.seo;
  const locked = p.requiresTierId != null && !gate?.unlocked;
  return {
    ...postSummaryJson(data, p),
    locked,
    gate: p.requiresTierId != null ? (gateJson(data, gate) ?? { tierName: null, join: [] }) : null,
    body: locked ? "" : p.body,
    description: descriptionOf(p),
    seo: { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(ogImage ? { ogImage } : {}), ...(noindex ? { noindex } : {}) },
  };
}

export const PRODUCT_PAGE_MAX = 250;
export const PRODUCT_PAGE_DEFAULT = 50;

/** `limit`/`offset` from a query string, clamped — a bad value is the default, never a 400. */
export function pageParams(sp: URLSearchParams, defaultLimit = PRODUCT_PAGE_DEFAULT): { limit: number; offset: number } {
  const limit = Number.parseInt(sp.get("limit") ?? "", 10);
  const offset = Number.parseInt(sp.get("offset") ?? "", 10);
  return {
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, PRODUCT_PAGE_MAX) : defaultLimit,
    offset: Number.isFinite(offset) && offset > 0 ? Math.min(offset, MAX_ID) : 0,
  };
}

/**
 * Which products were asked for (D144). **A filter that names nothing readable
 * matches nothing**: ignoring it would answer with the whole catalogue.
 */
export function productFilter(sp: URLSearchParams): ProductFilter {
  const ids = (name: string) =>
    sp.has(name)
      ? (sp.get(name) ?? "")
          .split(",")
          .filter((v) => /^[1-9]\d{0,9}$/.test(v) && Number(v) <= MAX_ID)
          .slice(0, PRODUCT_PAGE_MAX)
          .map(Number)
      : undefined;
  return { ids: ids("ids"), categoryIds: ids("categoryIds"), slug: sp.get("slug") ?? undefined };
}

/** The most an id column holds; past it Postgres answers with an error, not with nothing. */
const MAX_ID = 2_147_483_647;

/**
 * Headers every read answers with. **Any origin may read, and none may send
 * credentials**: the data is public, and `Access-Control-Allow-Credentials` is
 * deliberately absent, so a browser never attaches a storefront session to a
 * cross-origin read and no response here can depend on one. Cached briefly —
 * an exported store should revalidate on its own schedule, not per visitor.
 */
export const READ_API_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=60",
} as const;
