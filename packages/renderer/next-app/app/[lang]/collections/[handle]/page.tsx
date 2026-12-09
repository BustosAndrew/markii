import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DEFAULT_TEMPLATE_TREES } from "@markii/renderer/presets";
import { collectionStructuredData } from "@markii/renderer/structured-data";
import { collectionView } from "@markii/renderer/views";
import { getCollectionProducts, getStore, siteBase } from "../../../../lib/markii";
import { documentOf, JsonLd, StorePage } from "../../../../lib/page";

type Props = { params: Promise<{ lang: string; handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, handle } = await params;
  const store = await getStore(lang);
  const collection = store?.collections.find((c) => c.handle === handle);
  return collection && store ? { title: `${collection.title} — ${store.store.name}` } : {};
}

/** A published collection: its template (or the default), with the route's own `CollectionPage` JSON-LD. */
export default async function CollectionRoute({ params }: Props) {
  const { lang, handle } = await params;
  const store = await getStore(lang);
  const collection = store?.collections.find((c) => c.handle === handle);
  if (!store || !collection) notFound();
  const items = await getCollectionProducts(lang, handle, 200);
  const baseUrl = siteBase(lang);
  return (
    <StorePage
      store={store}
      lang={lang}
      path={`/collections/${collection.handle}`}
      tree={documentOf(store, "template", "collection") ?? DEFAULT_TEMPLATE_TREES.collection()}
      before={<JsonLd data={collectionStructuredData(collection, items, baseUrl)} />}
      scope={{ collection: collectionView(collection, { baseUrl, productCount: items.length }) }}
      extra={{ collectionProducts: items }}
    />
  );
}
