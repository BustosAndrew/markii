import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { redirectOrNotFound } from "@/lib/storefront/redirects";
import type { CollectionPage as SchemaCollectionPage, WithContext } from "schema-dts";
import { ProductCard } from "@/components/storefront/product-card";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { logTraffic } from "@/lib/agents";
import { StorefrontBuilderPage } from "@/components/storefront/builder-page";
import { collectionStructuredData } from "@markii/renderer/structured-data";
import { collectionView } from "@markii/renderer/views";
import { documentFor, loadSite, storefrontHalted } from "@/lib/storefront";
import { publishedCollectionByHandle, storefrontMembersOf } from "@/lib/storefront/collections";

type Props = { params: Promise<{ site: string; handle: string }> };

/**
 * `/collections/{handle}` — one published collection (§18.2), rendered as the
 * same product cards the home page uses, with a Schema.org `CollectionPage`
 * carrying an `ItemList` of the product URLs so an agent can read the set
 * without visiting each card.
 *
 * Membership is resolved **per request** — an automated collection is its
 * rules evaluated now, so "Under $20" cannot show a product that went to $30
 * this morning. An unpublished handle answers 404, exactly like one that never
 * existed: the merchant's publish switch must not leak what it is holding.
 */

function strip(html: string | null | undefined) {
  return (html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site: siteSlug, handle } = await params;
  const data = await loadSite(siteSlug);
  const collection = data?.colls.find((c) => c.handle === handle);
  if (!data || !collection) return {};
  return {
    title: `${collection.title} — ${data.site.name}`,
    description: strip(collection.description).slice(0, 160) || undefined,
    robots: data.site.indexed ? undefined : { index: false },
  };
}

export default async function CollectionPage({ params }: Props) {
  const { site: siteSlug, handle } = await params;
  const data = await loadSite(siteSlug);
  if (!data || storefrontHalted(data)) notFound();
  const { site, baseUrl } = data;

  const collection = await publishedCollectionByHandle(site.id, handle);
  if (!collection) return redirectOrNotFound(data, `/collections/${handle}`);

  await logTraffic({
    siteId: site.id,
    path: `/collections/${handle}`,
    userAgent: (await headers()).get("user-agent"),
  });

  const items = await storefrontMembersOf(collection);
  const themeId = site.themeId ?? "studio";
  const description = strip(collection.description);

  // The renderer's, so an exported store emits the same structured data (D53).
  const jsonLd = collectionStructuredData(collection, items, baseUrl) as WithContext<SchemaCollectionPage>;

  const collectionLd = (
    <script
      type="application/ld+json"
      // Trusted: built from the merchant's own catalog by this route.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  );

  /** A published collection template wins (M4); the CollectionPage JSON-LD stays the route's. */
  const template = await documentFor(data, "template", "collection");
  if (template) {
    return (
      <StorefrontBuilderPage
        data={data}
        tree={template.tree}
        documentId={template.id}
        before={collectionLd}
        scope={{ collection: collectionView(collection, { baseUrl, productCount: items.length }) }}
        extra={{ collectionProducts: items }}
      />
    );
  }

  return (
    <ThemeRoot themeId={themeId} theme={data.theme} preview={data.preview} lang={data.lang}>
      {collectionLd}
      <StoreTop data={data} />
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${baseUrl}/`}>{site.name}</a> /{" "}
          <a href={`${baseUrl}/collections`}>{data.labels.collections.collections}</a> / {collection.title}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{collection.title}</h1>
          {description ? <p className="sf-lede">{description}</p> : null}
          {items.length === 0 ? <p className="sf-lede">{data.labels.collections.empty}</p> : null}
        </header>
        {items.length > 0 ? (
          <ul className="sf-grid" aria-label={collection.title}>
            {items.map((p) => (
              <ProductCard
                labels={data.labels.product}
                locale={data.locale}
                key={p.id}
                name={p.name}
                href={`${baseUrl}/p/${p.slug}`}
                priceCents={p.priceCents}
                priceMaxCents={p.priceMaxCents}
                currency={p.currency}
                stock={p.stock}
                continueSelling={p.continueSelling}
                imageUrl={p.images[0]}
              />
            ))}
          </ul>
        ) : null}
      </main>
      <StoreFooter data={data} />
    </ThemeRoot>
  );
}
