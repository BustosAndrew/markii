import type { ReactNode } from "react";
import type { DataValues } from "@markii/renderer/bindings";
import { LanguageAlternates } from "@markii/renderer/language-switcher";
import { DEFAULT_REGION_TREES } from "@markii/renderer/presets";
import { BuilderPage, BuilderRegion, type RenderContext } from "@markii/renderer/render";
import { cssProblems } from "@markii/renderer/sanitize";
import { ThemeShell } from "@markii/renderer/theme-shell";
import { resolveTheme } from "@markii/renderer/tokens";
import type { DocumentKind, PageNode } from "@markii/renderer/types";
import { storeView } from "@markii/renderer/views";
import { labelsOf, languageLinks, localeOf } from "./language";
import { getCollectionProducts, getForm, getPosts, getProducts, siteBase, siteUrl, storeBase, toRenderPost, type StoreJson } from "./markii";

/**
 * A page of this store, drawn exactly as Markii draws it: the same renderer,
 * the same theme, the same published regions, in the page's language.
 * Whatever the merchant has not designed falls back to the renderer's own
 * default layouts.
 */

/** A document from the published design, or null. */
export function documentOf(store: StoreJson, kind: DocumentKind, handle: string): PageNode | null {
  // Published trees carry their node ids; the package schema only makes them optional for imports.
  return (store.design?.documents.find((d) => d.kind === kind && d.handle === handle)?.tree as PageNode | undefined) ?? null;
}

export function seoOf(store: StoreJson, kind: DocumentKind, handle: string) {
  return store.design?.documents.find((d) => d.kind === kind && d.handle === handle)?.seo ?? {};
}

/**
 * Where a form on this site posts. With your storefront key, to this app's own
 * `/api/forms/{handle}`, which forwards it from this server and keeps the
 * shopper here. Without one, straight to your store on Markii — forwarding
 * unkeyed would make every shopper look like this server to Markii's spam
 * limits, so one busy minute would lock everyone out. The shopper then lands
 * on the form's page on your Markii store afterwards, in the same language.
 */
export function formAction(lang: string, handle: string): string {
  return process.env.MARKII_STOREFRONT_KEY ? `${siteBase(lang)}/api/forms/${handle}` : `${storeBase(lang)}/api/forms/${handle}`;
}

export async function renderContext(store: StoreJson, lang: string, path: string, extra: Partial<RenderContext> = {}): Promise<RenderContext> {
  const baseUrl = siteBase(lang);
  return {
    baseUrl,
    productsOf: async (which) => (await getProducts(lang, which)).items,
    categories: store.categories,
    collections: store.collections,
    membersOf: async (handle, limit) => (await getCollectionProducts(lang, handle, limit)).items,
    formOf: async (handle) => {
      const f = await getForm(lang, handle);
      return f
        ? { handle: f.handle, name: f.name, fields: f.fields, submitLabel: f.submitLabel, ...(f.optionLabels ? { optionLabels: f.optionLabels } : {}) }
        : null;
    },
    formAction: (handle) => formAction(lang, handle),
    // Only fetched when a page holds a latest-posts block; a store with no blog lists nothing.
    postsOf: async (limit) => (await getPosts(lang, 1, limit))?.posts.map(toRenderPost) ?? [],
    values: { store: storeView(store.store, { baseUrl, productCount: store.store.productCount, collections: store.collections }) },
    labels: labelsOf(store.store),
    locale: localeOf(store.store),
    languageLinks: languageLinks(store.store, path, siteUrl()),
    ...extra,
  };
}

export async function StorePage({
  store,
  lang,
  path,
  tree,
  scope,
  extra,
  before,
  after,
  children,
}: {
  store: StoreJson;
  /** The page's `[lang]`. */
  lang: string;
  /** The page's path without a language prefix (`/p/shirt`) — what the language switcher links to in each language. */
  path: string;
  /** The page's document. Absent for a page drawn as plain storefront markup (`children`), like search results. */
  tree?: PageNode;
  children?: ReactNode;
  scope?: Omit<Partial<DataValues>, "store" | "item">;
  extra?: Partial<RenderContext>;
  /** Route-level structured data no design may remove. */
  before?: ReactNode;
  /** Under the design: links to the other pages of a long list. */
  after?: ReactNode;
}) {
  // Regions get the store alone, as on Markii; the page's own product, collection or page data is for the page.
  const shared = await renderContext(store, lang, path);
  const ctx: RenderContext = { ...shared, ...extra, values: { ...shared.values, ...scope } };
  const theme = resolveTheme(store.design?.theme.themeId ?? store.store.themeId, store.design?.theme.tokens);
  const announcement = documentOf(store, "region", "announcement");
  const header = documentOf(store, "region", "header") ?? DEFAULT_REGION_TREES.header();
  const footer = documentOf(store, "region", "footer");
  const css = store.design?.theme.customCss ?? "";
  const links = shared.languageLinks ?? [];
  const own = links.find((l) => l.code === store.store.defaultLanguage)?.href ?? `${siteUrl()}/`;
  return (
    <ThemeShell theme={theme}>
      {/* `hreflang` for every language of this page; React lifts them into <head>. */}
      <LanguageAlternates links={links} defaultHref={own} />
      {before}
      {announcement ? <BuilderRegion region="announcement" tree={announcement} ctx={shared} /> : null}
      <BuilderRegion region="header" tree={header} ctx={shared} />
      {tree ? <BuilderPage tree={tree} ctx={ctx} /> : children}
      {after ? <div className="sf-main">{after}</div> : null}
      {footer ? <BuilderRegion region="footer" tree={footer} ctx={shared} /> : null}
      {/* Checked here as Markii checks it: it cannot contain "<", so it cannot leave this element. */}
      {css && cssProblems(css).length === 0 ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null}
    </ThemeShell>
  );
}

/** Structured data as a script tag. */
export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
