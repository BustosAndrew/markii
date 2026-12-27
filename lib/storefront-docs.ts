import "server-only";

import { articleToMarkdown } from "@markii/renderer/article";
import { pageToMarkdown } from "@markii/renderer/to-markdown";
import { storeView } from "@markii/renderer/views";
import {
  bundleFromDb,
  generateAgentMd,
  generateLlmsFullTxt,
  generateLlmsTxt,
  generateSitemaps,
  sitemapIndexXml,
  type DiscoveryPage,
} from "./generators";
import { defaultWallet } from "./integrations";
import { usableRails } from "./payments";
import { contentLanguage, publishedPages, translateDocument, type SiteData } from "./storefront";
import { bundleOf, membersByHandle, productAddresses, productsOf } from "@/lib/storefront/catalogue";
import { livePostsForDocs, postsOfSite } from "./blog/queries";
import { descriptionOf } from "./blog/rules";

/**
 * The agent-facing documents a storefront publishes, rendered from one
 * place.
 *
 * They used to be assembled inline in their own route handlers, which was fine
 * while those routes were the only caller. The MCP `markii://site/{slug}/…`
 * resources are a second one, and the options are the part that would drift:
 * `agent.md` needs the payout address resolved through `defaultWallet`, and both
 * need the site's enabled rails and whether purchases are on. A resource that
 * quietly rendered without them would show a merchant a document their store
 * does not serve — which is the failure mode worth designing out, because it
 * looks correct.
 *
 * **The merchant's own pages reach these documents as of M5** (D51): the
 * sitemap lists them, `llms.txt` links them, `llms-full.txt` carries their full
 * text as Markdown. All three read one list (`listedPages`) — **published
 * pages only, and never one marked noindex**: a merchant hiding a page from
 * search engines is not asking for it to be advertised to agents instead.
 *
 * **None of these log traffic**, and the routes still do. An agent crawl is an
 * event that happened; a merchant reading their own store's document through
 * MCP is not one, and counting it would inflate the analytics the merchant uses
 * to judge whether agents find them at all.
 */

/** In the request's language (migration 0057) — `/fr/llms.txt` lists the French pages. */
async function listedPages(data: SiteData) {
  const pages = (await publishedPages(data.site.id)).filter((p) => !p.seo.noindex);
  return Promise.all(pages.map((p) => translateDocument(data, p)));
}

/**
 * Multi-language content: each language's `llms.txt` and `llms-full.txt`
 * names the others, so an agent that found one finds every version. Empty for
 * a one-language store.
 */
function otherLanguages(data: SiteData, file: string): string {
  const others = data.languageLinks.filter((l) => !l.current);
  if (others.length === 0) return "";
  const lines = others.map((l) => {
    const prefix = l.code === data.defaultLanguage ? "" : `/${l.code}`;
    return `- [${l.nativeName}](${data.rootUrl}${prefix}/${file}) (${l.code})`;
  });
  return ["", "## Other languages", "", "This store is also available in:", "", ...lines, ""].join("\n");
}

/**
 * Members-only pages and posts (§18.9) are still **listed** — their page is a
 * real public teaser with a way to join — and said to be members-only, so an
 * agent does not fetch one expecting the content. Their full text is never in
 * `llms-full.txt`.
 */
function membersNote(description: string | undefined, gated: boolean): string | undefined {
  if (!gated) return description;
  return description ? `Members only. ${description}` : "Members only.";
}

function discovery(p: { title: string; path: string; seo: { description?: string }; requiresTierId: number | null }): DiscoveryPage {
  return { title: p.title, path: p.path, description: membersNote(p.seo.description || undefined, p.requiresTierId != null) };
}

/**
 * Live blog posts the documents may name — never a noindex one, for the same
 * reason as pages. Newest first.
 */
async function listedPosts(data: SiteData) {
  return (await livePostsForDocs(data.site.id, contentLanguage(data))).filter((p) => !p.seo.noindex);
}

/** How many posts `llms.txt` lists and `llms-full.txt` carries in full; the rest are one link away. */
const POSTS_IN_DOCS = 20;
const POSTS_IN_FULL_TEXT = 50;

function postDiscovery(p: Awaited<ReturnType<typeof listedPosts>>[number]): DiscoveryPage {
  return { title: p.title, path: `/blog/${p.handle}`, description: membersNote(descriptionOf(p) || undefined, p.requiresTierId != null) };
}

/** The pages `llms.txt` and `agent.md` advertise — the home page is the store link itself. */
async function advertisedPages(data: SiteData): Promise<DiscoveryPage[]> {
  return (await listedPages(data)).filter((p) => p.path !== "/").map(discovery);
}

export async function renderLlmsTxt(data: SiteData): Promise<string> {
  const text = generateLlmsTxt(await bundleOf(data), data.baseUrl, {
    rails: await usableRails(data.site),
    purchasesEnabled: data.site.purchasesEnabled,
    pages: await advertisedPages(data),
    posts: (await listedPosts(data)).slice(0, POSTS_IN_DOCS).map(postDiscovery),
  });
  return text + otherLanguages(data, "llms.txt");
}

export async function renderAgentMd(data: SiteData): Promise<string> {
  const [payTo, rails, pages] = await Promise.all([
    data.site.walletAddress ?? defaultWallet(data.site.orgId),
    usableRails(data.site),
    advertisedPages(data),
  ]);
  return generateAgentMd(await bundleOf(data), data.baseUrl, {
    payTo,
    rails,
    purchasesEnabled: data.site.purchasesEnabled,
    pages,
  });
}

/**
 * Every listed page's full text, home included — its published design is the
 * store's front page and often its only statement of what the store is. Null
 * when the store has published no pages: there is nothing to serve, and an
 * empty document would claim otherwise.
 */
export async function renderLlmsFullTxt(data: SiteData): Promise<string | null> {
  const [allPages, allPosts] = await Promise.all([listedPages(data), listedPosts(data)]);
  // Full text is what a members-only page or post withholds, so neither is here (§18.9).
  const pages = allPages.filter((p) => p.requiresTierId == null);
  const posts = allPosts.filter((p) => p.requiresTierId == null);
  if (pages.length === 0 && posts.length === 0) return null;
  const { baseUrl, cats, colls, site } = data;
  const ctx = {
    baseUrl,
    productsOf: productsOf(data),
    categories: cats,
    collections: colls,
    values: { store: storeView(site, { baseUrl, productCount: data.productCount, collections: colls }) },
    membersOf: membersByHandle(data),
    postsOf: postsOfSite(site.id, contentLanguage(data)),
    // The document's title is the h1; each page's own h1 sits under its ## section.
    headingOffset: 2,
  };
  const rendered = await Promise.all(
    pages.map(async (p) => ({ ...discovery(p), markdown: await pageToMarkdown(p.tree, ctx) })),
  );
  const postSections = posts.slice(0, POSTS_IN_FULL_TEXT).map((p) => ({
    ...postDiscovery(p),
    publishedAt: p.publishedAt!.toISOString(),
    markdown: articleToMarkdown(p.body, baseUrl),
  }));
  return generateLlmsFullTxt({ site: { name: site.name } }, baseUrl, rendered, postSections) + otherLanguages(data, "llms-full.txt");
}

/**
 * `/sitemap.xml` (D149): the store's one sitemap or, when it is too big for one file,
 * a list of its parts. A part is `/sitemap.xml?part=2`, and null when there is no such
 * part. Every language's address lists the same thing, so the parts are named once,
 * under the store's own.
 */
export async function renderSitemapXml(data: SiteData, part?: string | null): Promise<string | null> {
  const [pages, posts] = await Promise.all([listedPages(data), listedPosts(data)]);
  const blog = posts.length > 0 ? ["/blog", ...posts.map((p) => `/blog/${p.handle}`)] : [];
  const addresses = {
    ...bundleFromDb(data.site, data.cats, [], data.colls),
    products: (await productAddresses(data)).map((slug) => ({ slug })),
  };
  const files = generateSitemaps(addresses, data.baseUrl, [...pages.map((p) => p.path), ...blog], {
    codes: data.languages,
    defaultLanguage: data.defaultLanguage,
    rootUrl: data.rootUrl,
  });
  if (part != null) return /^[1-9]\d{0,4}$/.test(part) ? (files[Number(part) - 1] ?? null) : null;
  return files.length === 1 ? files[0] : sitemapIndexXml(files.map((_, i) => `${data.rootUrl}/sitemap.xml?part=${i + 1}`));
}
