import "server-only";

import { and, count, desc, eq, gt, ilike, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";
import { blogPosts, db, type BlogPost } from "@/lib/db";
import type { PostsOf, RenderPost } from "@markii/renderer/catalog";
import { notFound } from "@/lib/api";
import { BLOG_PAGE_SIZE, descriptionOf, excerptOf, postStatus } from "./rules";
import { applyPost } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";

/**
 * Posts in another of the store's languages (migration 0057): `language` is
 * null for the store's own. A translation replaces text only — the post's
 * members-only gate is the original row's, so a translated body is gated
 * exactly as the original is.
 */
async function inLanguage(siteId: number, language: string | null | undefined, rows: BlogPost[]): Promise<BlogPost[]> {
  if (!language || rows.length === 0) return rows;
  const t = await translationsFor(siteId, language, "post");
  return rows.map((r) => applyPost(r, t.get(r.id)));
}

/**
 * Blog reads. The storefront's are "live only, as of now" — the one place
 * scheduling is decided, per request — and the builder preview sees drafts and
 * scheduled posts too, so a merchant can read a post before it goes out.
 */

function live(siteId: number, now: Date): SQL {
  return and(eq(blogPosts.siteId, siteId), isNotNull(blogPosts.publishedAt), lte(blogPosts.publishedAt, now))!;
}

/** `/blog`: newest first. `withDrafts` is the preview's, never a shopper's. */
export async function storefrontPosts(
  siteId: number,
  opts: { page?: number; withDrafts?: boolean; limit?: number; language?: string | null } = {},
) {
  const now = new Date();
  const limit = opts.limit ?? BLOG_PAGE_SIZE;
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const where = opts.withDrafts ? eq(blogPosts.siteId, siteId) : live(siteId, now);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(blogPosts)
      .where(where)
      // Drafts (no date) first in the preview, then newest.
      .orderBy(sql`${blogPosts.publishedAt} desc nulls first`, desc(blogPosts.id))
      .limit(limit)
      .offset((page - 1) * limit),
    db.select({ total: count() }).from(blogPosts).where(where),
  ]);
  return { posts: await inLanguage(siteId, opts.language, rows), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}

/** One post at `/blog/{handle}`, or null when shoppers cannot see it (the preview can). */
export async function storefrontPost(siteId: number, handle: string, withDrafts = false, language: string | null = null): Promise<BlogPost | null> {
  const [row] = await db
    .select()
    .from(blogPosts)
    .where(and(withDrafts ? eq(blogPosts.siteId, siteId) : live(siteId, new Date()), eq(blogPosts.handle, handle)))
    .limit(1);
  if (!row) return null;
  return (await inLanguage(siteId, language, [row]))[0];
}

/** A row as the renderer lists it — `/blog` and the `blogPosts` block. */
export function renderPost(row: BlogPost): RenderPost {
  return {
    handle: row.handle,
    title: row.title,
    excerpt: excerptOf(row),
    coverImage: row.coverImage,
    coverAlt: row.coverAlt,
    author: row.author,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    status: postStatus(row.publishedAt),
    membersOnly: row.requiresTierId != null,
  };
}

/** The block's ceiling (`blogPosts.limit`), so a render context cannot be asked for a whole archive. */
const POSTS_BLOCK_MAX = 12;

/**
 * `postsOf` for a render context: the store's newest live posts. Live only in
 * the preview too — a block on a page shows what shoppers will see there.
 */
export function postsOfSite(siteId: number, language: string | null = null): PostsOf {
  return async (limit) =>
    (await storefrontPosts(siteId, { limit: Math.max(1, Math.min(limit, POSTS_BLOCK_MAX)), language })).posts.map(renderPost);
}

/** Every live post, for the sitemap and the agent documents. */
export async function livePostsForDocs(siteId: number, language: string | null = null) {
  const rows = await db
    .select()
    .from(blogPosts)
    .where(live(siteId, new Date()))
    .orderBy(desc(blogPosts.publishedAt))
    .limit(5_000);
  return inLanguage(siteId, language, rows);
}

export function postSummary(row: BlogPost) {
  return {
    id: row.id,
    handle: row.handle,
    title: row.title,
    excerpt: excerptOf(row),
    coverImage: row.coverImage,
    coverAlt: row.coverAlt,
    author: row.author,
    status: postStatus(row.publishedAt),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    path: `/blog/${row.handle}`,
    /** Members-only (§18.9): the tier whose holders read the body. Null: everyone. */
    requiresTierId: row.requiresTierId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The dashboard's list: every post, any status. */
export async function dashboardPosts(siteId: number, opts: { q?: string; status?: string; limit: number; offset: number }) {
  const now = new Date();
  const conditions: SQL[] = [eq(blogPosts.siteId, siteId)];
  if (opts.q) {
    const like = `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(or(ilike(blogPosts.title, like), ilike(blogPosts.handle, like))!);
  }
  if (opts.status === "draft") conditions.push(sql`${blogPosts.publishedAt} is null`);
  if (opts.status === "scheduled") conditions.push(gt(blogPosts.publishedAt, now));
  if (opts.status === "published") conditions.push(lte(blogPosts.publishedAt, now));
  const where = and(...conditions);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(blogPosts)
      .where(where)
      .orderBy(sql`${blogPosts.publishedAt} desc nulls first`, desc(blogPosts.id))
      .limit(opts.limit)
      .offset(opts.offset),
    db.select({ total: count() }).from(blogPosts).where(where),
  ]);
  return { total, items: rows.map(postSummary) };
}

export async function dashboardPost(siteId: number, postId: number) {
  const [row] = await db
    .select()
    .from(blogPosts)
    .where(and(eq(blogPosts.siteId, siteId), eq(blogPosts.id, postId)))
    .limit(1);
  if (!row) throw notFound("Post");
  return { ...postSummary(row), body: row.body, excerpt: row.excerpt, autoExcerpt: excerptOf(row), seo: row.seo, description: descriptionOf(row) };
}
