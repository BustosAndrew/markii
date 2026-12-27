import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fill } from "@markii/renderer/i18n";
import { collectionListSize, PageLinks, pageAsked } from "@markii/renderer/paging";
import { DEFAULT_TEMPLATE_TREES } from "@markii/renderer/presets";
import { collectionStructuredData } from "@markii/renderer/structured-data";
import { collectionView } from "@markii/renderer/views";
import { labelsOf } from "../../../../lib/language";
import { getCollectionPage, getStore, siteBase } from "../../../../lib/markii";
import { documentOf, JsonLd, StorePage } from "../../../../lib/page";

type Props = { params: Promise<{ lang: string; handle: string }>; searchParams: Promise<{ page?: string | string[] }> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { lang, handle } = await params;
  const store = await getStore(lang);
  const collection = store?.collections.find((c) => c.handle === handle);
  if (!collection || !store) return {};
  const title = `${collection.title} — ${store.store.name}`;
  const page = pageAsked((await searchParams).page) ?? 1;
  return { title: page > 1 ? fill(labelsOf(store.store).blog.pageTitle, { title, page }) : title };
}

/**
 * A published collection: its template (or the default), with the route's own
 * `CollectionPage` JSON-LD. The listing in the template says how many go on a page.
 */
export default async function CollectionRoute({ params, searchParams }: Props) {
  const { lang, handle } = await params;
  const store = await getStore(lang);
  const collection = store?.collections.find((c) => c.handle === handle);
  if (!store || !collection) notFound();
  const page = pageAsked((await searchParams).page);
  if (page === null) notFound();
  const tree = documentOf(store, "template", "collection") ?? DEFAULT_TEMPLATE_TREES.collection();
  const at = await getCollectionPage(lang, handle, page, collectionListSize(tree));
  if (page > at.pages) notFound();
  const path = `/collections/${collection.handle}`;
  const baseUrl = siteBase(lang);
  return (
    <StorePage
      store={store}
      lang={lang}
      path={path}
      tree={tree}
      before={<JsonLd data={collectionStructuredData(collection, at.items, baseUrl, at)} />}
      scope={{ collection: collectionView(collection, { baseUrl, productCount: at.total }) }}
      extra={{ collectionProducts: at.items }}
      after={<PageLinks baseUrl={baseUrl} path={path} labels={labelsOf(store.store).nav} at={at} />}
    />
  );
}
