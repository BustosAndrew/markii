import { and, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { ApiError, appUrl, conflict, notFound } from "../../api";
import { assertChargeable } from "../../commerce/chargeable";
import { ownedSite } from "../../builder/store";
import { ownImagePath } from "../../builder/theme-assets";
import { organizations, themeLicenceSites, themeListings, themeListingVersions, themePurchases } from "../../db";
import {
  canSubmit,
  canWithdraw,
  FREE_LICENCE,
  isFree,
  licenceOptionsSchema,
  lowestPrice,
  type LicenceOption,
  LISTING_DESCRIPTION_MAX,
  LISTING_NAME_MAX,
  LISTING_SUMMARY_MAX,
  LISTINGS_PER_ORG,
  listingSlugSchema,
  previewImagesSchema,
  slugFromName,
  type ListingStatus,
} from "../../marketplace/rules";
import { createThemeCheckout, freezeDesign, retrieveThemeCheckout, sellerAccount } from "../../marketplace/store";
import { markPurchasePaid } from "../../marketplace/purchases";
import { installableVersion, onSale } from "../../marketplace/queries";
import { THEME_TERMS_VERSION } from "../../marketplace/terms";
import { unbundleImages } from "../../builder/theme-assets";
import { readThemeFile } from "../../builder/theme-import";
import { applyPackage } from "./builder-package";
import { patchInverse } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * The theme marketplace (D53, D54). Org-wide: a listing sells as the org, and
 * a purchase is the org's licence (`orgWide`, so a store-scoped member can do
 * neither, D52). Owner decisions 2026-11-30: any org may list, **an operator
 * approves before buyers see it** (`platform.reviewListing`), and a theme may
 * be paid — **to the designer's own Stripe account**, never Markii's (D4).
 *
 * The design a listing sells is frozen at submission from the source store's
 * **published** design, images inside; head code never travels. Installing is
 * `builder.importTheme` into a draft, behind
 * `POST /api/marketplace/themes/{slug}/install`.
 */

const listingId = z.number().int().positive();
/**
 * The terms the caller agreed to, by version (`lib/marketplace/terms.ts`).
 * Recorded in the audit row's input, which is the record of who accepted what;
 * a stale version is refused so nobody agrees to text they were not shown.
 */
const acceptTerms = z.literal(THEME_TERMS_VERSION, {
  error: `Accept the current theme marketplace terms (version ${THEME_TERMS_VERSION}).`,
});
const fields = {
  name: z.string().trim().min(1).max(LISTING_NAME_MAX),
  summary: z.string().trim().max(LISTING_SUMMARY_MAX),
  description: z.string().trim().max(LISTING_DESCRIPTION_MAX),
  previewImages: previewImagesSchema,
  /**
   * The designer's licence tiers (owner, 2026-11-30): `[{ stores, priceMinor }]`,
   * `stores` a number of the buyer's stores or null for all of them.
   */
  licenceOptions: licenceOptionsSchema,
};

async function ownListing(ctx: ActionContext, id: number) {
  const [row] = await ctx.db
    .select()
    .from(themeListings)
    .where(and(eq(themeListings.id, id), eq(themeListings.orgId, ctx.actor.orgId!)))
    .limit(1);
  if (!row) throw notFound("Listing");
  return row;
}

/** Preview images are the designer's own uploads, for the reason theme images are (D53). */
function assertOwnImages(urls: string[], orgId: string) {
  const foreign = urls.filter((u) => !ownImagePath(u, orgId));
  if (foreign.length) {
    throw new ApiError("VALIDATION_ERROR", 400, "Preview images must be your own uploads.", { reason: "external_images", urls: foreign });
  }
}

async function assertCanSell(orgId: string, options: LicenceOption[]) {
  if (isFree(options)) return;
  if (!(await sellerAccount(orgId))) {
    throw new ApiError("CONFLICT", 409, "Set up card payments before setting a price — buyers pay your Stripe account directly.", {
      reason: "seller_not_connected",
      resolution: "Connect your Stripe account or set up Markii Payments in Settings → Payments, or list the theme free.",
    });
  }
}

function view(row: typeof themeListings.$inferSelect) {
  return {
    listingId: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    licenceOptions: row.licenceOptions,
    priceMinor: row.priceMinor,
    currency: row.currency,
    latestVersion: row.latestVersion,
    listedVersion: row.listedVersion,
  };
}

/** How a licence tier reads to a buyer and on their card statement's line item. */
function tierLabel(stores: number | null): string {
  return stores === null ? "all your stores" : stores === 1 ? "1 store" : `${stores} stores`;
}

export const createListing = defineAction({
  id: "marketplace.createListing",
  description:
    "Start a theme marketplace listing from one of this org's stores. It sells that store's published " +
    "design, frozen when you submit it for review (marketplace.submitListing). licenceOptions are the " +
    "designer's tiers: [{ stores: 1 | 5 | … | null (all the buyer's stores), priceMinor }], up to four, " +
    "priced in the org's currency and paid straight to the org's own Stripe account. Free is " +
    "[{ stores: null, priceMinor: 0 }], the default.",
  input: z
    .object({
      siteId: z.number().int().positive(),
      name: fields.name,
      slug: listingSlugSchema.optional(),
      summary: fields.summary.default(""),
      description: fields.description.default(""),
      previewImages: fields.previewImages.default([]),
      licenceOptions: fields.licenceOptions.default(FREE_LICENCE),
    })
    .strict(),
  permission: "cms.write",
  riskTier: "low",
  orgWide: true,
  async run(input, ctx) {
    const orgId = ctx.actor.orgId!;
    await ownedSite(ctx.db, orgId, input.siteId);
    assertOwnImages(input.previewImages, orgId);
    await assertCanSell(orgId, input.licenceOptions);
    const [{ n }] = await ctx.db.select({ n: count() }).from(themeListings).where(eq(themeListings.orgId, orgId));
    if (Number(n) >= LISTINGS_PER_ORG) throw new ApiError("CONFLICT", 409, `An org can hold ${LISTINGS_PER_ORG} listings.`, { reason: "limit" });
    const slug = input.slug ?? slugFromName(input.name);
    const [taken] = await ctx.db.select({ id: themeListings.id }).from(themeListings).where(eq(themeListings.slug, slug)).limit(1);
    if (taken) throw new ApiError("CONFLICT", 409, `Another theme already uses the address ${slug}.`, { reason: "slug_taken" });
    const [org] = await ctx.db.select({ currency: organizations.currency }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const currency = org?.currency ?? "USD";
    assertChargeable(currency, ...input.licenceOptions.map((o) => o.priceMinor));

    const [row] = await ctx.db
      .insert(themeListings)
      .values({
        orgId,
        sourceSiteId: input.siteId,
        slug,
        name: input.name,
        summary: input.summary,
        description: input.description,
        previewImages: input.previewImages,
        licenceOptions: input.licenceOptions,
        priceMinor: lowestPrice(input.licenceOptions),
        currency,
        createdBy: `${ctx.actor.type}:${ctx.actor.id}`,
      })
      .returning();
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "listing", before: null, after: { slug: row.slug, name: row.name } });
    return view(row);
  },
});

const editable = ["name", "summary", "description", "previewImages", "licenceOptions", "sourceSiteId"] as const;

export const updateListing = defineAction({
  id: "marketplace.updateListing",
  description:
    "Change a listing's name, summary, description, preview images, licence options (tiers and prices) " +
    "or source store. Text and prices take effect at once — existing licences keep the tier they bought; " +
    "a change to the design itself reaches buyers only through a new submission and review.",
  input: z
    .object({
      listingId,
      name: fields.name.optional(),
      summary: fields.summary.optional(),
      description: fields.description.optional(),
      previewImages: fields.previewImages.optional(),
      licenceOptions: fields.licenceOptions.optional(),
      sourceSiteId: z.number().int().positive().optional(),
    })
    .strict(),
  permission: "cms.write",
  riskTier: "low",
  orgWide: true,
  undoable: true,
  inverse: patchInverse({ actionId: "marketplace.updateListing", idField: "listingId" }),
  async run(input, ctx) {
    const orgId = ctx.actor.orgId!;
    const row = await ownListing(ctx, input.listingId);
    if (row.status === "delisted") throw conflict("This theme was taken down by Markii. Submit a new version for review to bring it back.");
    if (input.sourceSiteId !== undefined) await ownedSite(ctx.db, orgId, input.sourceSiteId);
    if (input.previewImages) assertOwnImages(input.previewImages, orgId);
    if (input.licenceOptions !== undefined) {
      await assertCanSell(orgId, input.licenceOptions);
      assertChargeable(row.currency, ...input.licenceOptions.map((o) => o.priceMinor));
    }
    const current = row as Record<string, unknown>;
    const changed: Record<string, unknown> = {};
    for (const key of editable) {
      const next = input[key];
      if (next === undefined || JSON.stringify(current[key] ?? null) === JSON.stringify(next)) continue;
      changed[key] = next;
      ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: key, before: current[key] ?? null, after: next });
    }
    if (!Object.keys(changed).length) return view(row);
    if (changed.licenceOptions) changed.priceMinor = lowestPrice(changed.licenceOptions as LicenceOption[]);
    const [next] = await ctx.db.update(themeListings).set({ ...changed, updatedAt: new Date() }).where(eq(themeListings.id, row.id)).returning();
    return view(next);
  },
});

export const submitListing = defineAction({
  id: "marketplace.submitListing",
  description:
    "Freeze the source store's published design as a new version of the listing and send it to Markii " +
    "for review. Every image must be one of the org's own uploads. A listed theme keeps selling its " +
    "approved version until the new one is approved. Custom scripts are never included. acceptTerms is " +
    "the version of the seller terms (GET /api/marketplace/terms) the person submitting agreed to.",
  input: z.object({ listingId, acceptTerms }).strict(),
  permission: "cms.write",
  riskTier: "medium",
  orgWide: true,
  async run(input, ctx) {
    const orgId = ctx.actor.orgId!;
    const row = await ownListing(ctx, input.listingId);
    if (!canSubmit(row.status as ListingStatus)) throw conflict("This listing is already waiting for review.");
    if (!row.sourceSiteId) throw new ApiError("CONFLICT", 409, "Choose the store whose design this listing sells.", { reason: "no_source" });
    const site = await ownedSite(ctx.db, orgId, row.sourceSiteId);
    await assertCanSell(orgId, row.licenceOptions);

    const version = row.latestVersion + 1;
    // A dry run reports what would be submitted without writing the file.
    const frozen = ctx.dryRun
      ? null
      : await freezeDesign({ orgId, siteId: site.id, siteThemeId: site.themeId, listingId: row.id, version, name: row.name });
    if (frozen) {
      await ctx.db.insert(themeListingVersions).values({
        listingId: row.id,
        version,
        packagePath: frozen.path,
        themeId: frozen.themeId,
        documents: frozen.documents,
        images: frozen.images,
        bytes: frozen.bytes,
        createdBy: `${ctx.actor.type}:${ctx.actor.id}`,
      });
    }
    const now = new Date();
    await ctx.db
      .update(themeListings)
      .set({ latestVersion: version, status: "pending", submittedAt: now, reviewNote: null, updatedAt: now })
      .where(eq(themeListings.id, row.id));
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "latestVersion", before: row.latestVersion, after: version });
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "status", before: row.status, after: "pending" });
    return { ...view({ ...row, latestVersion: version, status: "pending" }), version, documents: frozen?.documents ?? null, images: frozen?.images ?? null };
  },
});

export const withdrawListing = defineAction({
  id: "marketplace.withdrawListing",
  description:
    "Take a listing out of the marketplace, or out of the review queue. Orgs that bought it can still " +
    "reinstall the version they paid for. Coming back means a new submission and review.",
  input: z.object({ listingId }).strict(),
  permission: "cms.write",
  riskTier: "medium",
  orgWide: true,
  async run(input, ctx) {
    const row = await ownListing(ctx, input.listingId);
    if (!canWithdraw(row.status as ListingStatus)) throw conflict("Only a listed theme, or one waiting for review, can be withdrawn.");
    await ctx.db.update(themeListings).set({ status: "draft", listedVersion: null, updatedAt: new Date() }).where(eq(themeListings.id, row.id));
    ctx.recordDiff({ entity: "themeListing", entityId: String(row.id), path: "status", before: row.status, after: "draft" });
    return view({ ...row, status: "draft", listedVersion: null });
  },
});

/**
 * Buy a paid theme. Opens a Stripe Checkout Session **on the designer's
 * account** and returns its URL; nothing is granted here. The licence is
 * granted by `marketplace.confirmPurchase` once Stripe says the session is
 * paid — never on the strength of the buyer landing on the success page.
 */
export const buyTheme = defineAction({
  id: "marketplace.buyTheme",
  description:
    "Start buying a paid marketplace theme: choose one of the designer's licence tiers by its store " +
    "count (stores: a number, or null for all this org's stores). Returns a Stripe Checkout link; the " +
    "payment goes to the theme's designer, not to Markii. Stores join the licence as the theme is " +
    "installed on them. Free themes need no purchase. acceptTerms is the buyer licence version " +
    "(GET /api/marketplace/terms) agreed to.",
  input: z.object({ listingId, stores: z.number().int().positive().nullable(), acceptTerms }).strict(),
  permission: "billing.write",
  riskTier: "medium",
  orgWide: true,
  async run(input, ctx) {
    const orgId = ctx.actor.orgId!;
    const [row] = await ctx.db.select().from(themeListings).where(eq(themeListings.id, input.listingId)).limit(1);
    if (!row || !(await onSale(row, ctx.db))) throw notFound("Theme");
    if (row.orgId === orgId) throw new ApiError("CONFLICT", 409, "This is your own theme — install it without buying it.", { reason: "own_theme" });
    if (isFree(row.licenceOptions)) throw new ApiError("CONFLICT", 409, "This theme is free. Install it directly.", { reason: "free_theme" });
    const tier = row.licenceOptions.find((o) => o.stores === input.stores);
    if (!tier) {
      throw new ApiError("VALIDATION_ERROR", 400, "Choose one of this theme's licence options.", {
        reason: "no_such_option",
        options: row.licenceOptions,
      });
    }
    // An all-stores licence already covers anything more this org could buy.
    const [unlimited] = await ctx.db
      .select({ id: themePurchases.id })
      .from(themePurchases)
      .where(and(eq(themePurchases.listingId, row.id), eq(themePurchases.buyerOrgId, orgId), eq(themePurchases.status, "paid"), isNull(themePurchases.storeLimit)))
      .limit(1);
    if (unlimited) throw new ApiError("CONFLICT", 409, "Your org already has a licence for all its stores.", { reason: "already_owned" });
    const account = await sellerAccount(row.orgId);
    if (!account) {
      throw new ApiError("CONFLICT", 409, "This theme cannot be bought right now: its designer's payment account is not connected.", {
        reason: "seller_unavailable",
      });
    }

    const [purchase] = await ctx.db
      .insert(themePurchases)
      .values({
        listingId: row.id,
        buyerOrgId: orgId,
        storeLimit: tier.stores,
        version: row.listedVersion!,
        priceMinor: tier.priceMinor,
        currency: row.currency,
        sellerAccountId: account,
        createdBy: `${ctx.actor.type}:${ctx.actor.id}`,
      })
      .returning();
    ctx.recordDiff({ entity: "themePurchase", entityId: String(purchase.id), path: "purchase", before: null, after: { listingId: row.id, stores: tier.stores, priceMinor: tier.priceMinor, currency: row.currency } });
    if (ctx.dryRun) return { purchaseId: purchase.id, checkoutUrl: null, stores: tier.stores, priceMinor: tier.priceMinor, currency: row.currency };

    const back = `${appUrl()}/dashboard/marketplace/${row.slug}`;
    const session = await createThemeCheckout(account, {
      purchaseId: purchase.id,
      listingId: row.id,
      buyerOrgId: orgId,
      name: `${row.name} — licence for ${tierLabel(tier.stores)}`,
      priceMinor: tier.priceMinor,
      currency: row.currency,
      successUrl: `${back}?purchase=${purchase.id}`,
      cancelUrl: back,
    });
    if (!session.ok || !session.data.url) {
      throw new ApiError("UPSTREAM_ERROR", 502, session.ok ? "Stripe did not return a checkout link." : session.message, { reason: "checkout_failed" });
    }
    await ctx.db.update(themePurchases).set({ checkoutSessionId: session.data.id }).where(eq(themePurchases.id, purchase.id));
    return { purchaseId: purchase.id, checkoutUrl: session.data.url, stores: tier.stores, priceMinor: tier.priceMinor, currency: row.currency };
  },
});

export const confirmPurchase = defineAction({
  id: "marketplace.confirmPurchase",
  description:
    "Check a theme purchase with Stripe and, once its checkout is paid, grant the org's licence to " +
    "install the theme. Safe to repeat. Call it when the buyer returns from checkout.",
  input: z.object({ purchaseId: z.number().int().positive() }).strict(),
  permission: "billing.write",
  riskTier: "low",
  orgWide: true,
  async run(input, ctx) {
    const [purchase] = await ctx.db
      .select()
      .from(themePurchases)
      .where(and(eq(themePurchases.id, input.purchaseId), eq(themePurchases.buyerOrgId, ctx.actor.orgId!)))
      .limit(1);
    if (!purchase) throw notFound("Purchase");
    if (purchase.status !== "pending") return { purchaseId: purchase.id, status: purchase.status };
    if (!purchase.checkoutSessionId) return { purchaseId: purchase.id, status: "pending" as const };

    // Stripe's word, on the designer's account — the success redirect proves nothing.
    const session = await retrieveThemeCheckout(purchase.sellerAccountId, purchase.checkoutSessionId);
    if (!session.ok) throw new ApiError("UPSTREAM_ERROR", 502, session.message, { reason: "stripe_unavailable" });
    if (session.data.payment_status !== "paid") return { purchaseId: purchase.id, status: "pending" as const, stripeStatus: session.data.status };

    // The same path Stripe's checkout.session.completed takes, so the two cannot disagree.
    const outcome = await markPurchasePaid(ctx.db, purchase, session.data.payment_intent);
    if (outcome.changed) ctx.recordDiff({ entity: "themePurchase", entityId: String(purchase.id), path: "status", before: "pending", after: "paid" });
    return { purchaseId: purchase.id, status: "paid" as const };
  },
});

/**
 * Install a marketplace theme into one of the org's stores' **draft** —
 * `builder.importTheme`'s own rules (`applyPackage`), behind the marketplace's
 * licence. `high`, like an import: a person does it, never an agent or token.
 *
 * Who may install which version is `installableVersion`, read again here
 * rather than trusted from the route, so the licence is the registry's rule.
 * The package is the listing's own frozen file, re-read here — a caller cannot
 * pass a different design under a theme's name. Its images were stored by
 * `POST /api/marketplace/themes/{slug}/install` before this runs (storage is
 * not part of the transaction); their URLs are fixed by content, so resolving
 * them again here finds the same ones.
 *
 * Installing a paid theme on a store not yet in a licence takes one of the
 * licence's places (`theme_licence_sites`), recorded; a full licence refuses.
 */
export const installTheme = defineAction({
  id: "marketplace.installTheme",
  description:
    "Install a marketplace theme into one of this org's stores' draft, replacing the draft. A paid " +
    "theme installs on stores its licences cover, each install of a new store taking one place in a " +
    "licence; a full licence refuses. Nothing goes live until the store is " +
    "published. Refuses to replace unpublished changes unless discardUnpublished is true. Use POST " +
    "/api/marketplace/themes/{slug}/install, which stores the theme's images first. acceptTerms is " +
    "the buyer licence version agreed to. A person must do this.",
  input: z
    .object({
      slug: z.string().max(80),
      siteId: z.number().int().positive(),
      discardUnpublished: z.boolean().default(false),
      acceptTerms,
    })
    .strict(),
  permission: "cms.write",
  riskTier: "high",
  orgWide: true,
  async run(input, ctx) {
    const orgId = ctx.actor.orgId!;
    const site = await ownedSite(ctx.db, orgId, input.siteId);
    const { listing, version, purchase, bind } = await installableVersion(input.slug, orgId, site.id);
    const file = await readThemeFile(version.packagePath);
    const { pkg } = await unbundleImages(file, orgId, { store: false });
    const name = `${listing.name} (marketplace, v${version.version})`;
    const result = await applyPackage(ctx, site.id, { ...pkg, name }, {
      discardUnpublished: input.discardUnpublished,
      origin: { marketplace: listing.slug, version: version.version, termsVersion: input.acceptTerms },
    });
    if (purchase && bind) {
      // The store takes a place in the licence. Unique per theme and store, so two racing installs cannot both bind it.
      await ctx.db.insert(themeLicenceSites).values({ purchaseId: purchase.id, listingId: listing.id, siteId: site.id }).onConflictDoNothing();
      ctx.recordDiff({ entity: "themePurchase", entityId: String(purchase.id), path: `sites.${site.id}`, before: null, after: "bound" });
    }
    return {
      ...result,
      theme: { slug: listing.slug, name: listing.name, version: version.version },
      licence: purchase ? { purchaseId: purchase.id, stores: purchase.storeLimit, siteId: site.id, added: bind } : null,
    };
  },
});
