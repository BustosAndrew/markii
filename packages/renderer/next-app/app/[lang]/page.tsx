import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fill } from "@markii/renderer/i18n";
import { defaultHomeTree } from "@markii/renderer/presets";
import { labelsOf } from "../../lib/language";
import { getStore } from "../../lib/markii";
import { documentOf, seoOf, StorePage } from "../../lib/page";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const store = await getStore((await params).lang);
  if (!store) return {};
  const seo = seoOf(store, "page", "home");
  const description =
    seo.description || (store.store.agentDiscovery ? fill(labelsOf(store.store).store.agentReadableDescription, { store: store.store.name }) : undefined);
  return { title: seo.title || store.store.name, description, robots: seo.noindex ? { index: false } : undefined };
}

/** The published home page, or the renderer's default home when the store has none. */
export default async function Home({ params }: Props) {
  const { lang } = await params;
  const store = await getStore(lang);
  if (!store) notFound();
  return (
    <StorePage
      store={store}
      lang={lang}
      path="/"
      tree={documentOf(store, "page", "home") ?? defaultHomeTree(store.store, undefined, labelsOf(store.store).store)}
    />
  );
}
