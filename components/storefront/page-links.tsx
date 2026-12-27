import type { SiteData } from "@/lib/storefront";
import type { ProductPage } from "@/lib/storefront/catalogue";

/** Previous and next, under a product list too long for one page (D142). Plain links, so a crawler follows them too. */
export function PageLinks({ data, path, at }: { data: Pick<SiteData, "baseUrl" | "labels">; path: string; at: Pick<ProductPage, "page" | "pages"> }) {
  if (at.pages < 2) return null;
  const l = data.labels.nav;
  const href = (page: number) => `${data.baseUrl.replace(/\/$/, "")}${path}${page === 1 ? "" : `?page=${page}`}`;
  return (
    <nav className="sf-pager" aria-label={l.pages}>
      {at.page > 1 ? <a href={href(at.page - 1)} rel="prev">{l.previousPage}</a> : <span />}
      {at.page < at.pages ? <a href={href(at.page + 1)} rel="next">{l.nextPage}</a> : <span />}
    </nav>
  );
}
