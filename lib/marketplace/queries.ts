import "server-only";

import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { ApiError, notFound } from "@/lib/api";
import { db, organizations, sites, themeListings, themeListingVersions, themePurchases, type ThemeListing } from "@/lib/db";
import { storefrontUrl } from "@/lib/queries";
import { visibleToBuyers, type ListingStatus } from "./rules";

/**
 * Marketplace reads (D54). A buyer sees approved themes only; a designer sees
 * every listing of their own org with its review state; an operator sees the
 * queue. Nothing here shows a theme's design itself — that is installed, never
 * served as JSON — and nothing shows who bought what except to the buyer.
 */

export type MarketplaceTheme = {
  /** Needed to buy: `marketplace.buyTheme` takes a listing id, not a slug. */
  listingId: number;
  slug: string;
  name: string;
  summary: string;
  description: string;
  previewImages: string[];
  priceMinor: number;
  currency: string;
  free: boolean;
  designer: { name: string };
  /** The designer's live store wearing it, when that store is live — the closest thing to a demo. */
  demoUrl: string | null;
  version: number;
  themeId: string;
  documents: number;
  /** Your org's: owned (bought, or free), or your own listing. */
  owned: boolean;
  yours: boolean;
};

async function versionsFor(listings: ThemeListing[]) {
  const pairs = listings.filter((l) => l.listedVersion !== null);
  if (!pairs.length) return new Map<number, typeof themeListingVersions.$inferSelect>();
  const rows = await db
    .select()
    .from(themeListingVersions)
    .where(inArray(themeListingVersions.listingId, pairs.map((p) => p.id)));
  const out = new Map<number, typeof themeListingVersions.$inferSelect>();
  for (const l of pairs) {
    const v = rows.find((r) => r.listingId === l.id && r.version === l.listedVersion);
    if (v) out.set(l.id, v);
  }
  return out;
}

async function themesView(listings: ThemeListing[], buyerOrgId: string): Promise<MarketplaceTheme[]> {
  if (!listings.length) return [];
  const [versions, designers, owned, demos] = await Promise.all([
    versionsFor(listings),
    db
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(inArray(organizations.id, [...new Set(listings.map((l) => l.orgId))])),
    db
      .select({ listingId: themePurchases.listingId })
      .from(themePurchases)
      .where(and(eq(themePurchases.buyerOrgId, buyerOrgId), eq(themePurchases.status, "paid"))),
    db
      .select()
      .from(sites)
      .where(and(inArray(sites.id, listings.flatMap((l) => (l.sourceSiteId ? [l.sourceSiteId] : []))), eq(sites.status, "live"))),
  ]);
  const ownedIds = new Set(owned.map((o) => o.listingId));
  return listings.flatMap((l) => {
    const v = versions.get(l.id);
    if (!v) return [];
    const demo = demos.find((s) => s.id === l.sourceSiteId);
    return [
      {
        listingId: l.id,
        slug: l.slug,
        name: l.name,
        summary: l.summary,
        description: l.description,
        previewImages: l.previewImages,
        priceMinor: l.priceMinor,
        currency: l.currency,
        free: l.priceMinor === 0,
        designer: { name: designers.find((d) => d.id === l.orgId)?.name ?? "" },
        demoUrl: demo ? storefrontUrl(demo) : null,
        version: v.version,
        themeId: v.themeId,
        documents: v.documents,
        owned: l.orgId === buyerOrgId || l.priceMinor === 0 || ownedIds.has(l.id),
        yours: l.orgId === buyerOrgId,
      },
    ];
  });
}

/** Every approved theme, newest approval first. */
export async function marketplaceThemes(buyerOrgId: string): Promise<MarketplaceTheme[]> {
  const rows = await db
    .select()
    .from(themeListings)
    .where(and(isNotNull(themeListings.listedVersion), or(eq(themeListings.status, "listed"), eq(themeListings.status, "pending"))))
    .orderBy(desc(themeListings.reviewedAt))
    .limit(500);
  return themesView(rows, buyerOrgId);
}

export async function marketplaceTheme(slug: string, buyerOrgId: string): Promise<MarketplaceTheme> {
  const [row] = await db.select().from(themeListings).where(eq(themeListings.slug, slug)).limit(1);
  if (!row || !visibleToBuyers({ status: row.status as ListingStatus, listedVersion: row.listedVersion })) {
    // An org may still see a theme it bought after the designer withdrew it.
    const owned = row && row.status !== "delisted" ? await paidPurchase(row.id, buyerOrgId) : null;
    if (!row || !owned) throw notFound("Theme");
    const [view] = await themesView([{ ...row, listedVersion: owned.version }], buyerOrgId);
    if (!view) throw notFound("Theme");
    return view;
  }
  const [view] = await themesView([row], buyerOrgId);
  if (!view) throw notFound("Theme");
  return view;
}

async function paidPurchase(listingId: number, orgId: string) {
  const [row] = await db
    .select()
    .from(themePurchases)
    .where(and(eq(themePurchases.listingId, listingId), eq(themePurchases.buyerOrgId, orgId), eq(themePurchases.status, "paid")))
    .limit(1);
  return row ?? null;
}

/**
 * Which version an org may install, and where its file is — or why not.
 *
 * - **A takedown stops every install**, buyers' included: a rights holder's
 *   removal request has to actually remove it (D53).
 * - Your own listing installs whatever version is newest, reviewed or not —
 *   it is your own design.
 * - A free theme installs while it is listed.
 * - A paid theme installs for an org that bought it: the approved version if
 *   there is one, otherwise the version it paid for, so a withdrawal does not
 *   take back what was bought.
 */
export async function installableVersion(slug: string, orgId: string) {
  const [row] = await db.select().from(themeListings).where(eq(themeListings.slug, slug)).limit(1);
  if (!row) throw notFound("Theme");
  if (row.status === "delisted") {
    throw new ApiError("CONFLICT", 409, "This theme was taken down and can no longer be installed.", { reason: "delisted" });
  }
  let version: number | null = null;
  if (row.orgId === orgId) version = row.latestVersion || null;
  else if (row.priceMinor === 0) version = visibleToBuyers({ status: row.status as ListingStatus, listedVersion: row.listedVersion }) ? row.listedVersion : null;
  else {
    const purchase = await paidPurchase(row.id, orgId);
    if (!purchase) {
      if (!visibleToBuyers({ status: row.status as ListingStatus, listedVersion: row.listedVersion })) throw notFound("Theme");
      throw new ApiError("CONFLICT", 409, "Buy this theme before installing it.", { reason: "not_owned" });
    }
    version = row.listedVersion ?? purchase.version;
  }
  if (version === null) throw notFound("Theme");
  const [v] = await db
    .select()
    .from(themeListingVersions)
    .where(and(eq(themeListingVersions.listingId, row.id), eq(themeListingVersions.version, version)))
    .limit(1);
  if (!v) throw notFound("Theme version");
  return { listing: row, version: v };
}

/** A designer's own listings, with every version and how many orgs bought each listing. */
export async function orgListings(orgId: string) {
  const rows = await db.select().from(themeListings).where(eq(themeListings.orgId, orgId)).orderBy(desc(themeListings.updatedAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [versions, sales] = await Promise.all([
    db.select().from(themeListingVersions).where(inArray(themeListingVersions.listingId, ids)).orderBy(desc(themeListingVersions.version)),
    db
      .select({ listingId: themePurchases.listingId, n: sql<number>`count(*)::int` })
      .from(themePurchases)
      .where(and(inArray(themePurchases.listingId, ids), eq(themePurchases.status, "paid")))
      .groupBy(themePurchases.listingId),
  ]);
  return rows.map((r) => ({
    ...listingView(r),
    sales: sales.find((s) => s.listingId === r.id)?.n ?? 0,
    versions: versions.filter((v) => v.listingId === r.id).map(versionView),
  }));
}

export function listingView(r: ThemeListing) {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    summary: r.summary,
    description: r.description,
    previewImages: r.previewImages,
    priceMinor: r.priceMinor,
    currency: r.currency,
    status: r.status,
    reviewNote: r.reviewNote,
    sourceSiteId: r.sourceSiteId,
    latestVersion: r.latestVersion,
    listedVersion: r.listedVersion,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    reviewedAt: r.reviewedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function versionView(v: typeof themeListingVersions.$inferSelect) {
  return { version: v.version, themeId: v.themeId, documents: v.documents, images: v.images, bytes: v.bytes, createdAt: v.createdAt.toISOString() };
}

/** The operator's view: pending first, then everything else, with the designer named. */
export async function reviewQueue(status?: ListingStatus) {
  const rows = await db
    .select({ listing: themeListings, orgName: organizations.name, orgSlug: organizations.slug })
    .from(themeListings)
    .innerJoin(organizations, eq(organizations.id, themeListings.orgId))
    .where(status ? eq(themeListings.status, status) : undefined)
    .orderBy(sql`${themeListings.status} = 'pending' desc`, desc(themeListings.submittedAt))
    .limit(200);
  return rows.map((r) => ({ ...listingView(r.listing), designer: { orgId: r.listing.orgId, name: r.orgName, slug: r.orgSlug } }));
}

/** One listing for review: its latest version's file, which the operator downloads to inspect. */
export async function reviewTarget(listingId: number) {
  if (!Number.isInteger(listingId) || listingId <= 0) throw notFound("Listing");
  const [row] = await db.select().from(themeListings).where(eq(themeListings.id, listingId)).limit(1);
  if (!row) throw notFound("Listing");
  const [latest] = await db
    .select()
    .from(themeListingVersions)
    .where(and(eq(themeListingVersions.listingId, row.id), eq(themeListingVersions.version, row.latestVersion)))
    .limit(1);
  const [source] = row.sourceSiteId ? await db.select().from(sites).where(eq(sites.id, row.sourceSiteId)).limit(1) : [];
  return { listing: row, latest: latest ?? null, demoUrl: source ? storefrontUrl(source) : null };
}
