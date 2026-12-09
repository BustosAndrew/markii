import "server-only";
import { notFound } from "@/lib/api";
import { packageSourceRows } from "@/lib/builder/queries";
import { packageFromDesign, type ThemePackage } from "@markii/renderer/theme-package";
import { loadSite, storefrontHalted, type SiteData } from "@/lib/storefront";
import { applyDocument, type StoredFields } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import type { PageNode, PageSeo } from "@markii/renderer/types";

/**
 * The one door the storefront read API (D53) goes through — `loadSite`, as
 * every storefront route does, so standing and the merchant's own pause apply
 * without a route having to remember them.
 *
 * Two refusals, both a plain 404 like the storefront's own pages: a **halted**
 * store (shoppers are told it is unavailable, never why), and a request under
 * the builder's **preview** — the read API serves the published store only,
 * and a draft must never become readable by whoever holds a preview link.
 * `proxy.ts` already refuses storefront APIs under a preview; this holds if
 * that ever changes.
 */
export async function loadReadableSite(slug: string): Promise<SiteData> {
  const data = await loadSite(slug);
  if (!data || data.preview || storefrontHalted(data)) throw notFound("Store");
  return data;
}

export type MembersOnlyPage = { handle: string; requiresTierId: number };

/**
 * The store's published design as a theme package, or null when nothing is
 * published — and the pages in it that are members-only (§18.9).
 *
 * **A members-only page's tree is withheld**: it is replaced by an empty root
 * before the package is built, because this answer is public and cached, and
 * the tree *is* the paid content. Its title and SEO stay, as on its own page.
 * A reader asks `GET /api/pages/{handle}` for the tree, on a shopper's behalf.
 */
export async function publishedDesign(data: SiteData): Promise<{ design: ThemePackage | null; membersOnlyPages: MembersOnlyPage[] }> {
  const rows = await packageSourceRows(data.site.id);
  if (!rows) return { design: null, membersOnlyPages: [] };
  const membersOnlyPages: MembersOnlyPage[] = [];
  const translations = data.lang === data.defaultLanguage ? null : await translationsFor(data.site.id, data.lang, "document");
  const documents = rows.documents.map((original) => {
    const d = translations ? translatedRow(original, translations.get(original.id)) : original;
    if (d.kind !== "page" || d.publishedRequiresTierId == null || !d.publishedTree) return d;
    membersOnlyPages.push({ handle: d.publishedHandle ?? d.handle, requiresTierId: d.publishedRequiresTierId });
    return { ...d, publishedTree: withheldTree(d.publishedTree) };
  });
  const design = packageFromDesign({
    source: "published",
    publishedThemeId: data.site.themeId,
    design: rows.design,
    documents,
    savedBlocks: [],
  });
  return { design, membersOnlyPages };
}

/** The page's own root with nothing in it — the same node id, so nothing that follows ids breaks. */
/**
 * A document row with its **published** text in the request's language — the
 * same `applyDocument` the storefront's pages use, so `/fr/api/store` and a
 * `/fr/` page show one wording. A members-only page is translated and then
 * withheld like any other, so nothing gated leaks through a translation.
 */
function translatedRow<
  T extends { publishedTitle: string | null; publishedSeo: PageSeo | null; publishedTree: PageNode | null },
>(d: T, fields: StoredFields | undefined): T {
  if (!fields || !d.publishedTree) return d;
  const shown = applyDocument({ title: d.publishedTitle ?? "", seo: d.publishedSeo ?? {}, tree: d.publishedTree }, fields);
  return {
    ...d,
    publishedTitle: shown.title || d.publishedTitle,
    publishedSeo: d.publishedSeo == null && Object.keys(shown.seo).length === 0 ? d.publishedSeo : shown.seo,
    publishedTree: shown.tree,
  };
}

export function withheldTree(tree: PageNode): PageNode {
  return { id: tree.id, type: tree.type, props: {}, children: [] };
}
