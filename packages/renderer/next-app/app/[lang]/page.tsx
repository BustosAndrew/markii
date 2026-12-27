import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fill } from "@markii/renderer/i18n";
import { PageLinks, pageAsked } from "@markii/renderer/paging";
import { defaultHomeTree } from "@markii/renderer/presets";
import { labelsOf } from "../../lib/language";
import { getProductPage, getStore, siteBase } from "../../lib/markii";
import { documentOf, seoOf, StorePage } from "../../lib/page";

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ page?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const store = await getStore((await params).lang);
  if (!store) return {};
  const seo = seoOf(store, "page", "home");
  const description =
    seo.description || (store.store.agentDiscovery ? fill(labelsOf(store.store).store.agentReadableDescription, { store: store.store.name }) : undefined);
  return { title: seo.title || store.store.name, description, robots: seo.noindex ? { index: false } : undefined };
}

/**
 * The published home page. A store without one gets the renderer's default home:
 * every product, a page at a time.
 */
export default async function Home({ params, searchParams }: Props) {
  const { lang } = await params;
  const store = await getStore(lang);
  if (!store) notFound();
  const home = documentOf(store, "page", "home");
  if (home) return <StorePage store={store} lang={lang} path="/" tree={home} />;

  const page = pageAsked((await searchParams).page);
  if (page === null) notFound();
  const at = await getProductPage(lang, page);
  if (page > at.pages) notFound();
  const labels = labelsOf(store.store);
  return (
    <StorePage
      store={store}
      lang={lang}
      path="/"
      tree={defaultHomeTree(store.store, undefined, labels.store)}
      // Its one listing is "all products", which on this page are these.
      extra={{ productsOf: async () => at.items }}
      after={<PageLinks baseUrl={siteBase(lang)} path="/" labels={labels.nav} at={at} />}
    />
  );
}
