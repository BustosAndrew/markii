import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import type { PageNode } from "@markii/renderer/types";
import { blogPosts, collections, productOptions, products, siteDocuments, siteForms, type DbHandle } from "@/lib/db";
import {
  collectionSource,
  documentSource,
  formSource,
  type OptionSource,
  postSource,
  productSource,
  type Translatable,
  type TranslationKind,
} from "./content";

/**
 * What a translation translates (migration 0057): each thing's text in the
 * store's own language, read the way the storefront shows it.
 *
 * **A builder document is read from its published copy**, because a
 * translation lays text over the design shoppers see — and node ids, titles
 * and SEO can all differ in the draft. A page that has never been published
 * has nothing to translate yet, and is reported as not found here rather than
 * translated against a draft that may never ship.
 */
export type TranslationSource = {
  entityId: number;
  /** A name for the thing, in the store's own language — for lists and the audit log. */
  label: string;
  source: Translatable;
  /** Documents only: the published tree node keys are checked against. */
  tree: PageNode | null;
};

export async function translationSources(
  reader: DbHandle,
  siteId: number,
  kind: TranslationKind,
  ids: number[],
): Promise<Map<number, TranslationSource>> {
  const out = new Map<number, TranslationSource>();
  if (ids.length === 0) return out;
  if (kind === "product") {
    const rows = await reader
      .select({ id: products.id, name: products.name, description: products.description })
      .from(products)
      .where(and(eq(products.siteId, siteId), inArray(products.id, ids)));
    const optionRows = rows.length
      ? await reader
          .select({ productId: productOptions.productId, name: productOptions.name, values: productOptions.values })
          .from(productOptions)
          .where(inArray(productOptions.productId, rows.map((r) => r.id)))
          .orderBy(asc(productOptions.position))
      : [];
    const optionsOf = new Map<number, OptionSource[]>();
    for (const o of optionRows) optionsOf.set(o.productId, [...(optionsOf.get(o.productId) ?? []), { name: o.name, values: o.values }]);
    for (const r of rows) {
      out.set(r.id, { entityId: r.id, label: r.name, source: productSource(r, optionsOf.get(r.id) ?? []), tree: null });
    }
  } else if (kind === "collection") {
    const rows = await reader
      .select({ id: collections.id, title: collections.title, description: collections.description })
      .from(collections)
      .where(and(eq(collections.siteId, siteId), inArray(collections.id, ids)));
    for (const r of rows) out.set(r.id, { entityId: r.id, label: r.title, source: collectionSource(r), tree: null });
  } else if (kind === "post") {
    const rows = await reader
      .select({
        id: blogPosts.id,
        title: blogPosts.title,
        excerpt: blogPosts.excerpt,
        body: blogPosts.body,
        coverAlt: blogPosts.coverAlt,
        seo: blogPosts.seo,
      })
      .from(blogPosts)
      .where(and(eq(blogPosts.siteId, siteId), inArray(blogPosts.id, ids)));
    for (const r of rows) out.set(r.id, { entityId: r.id, label: r.title, source: postSource(r), tree: null });
  } else if (kind === "form") {
    const rows = await reader
      .select({
        id: siteForms.id,
        name: siteForms.name,
        submitLabel: siteForms.submitLabel,
        successMessage: siteForms.successMessage,
        fields: siteForms.fields,
      })
      .from(siteForms)
      .where(and(eq(siteForms.siteId, siteId), inArray(siteForms.id, ids)));
    for (const r of rows) out.set(r.id, { entityId: r.id, label: r.name, source: formSource(r), tree: null });
  } else {
    const rows = await reader
      .select({
        id: siteDocuments.id,
        kind: siteDocuments.kind,
        handle: siteDocuments.publishedHandle,
        title: siteDocuments.publishedTitle,
        seo: siteDocuments.publishedSeo,
        tree: siteDocuments.publishedTree,
      })
      .from(siteDocuments)
      .where(and(eq(siteDocuments.siteId, siteId), inArray(siteDocuments.id, ids)));
    for (const r of rows) {
      if (!r.tree || !r.handle) continue;
      const title = r.title ?? r.handle;
      out.set(r.id, {
        entityId: r.id,
        label: r.kind === "page" ? title : `${r.kind}: ${r.handle}`,
        source: documentSource({ title, seo: r.seo, tree: r.tree }),
        tree: r.tree,
      });
    }
  }
  return out;
}

export async function translationSource(reader: DbHandle, siteId: number, kind: TranslationKind, id: number): Promise<TranslationSource | null> {
  return (await translationSources(reader, siteId, kind, [id])).get(id) ?? null;
}
