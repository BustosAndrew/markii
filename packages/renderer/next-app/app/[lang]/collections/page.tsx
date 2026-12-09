import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { labelsOf } from "../../../lib/language";
import { getStore } from "../../../lib/markii";
import { listingTree } from "../../../lib/listing";
import { StorePage } from "../../../lib/page";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const store = await getStore((await params).lang);
  return store ? { title: `${labelsOf(store.store).collections.collections} — ${store.store.name}` } : {};
}

/** Every published collection. */
export default async function CollectionsIndex({ params }: Props) {
  const { lang } = await params;
  const store = await getStore(lang);
  if (!store || store.collections.length === 0) notFound();
  return (
    <StorePage
      store={store}
      lang={lang}
      path="/collections"
      tree={listingTree([
        { type: "heading", props: { text: labelsOf(store.store).collections.collections, level: 1 } },
        { type: "collectionList", props: { limit: 24, showDescriptions: true } },
      ])}
    />
  );
}
