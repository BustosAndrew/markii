import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatPriceRange } from "@markii/renderer/format";
import { fill } from "@markii/renderer/i18n";
import { stockLine } from "@markii/renderer/stock";
import { labelsOf, localeOf } from "../../../lib/language";
import { getStore, siteBase, storeBase } from "../../../lib/markii";
import { StorePage } from "../../../lib/page";

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ q?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const store = await getStore((await params).lang);
  return { title: store ? labelsOf(store.store).search.title : "Search", robots: { index: false } };
}

type Result = { name: string; slug: string; priceMinor: number; priceMaxMinor?: number | null; currency: string; stock: number | null; inStock?: boolean; trackStock?: boolean; continueSelling?: boolean; membersOnly: boolean };

/**
 * Search, answered by the store's own `/api/search` in the page's language —
 * the same ranked search Markii's storefront and buying agents use, so all
 * three agree, and a French shopper finds products by their French names.
 */
export default async function SearchRoute({ params, searchParams }: Props) {
  const { lang } = await params;
  const store = await getStore(lang);
  if (!store) notFound();
  const q = ((await searchParams).q ?? "").trim().slice(0, 200);
  let results: Result[] = [];
  if (q) {
    const res = await fetch(`${storeBase(lang)}/api/search?q=${encodeURIComponent(q)}&limit=50`, { next: { revalidate: 60 } });
    if (res.ok) results = ((await res.json()) as { results: Result[] }).results;
  }
  const base = siteBase(lang);
  const labels = labelsOf(store.store);
  const locale = localeOf(store.store);
  return (
    <StorePage store={store} lang={lang} path="/search">
      <main className="sf-main">
        <header className="sf-hero">
          <h1 className="sf-title">{q ? fill(labels.search.resultsFor, { q }) : labels.search.title}</h1>
          <p className="sf-lede">
            {!q
              ? labels.search.hint
              : results.length === 0
                ? labels.search.noResults
                : results.length === 1
                  ? labels.search.foundOne
                  : fill(labels.search.foundMany, { count: results.length })}
          </p>
        </header>
        {results.length > 0 ? (
          <ul className="sf-list" aria-label={labels.search.results}>
            {results.map((p) => (
              <li key={p.slug}>
                <a href={`${base}/p/${p.slug}`}>{p.name}</a>
                <span>
                  <strong className="sf-price">{formatPriceRange(p.priceMinor, p.priceMaxMinor, p.currency, locale)}</strong>
                  <span className="sf-muted">
                    {stockLine(p, labels.product) ? ` — ${stockLine(p, labels.product)}` : ""}
                    {p.membersOnly ? ` — ${labels.members.membersOnly}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </main>
    </StorePage>
  );
}
