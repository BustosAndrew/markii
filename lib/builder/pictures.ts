import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { imageRefs, type ThemePackage } from "@markii/renderer/theme-package";
import type { ActionContext } from "@/lib/actions/types";
import { ApiError } from "@/lib/api";
import { blogPosts, categories, collections, products, siteDesigns, siteDocuments, type DbHandle } from "@/lib/db";
import type { PageNode, PageSeo } from "@markii/renderer/types";
import { ownImagePath } from "./theme-assets";

/**
 * Which pictures are a store's own (D171).
 *
 * The brand agent was only *told* to use the store's own pictures, and an image
 * block takes any https address, so one invented address or one read off an
 * imported page was a broken or borrowed picture in the draft. Now an agent's
 * edit is refused when it adds a picture that is neither in the organization's
 * own storage nor already somewhere in this store. People may still link to
 * whatever they like.
 */

export type StorePicture = { url: string; usedIn: string[] };

type Doc = { kind: string; handle: string; title: string; seo: PageSeo; tree: PageNode };

/** Every picture in some documents, wherever in them it sits. */
function picturesIn(docs: Doc[], customCss = ""): string[] {
  const pkg = { theme: { customCss }, documents: docs, savedBlocks: [] };
  return imageRefs(pkg as unknown as Pick<ThemePackage, "theme" | "documents" | "savedBlocks">).map((r) => r.url);
}

export const picturesInTree = (tree: PageNode) => picturesIn([{ kind: "page", handle: "", title: "", seo: {}, tree }]);

/** Every picture this store uses, and where. Products come first, in the order they were made. */
export async function storePictures(db: DbHandle, siteId: number): Promise<StorePicture[]> {
  const [prods, cats, colls, posts, docs, [design]] = await Promise.all([
    db.select({ name: products.name, images: products.images }).from(products).where(eq(products.siteId, siteId)).orderBy(asc(products.id)),
    db.select({ name: categories.name, url: categories.imageUrl }).from(categories).where(eq(categories.siteId, siteId)),
    db.select({ name: collections.title, url: collections.imageUrl }).from(collections).where(eq(collections.siteId, siteId)),
    db.select({ name: blogPosts.title, url: blogPosts.coverImage }).from(blogPosts).where(eq(blogPosts.siteId, siteId)),
    db
      .select({
        kind: siteDocuments.kind,
        handle: siteDocuments.handle,
        title: siteDocuments.title,
        seo: siteDocuments.seo,
        tree: siteDocuments.draftTree,
        liveTree: siteDocuments.publishedTree,
      })
      .from(siteDocuments)
      .where(and(eq(siteDocuments.siteId, siteId), eq(siteDocuments.draftDeleted, false))),
    db.select({ css: siteDesigns.draftCustomCss }).from(siteDesigns).where(eq(siteDesigns.siteId, siteId)).limit(1),
  ]);

  const found = new Map<string, StorePicture>();
  const add = (url: string | null, usedIn: string) => {
    if (!url?.startsWith("https://")) return;
    const known = found.get(url);
    if (!known) found.set(url, { url, usedIn: [usedIn] });
    else if (!known.usedIn.includes(usedIn)) known.usedIn.push(usedIn);
  };
  for (const p of prods) for (const url of p.images) add(url, `product "${p.name}"`);
  for (const c of cats) add(c.url, `category "${c.name}"`);
  for (const c of colls) add(c.url, `collection "${c.name}"`);
  for (const p of posts) add(p.url, `blog post "${p.name}"`);
  for (const { liveTree, ...doc } of docs) {
    const where = `${doc.kind} "${doc.title}"`;
    for (const url of picturesIn([doc])) add(url, where);
    if (liveTree) for (const url of picturesInTree(liveTree)) add(url, `${where}, as it is live`);
  }
  for (const url of picturesIn([], design?.css ?? "")) add(url, "custom CSS");
  return [...found.values()];
}

/** Refuses an agent's edit that adds a picture the store does not have. Costs a query only when it might. */
export async function assertOwnPictures(ctx: ActionContext, siteId: number, before: string[], after: string[]): Promise<void> {
  if (ctx.actor.type !== "agent") return;
  const had = new Set(before);
  const unknown = after.filter((url) => !had.has(url) && !ownImagePath(url, ctx.actor.orgId!));
  if (unknown.length === 0) return;
  const store = new Set((await storePictures(ctx.db, siteId)).map((p) => p.url));
  const outside = unknown.find((url) => !store.has(url));
  if (outside) {
    throw new ApiError(
      "VALIDATION_ERROR",
      400,
      "That picture is not this store's. Use an address from list_pictures, get_product or a picture the merchant attached, exactly as given.",
      { reason: "outside_picture", url: outside },
    );
  }
}
