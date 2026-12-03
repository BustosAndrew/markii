import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { logTraffic } from "@/lib/agents";
import { loadSite, storefrontHalted } from "@/lib/storefront";

type Props = { params: Promise<{ site: string }> };

/**
 * `/collections` — every published collection (§18.2). Server-rendered like the
 * rest of the storefront; a collection is a merchandising surface, and one the
 * merchant built and switched on deserves a page that lists it.
 */

function strip(html: string | null | undefined) {
  return (html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const data = await loadSite((await params).site);
  if (!data) return {};
  return {
    title: `${data.labels.collections.collections} — ${data.site.name}`,
    robots: data.site.indexed ? undefined : { index: false },
  };
}

export default async function CollectionsPage({ params }: Props) {
  const data = await loadSite((await params).site);
  if (!data || storefrontHalted(data)) notFound();
  const { site, colls, baseUrl } = data;

  await logTraffic({
    siteId: site.id,
    path: "/collections",
    userAgent: (await headers()).get("user-agent"),
  });

  const themeId = site.themeId ?? "studio";

  return (
    <ThemeRoot themeId={themeId} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} />
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${baseUrl}/`}>{site.name}</a> / {data.labels.collections.collections}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{data.labels.collections.collections}</h1>
          {colls.length === 0 ? (
            <p className="sf-lede">{data.labels.collections.none}</p>
          ) : null}
        </header>
        {colls.length > 0 ? (
          <ul className="sf-list" aria-label={data.labels.collections.collections}>
            {colls.map((c) => (
              <li key={c.id}>
                <a href={`${baseUrl}/collections/${c.handle}`}>{c.title}</a>
                {c.description ? <span className="sf-muted">{strip(c.description)}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </main>
      <StoreFooter data={data} />
    </ThemeRoot>
  );
}
