/**
 * The catalogue as the renderer reads it (D53) — exactly the fields drawing a
 * page needs, and nothing tying it to where they came from.
 *
 * These are the renderer's own shapes, not database rows, so the drawing code
 * can leave this app as its own package: Markii passes its rows (which have
 * these fields and more, so they fit as they are), and an exported storefront
 * passes what the store's storefront API returns. **Add a field here only when
 * a block draws it** — every field is one more thing an export must supply.
 */

export type RenderProduct = {
  id: number;
  name: string;
  slug: string;
  enabled: boolean;
  categoryId: number | null;
  description: string | null;
  /** The currency's own minor unit (D50), despite the name. With variants, the cheapest variant's price. */
  priceCents: number;
  /** The dearest variant's price, when variants are priced differently; absent or null otherwise. */
  priceMaxCents?: number | null;
  currency: string;
  sku: string | null;
  brand?: string | null;
  /** The barcode number. */
  gtin?: string | null;
  condition?: "new" | "refurbished" | "used";
  /** Without variants, its price before a sale. */
  compareAtMinor?: number | null;
  /** Null in an exported store, when Markii kept the number back (`./stock`). */
  stock: number | null;
  /** Sold past zero (`./stock`): buyable at any stock level. Absent is `false`. */
  continueSelling?: boolean;
  /** False: no count is kept, so it is always available. Absent is `true`. */
  trackStock?: boolean;
  /** False: counted, but shoppers are not told the number. Absent is `true`. */
  showStock?: boolean;
  /** The store's own answer (`./stock`), in an exported store. */
  inStock?: boolean;
  images: string[];
  /** Related products, in the merchant's order. **Only ones that can be shown**: the caller leaves out the rest. */
  suggestedProductIds: number[];
};

export type RenderCategory = {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  description: string | null;
};

/** Published collections only — the caller filters. */
export type RenderCollection = {
  id: number;
  handle: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
};

/**
 * A collection's products, in the merchant's order — rules evaluated, enabled
 * only. The one catalogue lookup a page can need that is not in the lists it
 * was handed, so it is a function the caller supplies: Markii queries its
 * database, an export calls the storefront API. **By handle, not by row**, so
 * neither side's record type leaks into the other's — the renderer only ever
 * asks for a collection it found in the `collections` list it was given.
 */
export type MembersOf = (handle: string, limit: number) => Promise<RenderProduct[]>;

/** Which products a block wants: every filter given applies, oldest first. */
export type ProductQuery = { ids?: number[]; slug?: string; categoryId?: number; limit: number };

/**
 * The store's products, enabled only. **A lookup rather than a list** (D142): a
 * page draws a few dozen at most, and handing every page the whole catalogue made
 * the cart of a store with a thousand products load all thousand.
 */
export type ProductsOf = (which: ProductQuery) => Promise<RenderProduct[]>;

/** `ProductsOf` over a list already in hand. */
export function productsFrom(products: RenderProduct[]): ProductsOf {
  return async ({ ids, slug, categoryId, limit }) =>
    products
      .filter(
        (p) =>
          p.enabled &&
          (ids === undefined || ids.includes(p.id)) &&
          (slug === undefined || p.slug === slug) &&
          (categoryId === undefined || p.categoryId === categoryId),
      )
      .slice(0, limit);
}

/**
 * A blog post as a listing draws it — `/blog` and the `blogPosts` block. Markii
 * passes its rows' fields, an export passes what `GET /api/blog/posts` returns.
 * `status` labels a draft or scheduled post, which only the preview lists;
 * omitted, a post is drawn as published.
 */
export type RenderPost = {
  handle: string;
  title: string;
  /** What shoppers see: the merchant's excerpt, else one taken from the body. */
  excerpt: string;
  coverImage: string | null;
  coverAlt: string;
  author: string;
  /** ISO; null only for a draft, which only the preview lists. */
  publishedAt: string | null;
  status?: "draft" | "scheduled" | "published";
  /** Members-only (§18.9): listed with its title and excerpt, labelled, its body behind the gate. */
  membersOnly?: boolean;
};

/**
 * The store's newest live posts, for the `blogPosts` block — looked up only
 * when a page holds one, like `MembersOf`. Live only, in the preview too: a
 * block on a page shows what shoppers will see there.
 */
export type PostsOf = (limit: number) => Promise<RenderPost[]>;
