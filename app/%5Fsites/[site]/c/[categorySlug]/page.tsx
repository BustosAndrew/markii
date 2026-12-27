import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { redirectOrNotFound } from "@/lib/storefront/redirects";
import { PageLinks, pageAsked } from "@markii/renderer/paging";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { logTraffic } from "@/lib/agents";
import { formatPriceRange } from "@/lib/generators";
import { productPage } from "@/lib/storefront/catalogue";
import { fill } from "@markii/renderer/i18n";
import { stockLine } from "@markii/renderer/stock";
import { loadSite, storefrontHalted } from "@/lib/storefront";

type Props = {
  params: Promise<{ site: string; categorySlug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { site: siteSlug, categorySlug } = await params;
  const data = await loadSite(siteSlug);
  const cat = data?.cats.find((c) => c.slug === categorySlug);
  if (!data || !cat) return {};
  const title = `${cat.name} — ${data.site.name}`;
  const page = pageAsked((await searchParams).page) ?? 1;
  return {
    title: page > 1 ? fill(data.labels.blog.pageTitle, { title, page }) : title,
    robots: data.site.indexed ? undefined : { index: false },
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { site: siteSlug, categorySlug } = await params;
  const data = await loadSite(siteSlug);
  if (!data) notFound();
  const { site, cats, baseUrl } = data;
  const category = cats.find((c) => c.slug === categorySlug && c.enabled);
  if (storefrontHalted(data)) notFound();
  if (!category) return redirectOrNotFound(data, `/c/${categorySlug}`);
  const page = pageAsked((await searchParams).page);
  if (page === null) notFound();

  const children = cats.filter((c) => c.parentId === category.id && c.enabled);
  const at = await productPage(data, page, { categoryIds: [category.id, ...children.map((c) => c.id)] });
  if (page > at.pages) notFound();

  await logTraffic({
    siteId: site.id,
    path: `/c/${categorySlug}`,
    userAgent: (await headers()).get("user-agent"),
  });

  const themeId = site.themeId ?? "studio";

  return (
    <ThemeRoot themeId={themeId} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} />
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${baseUrl}/`}>{site.name}</a> / {category.name}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{category.name}</h1>
          {category.description ? (
            <p className="sf-lede">{category.description}</p>
          ) : null}
        </header>
        {children.length > 0 ? (
          <nav className="sf-nav" aria-label={data.labels.nav.subcategories}>
            {children.map((c) => (
              <a key={c.slug} href={`${baseUrl}/c/${c.slug}`}>
                {c.name}
              </a>
            ))}
          </nav>
        ) : null}
        <ul className="sf-list">
          {at.items.map((p) => (
            <li key={p.id}>
              <a href={`${baseUrl}/p/${p.slug}`}>{p.name}</a>
              <span>
                <strong className="sf-price">
                  {formatPriceRange(p.priceCents, p.priceMaxCents, p.currency, data.locale)}
                </strong>
                {stockLine(p, data.labels.product) ? (
                  <span className="sf-muted"> — {stockLine(p, data.labels.product)}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        <PageLinks baseUrl={baseUrl} labels={data.labels.nav} path={`/c/${category.slug}`} at={at} />
      </main>
      <StoreFooter data={data} />
    </ThemeRoot>
  );
}
