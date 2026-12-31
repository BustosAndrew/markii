import { and, asc, count, eq, isNotNull } from "drizzle-orm";
import { cache } from "react";
import { accountStanding, storefrontHeld, type AccountStanding } from "@/lib/billing/standing";
import {
  categories,
  db,
  organizations,
  products,
  siteDesigns,
  siteDocuments,
  sites,
  type Category,
  type Collection,
  type Site,
} from "@/lib/db";
import { previewBaseFor, requestPreviewState } from "@/lib/builder/preview";
import { resolveTheme } from "@markii/renderer/tokens";
import { REGION_HANDLES, type DocumentKind, type PageNode, type PageSeo, type RegionHandle } from "@markii/renderer/types";
import { publishedCollectionsFor } from "@/lib/storefront/collections";
import type { ThemeTokens } from "@markii/renderer/themes";
import { storefrontUrl } from "@/lib/queries";
import { isLanguageCode, languageInfo, languagePath } from "@markii/renderer/languages";
import type { LanguageLink } from "@markii/renderer/language-switcher";
import { labelsFor, type StoreLabels } from "@markii/renderer/i18n";
import { applyCollection, applyDocument } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import { requestedLanguage, requestedPath } from "@/lib/i18n/request";
import { withoutHeldRails } from "./x402-hold";

export type SiteData = {
  site: Site;
  cats: Category[];
  /**
   * How many products a shopper can see. **The products themselves are not here**
   * (D142): a page asks `lib/storefront/catalogue.ts` for the ones it draws.
   */
  productCount: number;
  /** Published only. Membership is resolved per page, not here — rules are evaluated at read time. */
  colls: Collection[];
  baseUrl: string;
  /**
   * Multi-language content (migration 0057). `lang` is the language this
   * request renders in — the store's own (`defaultLanguage`, unprefixed) or
   * one of its further `languages`, asked for by a `/{code}/` path prefix.
   * `baseUrl` carries that prefix, so every link a page builds stays in the
   * shopper's language; `rootUrl` never does (alternate links, the sitemap).
   * `colls` arrives translated, as products do from `lib/storefront/catalogue.ts`; anything untranslated is the
   * store's own text.
   */
  lang: string;
  defaultLanguage: string;
  /** Every language the store offers, its own first. */
  languages: string[];
  rootUrl: string;
  /** The storefront's fixed text in `lang` (`@markii/renderer/i18n`). */
  labels: StoreLabels;
  /** `Intl` locale for `lang` — prices and lists. */
  locale: string;
  /**
   * This page in every language the store offers — the switcher's links and
   * the `hreflang` alternates. Empty for a one-language store.
   */
  languageLinks: LanguageLink[];
  /**
   * The published theme with the site's published design tokens applied
   * (D51). Every page hands it to `ThemeRoot`, so a published palette or font
   * reaches the whole storefront, not only builder pages.
   */
  theme: ThemeTokens;
  /**
   * The merchant's theme CSS (M6) — published, or the draft's in the preview.
   * Emitted last on every page by `StoreFooter`, never on the cart or account
   * pages (`minimal`).
   */
  customCss: string;
  /**
   * The merchant's **published** head code — custom scripts (M6). Never the
   * draft: the preview does not run merchant scripts (they would report the
   * merchant's own editing as store traffic, on an origin framed by the
   * dashboard). Rendered by `StoreTop`, never on the cart or account pages.
   */
  headHtml: string;
  /**
   * True when this request is the builder's live preview of this site (D51):
   * pages render the **draft**, `theme` is the draft theme, and `baseUrl` keeps
   * every link inside the preview. Never true for a shopper — it needs a
   * preview token minted for this site and still unexpired.
   */
  preview: boolean;
  /**
   * The owning organization's standing with Markii, derived on this request.
   *
   * Carried here because `loadSite` is the one door every storefront page and
   * storefront API route already goes through — so a page cannot forget to ask,
   * and there is no second loader where the check could be missed.
   */
  standing: AccountStanding;
  /**
   * True when the trial ended with nothing bought. **Distinct from
   * `site.status === "paused"`**, which is the merchant pausing their own store:
   * one is their decision and the other is ours, they are undone by different
   * actions, and collapsing them would let a billing hold silently rewrite a
   * merchant's own setting.
   */
  billingHold: boolean;
};

/**
 * Whether the storefront must not serve — for **either** reason.
 *
 * The two causes stay separate everywhere they are recorded and are merged only
 * here, at the moment of asking "do we render". A merchant who paused their own
 * store and a merchant whose trial lapsed see different copy and reach different
 * remedies, but every page asks one question, so no page can check one cause and
 * forget the other.
 */
/** The language translated content is read in, or null for the store's own — what the content queries take. */
export function contentLanguage(data: Pick<SiteData, "lang" | "defaultLanguage">): string | null {
  return data.lang === data.defaultLanguage ? null : data.lang;
}

export function storefrontHalted(data: SiteData): boolean {
  // The merchant previewing their own draft sees it whatever the store's state.
  if (data.preview) return false;
  return data.site.status === "paused" || data.billingHold;
}

/**
 * Everything a storefront page/route needs, from the [site] slug segment. Once per
 * request: a page and its metadata both ask, and each used to load it all.
 */
export const loadSite = cache(async (siteSlug: string): Promise<SiteData | null> => {
  const [stored] = await db.select().from(sites).where(eq(sites.slug, siteSlug)).limit(1);
  if (!stored) return null;
  const site = { ...stored, paymentProviders: withoutHeldRails(stored.paymentProviders) };

  const [org] = await db
    .select({
      planGivenAt: organizations.planGivenAt,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
      subscriptionStatus: organizations.subscriptionStatus,
      freeTrialEndsAt: organizations.freeTrialEndsAt,
      pastDueSince: organizations.pastDueSince,
      suspendedAt: organizations.suspendedAt,
      suspendedReason: organizations.suspendedReason,
      closedAt: organizations.closedAt,
    })
    .from(organizations)
    .where(eq(organizations.id, site.orgId))
    .limit(1);

  /**
   * A storefront whose org row is missing is a broken foreign key, not an unpaid
   * account. Serving it beats dark-siting a merchant over Markii's own bug.
   */
  const standing: AccountStanding = org
    ? accountStanding(org)
    : { state: "ungated", reason: "No organization row for this site." };

  /**
   * A language the store does not offer — or its own language, prefixed — is
   * not a page of this store. Answered like any unknown path, so a prefix
   * cannot be used to probe which languages a store is preparing.
   */
  const defaultLanguage = isLanguageCode(site.defaultLanguage) ? site.defaultLanguage : "en";
  const languages = [defaultLanguage, ...(site.languages ?? []).filter((l) => l !== defaultLanguage && isLanguageCode(l))];
  const requested = await requestedLanguage();
  if (requested && (requested === defaultLanguage || !languages.includes(requested))) return null;
  const lang = requested ?? defaultLanguage;
  const translated = lang !== defaultLanguage;

  const [cats, published, [visible], collectionText, [design]] = await Promise.all([
    db.select().from(categories).where(eq(categories.siteId, site.id)).orderBy(asc(categories.id)),
    publishedCollectionsFor(site.id),
    db.select({ n: count() }).from(products).where(and(eq(products.siteId, site.id), eq(products.enabled, true))),
    translated ? translationsFor(site.id, lang, "collection") : null,
    db
    .select({
      publishedTokens: siteDesigns.publishedTokens,
      draftThemeId: siteDesigns.draftThemeId,
      draftTokens: siteDesigns.draftTokens,
      draftCustomCss: siteDesigns.draftCustomCss,
      publishedCustomCss: siteDesigns.publishedCustomCss,
      publishedHeadHtml: siteDesigns.publishedHeadHtml,
    })
    .from(siteDesigns)
    .where(eq(siteDesigns.siteId, site.id))
    .limit(1),
  ]);
  const colls = collectionText ? published.map((c) => applyCollection(c, collectionText.get(c.id))) : published;
  /**
   * A preview that was asked for but does not hold — expired, revoked, or a
   * token for another site — is a 404, not a quiet fall-back to the live store:
   * the editor must learn its session ended rather than show the wrong thing.
   */
  const previewState = await requestPreviewState();
  const preview = previewState.requested ? previewState.valid : null;
  if (previewState.requested && preview?.siteId !== site.id) return null;
  const inPreview = preview !== null;
  const rootUrl = inPreview ? previewBaseFor(site.slug, preview.token) : storefrontUrl(site);
  const path = await requestedPath();
  const languageLinks: LanguageLink[] =
    languages.length < 2
      ? []
      : languages.map((code) => ({
          code,
          nativeName: languageInfo(code).nativeName,
          href: `${rootUrl}${languagePath(path, code, defaultLanguage)}`.replace(/\/$/, "") || rootUrl,
          current: code === lang,
        }));
  return {
    site,
    cats,
    productCount: Number(visible?.n ?? 0),
    colls,
    baseUrl: translated ? `${rootUrl}/${lang}` : rootUrl,
    rootUrl,
    lang,
    defaultLanguage,
    languages,
    labels: labelsFor(lang),
    locale: languageInfo(lang).locale,
    languageLinks,
    theme: inPreview && design
      ? resolveTheme(design.draftThemeId, design.draftTokens)
      : resolveTheme(site.themeId, design?.publishedTokens),
    customCss: (inPreview ? design?.draftCustomCss : design?.publishedCustomCss) ?? "",
    headHtml: inPreview ? "" : (design?.publishedHeadHtml ?? ""),
    preview: inPreview,
    standing,
    /** A lapsed trial, the last rung of dunning (D10), or a platform suspension (G12) — Markii's hold, not the merchant's. */
    billingHold: storefrontHeld(standing),
  };
});

/**
 * `requiresTierId` (§18.9, migration 0054): a members-only page — only holders
 * of the tier read its tree. Published for the storefront, the draft's in the
 * preview, like every other field here.
 */
export type PublishedPage = { id: number; handle: string; title: string; seo: PageSeo; tree: PageNode; requiresTierId: number | null };

/**
 * A document as **published** — the storefront never reads a draft (D51). Null
 * when the site has none by that handle, which means "render the fixed
 * layout" for the home page, a template, or a region (`docs/BUILDER.md` §14).
 */
export async function publishedDocument(siteId: number, kind: DocumentKind, handle: string): Promise<PublishedPage | null> {
  const [doc] = await db
    .select({
      id: siteDocuments.id,
      handle: siteDocuments.publishedHandle,
      title: siteDocuments.publishedTitle,
      seo: siteDocuments.publishedSeo,
      tree: siteDocuments.publishedTree,
      requiresTierId: siteDocuments.publishedRequiresTierId,
    })
    .from(siteDocuments)
    .where(and(eq(siteDocuments.siteId, siteId), eq(siteDocuments.kind, kind), eq(siteDocuments.publishedHandle, handle)))
    .limit(1);
  if (!doc?.tree || !doc.handle) return null;
  return { id: doc.id, handle: doc.handle, title: doc.title ?? doc.handle, seo: doc.seo ?? {}, tree: doc.tree, requiresTierId: doc.requiresTierId };
}

export function publishedPage(siteId: number, handle: string): Promise<PublishedPage | null> {
  return publishedDocument(siteId, "page", handle);
}

/**
 * Every published page, home first — what the sitemap, `llms.txt` and
 * `llms-full.txt` list (M5). Published only: those documents describe what
 * shoppers can reach, and the draft is not that.
 */
export async function publishedPages(siteId: number): Promise<(PublishedPage & { path: string })[]> {
  const rows = await db
    .select({
      id: siteDocuments.id,
      handle: siteDocuments.publishedHandle,
      title: siteDocuments.publishedTitle,
      seo: siteDocuments.publishedSeo,
      tree: siteDocuments.publishedTree,
      requiresTierId: siteDocuments.publishedRequiresTierId,
    })
    .from(siteDocuments)
    .where(and(eq(siteDocuments.siteId, siteId), eq(siteDocuments.kind, "page"), isNotNull(siteDocuments.publishedTree)))
    .orderBy(asc(siteDocuments.id));
  return rows
    .filter((r): r is typeof r & { handle: string; tree: PageNode } => Boolean(r.handle && r.tree))
    .map((r) => ({
      id: r.id,
      handle: r.handle,
      title: r.title ?? r.handle,
      seo: r.seo ?? {},
      tree: r.tree,
      requiresTierId: r.requiresTierId,
      path: r.handle === "home" ? "/" : `/pages/${r.handle}`,
    }))
    .sort((a, b) => (a.handle === "home" ? -1 : b.handle === "home" ? 1 : 0));
}

/**
 * The document a request should render: the **draft** in the builder's
 * preview, the published one everywhere else. Pages call this rather than
 * `publishedDocument` so preview and storefront cannot drift apart.
 */
export async function documentFor(data: SiteData, kind: DocumentKind, handle: string): Promise<PublishedPage | null> {
  return translateDocument(data, await untranslatedDocumentFor(data, kind, handle));
}

/** A document in the request's language: text from its translation where there is one (migration 0057). */
export async function translateDocument<T extends PublishedPage | null>(data: Pick<SiteData, "site" | "lang" | "defaultLanguage">, doc: T): Promise<T> {
  if (!doc || data.lang === data.defaultLanguage) return doc;
  const t = await translationsFor(data.site.id, data.lang, "document");
  return applyDocument(doc, t.get(doc.id)) as T;
}

async function untranslatedDocumentFor(data: SiteData, kind: DocumentKind, handle: string): Promise<PublishedPage | null> {
  if (!data.preview) return publishedDocument(data.site.id, kind, handle);
  const [doc] = await db
    .select({
      id: siteDocuments.id,
      handle: siteDocuments.handle,
      title: siteDocuments.title,
      seo: siteDocuments.seo,
      tree: siteDocuments.draftTree,
      deleted: siteDocuments.draftDeleted,
      requiresTierId: siteDocuments.requiresTierId,
    })
    .from(siteDocuments)
    .where(and(eq(siteDocuments.siteId, data.site.id), eq(siteDocuments.kind, kind), eq(siteDocuments.handle, handle)))
    .limit(1);
  if (!doc || doc.deleted) return null;
  return { id: doc.id, handle: doc.handle, title: doc.title, seo: doc.seo ?? {}, tree: doc.tree, requiresTierId: doc.requiresTierId };
}

export function pageFor(data: SiteData, handle: string): Promise<PublishedPage | null> {
  return documentFor(data, "page", handle);
}

export type Regions = Partial<Record<RegionHandle, PublishedPage>>;

/**
 * Every global region the request should render, in one query, once per
 * request however many components ask — the announcement bar, header and
 * footer each render from it.
 */
const loadRegions = cache(async (siteId: number, preview: boolean): Promise<Regions> => {
  const rows = await db
    .select({
      id: siteDocuments.id,
      handle: siteDocuments.handle,
      title: siteDocuments.title,
      deleted: siteDocuments.draftDeleted,
      draftTree: siteDocuments.draftTree,
      publishedHandle: siteDocuments.publishedHandle,
      publishedTree: siteDocuments.publishedTree,
    })
    .from(siteDocuments)
    .where(and(eq(siteDocuments.siteId, siteId), eq(siteDocuments.kind, "region")));
  const out: Regions = {};
  for (const r of rows) {
    const handle = preview ? r.handle : r.publishedHandle;
    const tree = preview ? (r.deleted ? null : r.draftTree) : r.publishedTree;
    if (!handle || !tree || !(REGION_HANDLES as readonly string[]).includes(handle)) continue;
    // Regions are on every page and are never gated.
    out[handle as RegionHandle] = { id: r.id, handle, title: r.title, seo: {}, tree, requiresTierId: null };
  }
  return out;
});

export async function regionsFor(data: SiteData): Promise<Regions> {
  const regions = await loadRegions(data.site.id, data.preview);
  if (data.lang === data.defaultLanguage) return regions;
  const out: Regions = {};
  for (const [handle, doc] of Object.entries(regions) as [RegionHandle, PublishedPage][]) out[handle] = await translateDocument(data, doc);
  return out;
}
