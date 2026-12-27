import type { StoreLabels } from "./i18n";
import type { PageNode } from "./types";

/**
 * Long product lists, a page at a time (D142, D144). Shared by Markii's own
 * storefronts and an exported one, so both cut a list in the same places.
 */

/** How many products a category, a collection or the plain home page shows at once. */
export const PRODUCTS_PER_PAGE = 48;

/** `?page=` as asked. Null for anything that is not a page number, which is a 404 like any other wrong address. */
export function pageAsked(raw: string | string[] | undefined): number | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === undefined || v === "") return 1;
  return /^[1-9]\d{0,5}$/.test(v) ? Number(v) : null;
}

/** Where a page of a list starts, and how many pages there are. An empty list has one. */
export function pageOf(total: number, page: number, size: number) {
  return { total, page, pages: Math.max(1, Math.ceil(total / size)), offset: (page - 1) * size };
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

/** Previous and next, under a product list too long for one page. Plain links, so a crawler follows them too. */
export function PageLinks({
  baseUrl,
  path,
  labels,
  at,
}: {
  baseUrl: string;
  /** The list's path on the store: `/`, `/c/{slug}`, `/collections/{handle}`, `/search?q=…`. */
  path: string;
  labels: Pick<StoreLabels["nav"], "pages" | "previousPage" | "nextPage">;
  at: { page: number; pages: number };
}) {
  if (at.pages < 2) return null;
  const list = `${baseUrl.replace(/\/$/, "")}${path}`;
  const href = (page: number) => (page === 1 ? list : `${list}${path.includes("?") ? "&" : "?"}page=${page}`);
  return (
    <nav className="sf-pager" aria-label={labels.pages}>
      {at.page > 1 ? <a href={href(at.page - 1)} rel="prev">{labels.previousPage}</a> : <span />}
      {at.page < at.pages ? <a href={href(at.page + 1)} rel="next">{labels.nextPage}</a> : <span />}
    </nav>
  );
}
