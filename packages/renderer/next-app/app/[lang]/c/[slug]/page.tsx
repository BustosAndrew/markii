import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fill } from "@markii/renderer/i18n";
import { PageLinks, pageAsked, PRODUCTS_PER_PAGE } from "@markii/renderer/paging";
import { plainText } from "@markii/renderer/views";
import { labelsOf } from "../../../../lib/language";
import { getProductPage, getStore, siteBase } from "../../../../lib/markii";
import { listingTree } from "../../../../lib/listing";
import { StorePage } from "../../../../lib/page";

type Props = { params: Promise<{ lang: string; slug: string }>; searchParams: Promise<{ page?: string | string[] }> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { lang, slug } = await params;
  const store = await getStore(lang);
  const category = store?.categories.find((c) => c.slug === slug);
  if (!category || !store) return {};
  const title = `${category.name} — ${store.store.name}`;
  const page = pageAsked((await searchParams).page) ?? 1;
  return { title: page > 1 ? fill(labelsOf(store.store).blog.pageTitle, { title, page }) : title };
}

/** A category: its name, its description, and its products and its subcategories', a page at a time. */
export default async function CategoryRoute({ params, searchParams }: Props) {
  const { lang, slug } = await params;
  const store = await getStore(lang);
  const category = store?.categories.find((c) => c.slug === slug);
  if (!store || !category) notFound();
  const page = pageAsked((await searchParams).page);
  if (page === null) notFound();
  const children = store.categories.filter((c) => c.parentId === category.id);
  const at = await getProductPage(lang, page, { categoryIds: [category.id, ...children.map((c) => c.id)] });
  if (page > at.pages) notFound();
  const description = plainText(category.description);
  const path = `/c/${category.slug}`;
  return (
    <StorePage
      store={store}
      lang={lang}
      path={path}
      tree={listingTree([
        { type: "heading", props: { text: category.name.slice(0, 200), level: 1 } },
        ...(description ? [{ type: "text", props: { markdown: description.slice(0, 2000) } }] : []),
        { type: "productGrid", props: { source: "category", categorySlug: category.slug, limit: PRODUCTS_PER_PAGE } },
      ])}
      // Its one listing is this category, which on this page is these.
      extra={{ productsOf: async () => at.items }}
      after={<PageLinks baseUrl={siteBase(lang)} path={path} labels={labelsOf(store.store).nav} at={at} />}
    />
  );
}
