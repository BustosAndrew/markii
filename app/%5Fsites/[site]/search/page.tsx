import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { logTraffic } from "@/lib/agents";
import { recordSearch } from "@/lib/analytics/record";
import { formatPriceRange } from "@/lib/generators";
import { contentLanguage, loadSite, storefrontHalted } from "@/lib/storefront";
import { normalizeQuery, searchProducts } from "@/lib/storefront/search";
import { fill } from "@markii/renderer/i18n";
import { PRODUCTS_PER_PAGE, PageLinks, pageAsked, pageOf } from "@markii/renderer/paging";
import { stockLine } from "@markii/renderer/stock";

type Props = {
  params: Promise<{ site: string }>;
  searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
};

/**
 * `/search?q=…` on a storefront (G6) — the human face of the same query
 * `GET /api/search` answers for agents.
 *
 * Server-rendered, no island: a `<form method="get">` is the whole interaction,
 * which is exactly the kind of page storefronts are meant to be. Results are
 * the same `sf-list` the category page renders, so a search result and a
 * category listing read identically to a shopper and to a crawler.
 */

function firstParam(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const data = await loadSite((await params).site);
  if (!data) return {};
  const q = normalizeQuery(firstParam((await searchParams).q));
  return {
    title: q ? `“${q}” — ${data.site.name}` : `${data.labels.search.title} — ${data.site.name}`,
    /**
     * Never indexed, whatever the site's own setting: a search page is a
     * query, not content, and letting crawlers index every `?q=` is how a store
     * ends up with ten thousand thin pages in a search engine.
     */
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({ params, searchParams }: Props) {
  const data = await loadSite((await params).site);
  if (!data || storefrontHalted(data)) notFound();
  const { site, baseUrl } = data;
  const asked = await searchParams;
  const q = normalizeQuery(firstParam(asked.q));
  const page = pageAsked(asked.page);
  if (page === null) notFound();

  await logTraffic({
    siteId: site.id,
    path: "/search",
    userAgent: (await headers()).get("user-agent"),
  });

  const { results, total } = await searchProducts(site.id, q, {
    limit: PRODUCTS_PER_PAGE,
    offset: (page - 1) * PRODUCTS_PER_PAGE,
    language: contentLanguage(data),
  });
  if (page === 1) await recordSearch(site.id, q, total);
  const at = pageOf(total, page, PRODUCTS_PER_PAGE);
  if (page > at.pages) notFound();
  const themeId = site.themeId ?? "studio";

  return (
    <ThemeRoot themeId={themeId} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} searchQuery={q} />
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${baseUrl}/`}>{site.name}</a> / {data.labels.search.title}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{q ? fill(data.labels.search.resultsFor, { q }) : data.labels.search.title}</h1>
          <p className="sf-lede">
            {!q
              ? data.labels.search.hint
              : total === 0
                ? data.labels.search.noResults
                : total === 1
                  ? data.labels.search.foundOne
                  : fill(data.labels.search.foundMany, { count: total })}
          </p>
        </header>
        {results.length > 0 ? (
          <ul className="sf-list" aria-label={data.labels.search.results}>
            {results.map(({ product: p }) => (
              <li key={p.id}>
                <a href={`${baseUrl}/p/${p.slug}`}>{p.name}</a>
                <span>
                  <strong className="sf-price">{formatPriceRange(p.priceCents, p.priceMaxCents, p.currency, data.locale)}</strong>
                  <span className="sf-muted">
                    {stockLine(p, data.labels.product) ? ` — ${stockLine(p, data.labels.product)}` : ""}
                    {p.requiresTierId != null ? ` — ${data.labels.members.membersOnly}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <PageLinks baseUrl={baseUrl} path={`/search?q=${encodeURIComponent(q)}`} labels={data.labels.nav} at={at} />
      </main>
      <StoreFooter data={data} />
    </ThemeRoot>
  );
}
