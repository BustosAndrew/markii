import "server-only";

import { and, desc, eq, inArray, isNotNull, notExists, or, sql } from "drizzle-orm";
import { ApiError, notFound } from "@/lib/api";
import { db, organizations, sites, themeLicenceSites, themeListings, themeListingVersions, themePurchases, type DbHandle, type ThemeListing } from "@/lib/db";
import { storefrontUrl } from "@/lib/queries";
import { isFree, placesLeft, visibleToBuyers, type LicenceOption, type ListingStatus } from "./rules";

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
  /** The designer's tiers: `stores` (null = all the buyer's stores) and its price, smallest first. */
  licenceOptions: LicenceOption[];
  /** The lowest tier's price — "from". */
  priceMinor: number;
  currency: string;
  free: boolean;
  designer: { name: string };
  /** The designer's live store wearing it, when that store is live — the closest thing to a demo. */
  demoUrl: string | null;
  version: number;
  themeId: string;
  documents: number;
  /** Installable by your org on at least one store: free, your own, or bought for a store. */
  owned: boolean;
  yours: boolean;
  /**
   * Your org's paid licences: the tier bought, the stores already in it, and
   * places left (`null`: unlimited). Empty for a free theme or your own.
   */
  licences: { purchaseId: number; stores: number | null; siteIds: number[]; placesLeft: number | null }[];
  /** Every store a licence already covers. */
  licensedSiteIds: number[];
};

/** Paid licences an org holds for some listings, with the stores bound to each. */
async function licencesFor(listingIds: number[], orgId: string) {
  if (!listingIds.length) return [];
  const purchases = await db
    .select()
    .from(themePurchases)
    .where(and(inArray(themePurchases.listingId, listingIds), eq(themePurchases.buyerOrgId, orgId), eq(themePurchases.status, "paid")))
    .orderBy(themePurchases.id);
  if (!purchases.length) return [];
  const bound = await db
    .select()
    .from(themeLicenceSites)
    .where(inArray(themeLicenceSites.purchaseId, purchases.map((p) => p.id)));
  return purchases.map((p) => {
    const siteIds = bound.filter((b) => b.purchaseId === p.id).map((b) => b.siteId);
    const left = placesLeft(p.storeLimit, siteIds.length);
    return { purchase: p, siteIds, placesLeft: Number.isFinite(left) ? left : null };
  });
}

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
    licencesFor(listings.map((l) => l.id), buyerOrgId),
    db
      .select()
      .from(sites)
      .where(and(inArray(sites.id, listings.flatMap((l) => (l.sourceSiteId ? [l.sourceSiteId] : []))), eq(sites.status, "live"))),
  ]);
  const ownedIds = new Set(owned.map((o) => o.purchase.listingId));
  return listings.flatMap((l) => {
    const v = versions.get(l.id);
    if (!v) return [];
    const demo = demos.find((s) => s.id === l.sourceSiteId);
    const licences = owned.filter((o) => o.purchase.listingId === l.id);
    return [
      {
        listingId: l.id,
        slug: l.slug,
        name: l.name,
        summary: l.summary,
        description: l.description,
        previewImages: l.previewImages,
        licenceOptions: l.licenceOptions,
        priceMinor: l.priceMinor,
        currency: l.currency,
        free: isFree(l.licenceOptions),
        designer: { name: designers.find((d) => d.id === l.orgId)?.name ?? "" },
        demoUrl: demo ? storefrontUrl(demo) : null,
        version: v.version,
        themeId: v.themeId,
        documents: v.documents,
        owned: l.orgId === buyerOrgId || isFree(l.licenceOptions) || ownedIds.has(l.id),
        yours: l.orgId === buyerOrgId,
        licences: licences.map((o) => ({ purchaseId: o.purchase.id, stores: o.purchase.storeLimit, siteIds: o.siteIds, placesLeft: o.placesLeft })),
        licensedSiteIds: licences.flatMap((o) => o.siteIds),
      },
    ];
  });
}

/**
 * The designer's account is not closed (D70). Read rather than written to the
 * listing, so reopening the account puts its themes back on sale as they were.
 * Closing stops new sales only: a licence already bought still installs.
 */
const sellerOpen = notExists(
  db
    .select({ id: organizations.id })
    .from(organizations)
    .where(and(eq(organizations.id, themeListings.orgId), isNotNull(organizations.closedAt))),
);

/** Whether buyers may see or buy this listing: approved, not withdrawn, and its designer still here. */
export async function onSale(row: Pick<typeof themeListings.$inferSelect, "orgId" | "status" | "listedVersion">, handle: DbHandle = db): Promise<boolean> {
  if (!visibleToBuyers({ status: row.status as ListingStatus, listedVersion: row.listedVersion })) return false;
  const [seller] = await handle.select({ closedAt: organizations.closedAt }).from(organizations).where(eq(organizations.id, row.orgId)).limit(1);
  return !seller?.closedAt;
}

/** Every approved theme, newest approval first. */
export async function marketplaceThemes(buyerOrgId: string): Promise<MarketplaceTheme[]> {
  const rows = await db
    .select()
    .from(themeListings)
    .where(and(sellerOpen, isNotNull(themeListings.listedVersion), or(eq(themeListings.status, "listed"), eq(themeListings.status, "pending"))))
    .orderBy(desc(themeListings.reviewedAt))
    .limit(500);
  return themesView(rows, buyerOrgId);
}

export async function marketplaceTheme(slug: string, buyerOrgId: string): Promise<MarketplaceTheme> {
  const [row] = await db.select().from(themeListings).where(eq(themeListings.slug, slug)).limit(1);
  if (!row || !(await onSale(row))) {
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
 * Which version an org may install on one of its stores, and under which
 * licence — or why not.
 *
 * - **A takedown stops every install**, buyers' included: a rights holder's
 *   removal request has to actually remove it (D53).
 * - Your own listing installs its newest version anywhere — it is your design.
 * - A free theme installs on any store while it is listed.
 * - A paid theme installs on a store one of the org's licences covers, or
 *   takes a free place in one (`bind`) — licences with a store limit first, so
 *   an all-stores licence is not spent on a store a smaller one could hold. The
 *   approved version, or the version bought if the designer has since withdrawn
 *   it. A full licence refuses (`licence_full`), naming what the org holds.
 */
export async function installableVersion(slug: string, orgId: string, siteId: number) {
  const [row] = await db.select().from(themeListings).where(eq(themeListings.slug, slug)).limit(1);
  if (!row) throw notFound("Theme");
  if (row.status === "delisted") {
    throw new ApiError("CONFLICT", 409, "This theme was taken down and can no longer be installed.", { reason: "delisted" });
  }
  const listed = await onSale(row);
  let version: number | null = null;
  let purchase: typeof themePurchases.$inferSelect | null = null;
  let bind = false;
  if (row.orgId === orgId) version = row.latestVersion || null;
  else if (isFree(row.licenceOptions)) version = listed ? row.listedVersion : null;
  else {
    const licences = await licencesFor([row.id], orgId);
    const covering = licences.find((l) => l.siteIds.includes(siteId));
    const withRoom = licences
      .filter((l) => l.placesLeft === null || l.placesLeft > 0)
      .sort((a, b) => (a.placesLeft ?? Infinity) - (b.placesLeft ?? Infinity))[0];
    const chosen = covering ?? withRoom;
    if (!chosen) {
      if (licences.length > 0) {
        throw new ApiError("CONFLICT", 409, "Your licences for this theme cover as many stores as they allow. Buy another licence to add this store.", {
          reason: "licence_full",
          licences: licences.map((l) => ({ purchaseId: l.purchase.id, stores: l.purchase.storeLimit, siteIds: l.siteIds })),
        });
      }
      if (!listed) throw notFound("Theme");
      throw new ApiError("CONFLICT", 409, "Buy a licence for this theme before installing it.", { reason: "not_owned" });
    }
    purchase = chosen.purchase;
    bind = !covering;
    version = row.listedVersion ?? purchase.version;
  }
  if (version === null) throw notFound("Theme");
  const [v] = await db
    .select()
    .from(themeListingVersions)
    .where(and(eq(themeListingVersions.listingId, row.id), eq(themeListingVersions.version, version)))
    .limit(1);
  if (!v) throw notFound("Theme version");
  return { listing: row, version: v, purchase, bind };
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
    licenceOptions: r.licenceOptions,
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
