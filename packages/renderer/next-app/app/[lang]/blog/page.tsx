import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { blogStructuredData } from "@markii/renderer/article-view";
import { fill } from "@markii/renderer/i18n";
import { PostList } from "@markii/renderer/post-list";
import { labelsOf, localeOf } from "../../../lib/language";
import { getPosts, getStore, siteBase, toRenderPost } from "../../../lib/markii";
import { JsonLd, StorePage } from "../../../lib/page";

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ page?: string }> };

/**
 * `/blog` — your store's live posts, newest first, twenty to a page, read from
 * Markii and drawn with the same list Markii draws. Write posts in the Markii
 * dashboard (Blog); a scheduled post appears here when its time comes.
 */

function pageNumber(raw: string | undefined) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 1 ? n : 1;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { lang } = await params;
  const store = await getStore(lang);
  if (!store) return {};
  const page = pageNumber((await searchParams).page);
  const labels = labelsOf(store.store);
  const title = `${labels.blog.blog} — ${store.store.name}`;
  return {
    title: page > 1 ? fill(labels.blog.pageTitle, { title, page }) : title,
    alternates: { types: { "application/rss+xml": `${siteBase(lang)}/blog/feed.xml` } },
  };
}

export default async function BlogIndex({ params, searchParams }: Props) {
  const { lang } = await params;
  const store = await getStore(lang);
  const page = pageNumber((await searchParams).page);
  const list = store ? await getPosts(lang, page) : null;
  if (!store || !list || page > list.pages) notFound();

  const base = siteBase(lang);
  const labels = labelsOf(store.store);
  const posts = list.posts.map(toRenderPost);
  const jsonLd = blogStructuredData({
    name: `${store.store.name} — ${labels.blog.blog}`,
    url: `${base}/blog`,
    posts: list.posts.map((p) => ({ title: p.title, url: `${base}/blog/${p.handle}`, publishedAt: p.publishedAt })),
  });

  return (
    <StorePage store={store} lang={lang} path="/blog" before={<JsonLd data={jsonLd} />}>
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${base}/`}>{store.store.name}</a> / {labels.blog.blog}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{labels.blog.blog}</h1>
          {posts.length === 0 ? <p className="sf-lede">{labels.blog.noPosts}</p> : null}
        </header>
        {posts.length > 0 ? <PostList posts={posts} baseUrl={base} labels={labels} locale={localeOf(store.store)} /> : null}
        {list.pages > 1 ? (
          <nav className="sf-pager" aria-label={labels.blog.pages}>
            {page > 1 ? (
              <a href={`${base}/blog${page === 2 ? "" : `?page=${page - 1}`}`} rel="prev">
                {labels.blog.newer}
              </a>
            ) : (
              <span />
            )}
            {page < list.pages ? (
              <a href={`${base}/blog?page=${page + 1}`} rel="next">
                {labels.blog.older}
              </a>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </main>
    </StorePage>
  );
}
