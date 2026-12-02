import type { ActionOutcome } from "./actions";
import { invokeAction } from "./actions";
import { apiGet, apiPost } from "./client";
import { callWhenLive } from "./planned";

const SECTION = "API §29 (theme marketplace)";

/**
 * ✅ LIVE — the theme marketplace (D53, D54, 2026-11-30). **Needs migration 0055.**
 *
 * Owner decisions: **any org may list a theme, and a Markii operator approves
 * it before buyers see it**; a theme may be **paid, straight to the designer's
 * own Stripe account** — Markii takes nothing and never holds the money (D4).
 *
 * **Terms (2026-11-30):** `getMarketplaceTerms()` returns the buyer licence and
 * the seller terms as Markdown with their `version`. Show the relevant one and
 * send that `version` as `acceptTerms` on `submitThemeListing`, `buyTheme` and
 * `installTheme` — a stale version is refused (`400`). Designers keep
 * ownership; Markii does not own themes or train AI on them — say so where the
 * terms are shown.
 *
 * **Licence options are the designer's** (owner, 2026-11-30): up to four tiers,
 * each `{ stores, priceMinor }` — `stores` a number of the buyer's stores, or
 * `null` for all of them — priced however the designer likes. A free theme is
 * `[{ stores: null, priceMinor: 0 }]`. The buyer picks a tier (`buyTheme`), and
 * **stores join a licence as the theme is installed on them**; a full licence
 * refuses with `409 licence_full`, and buying another tier adds places.
 *
 * The flow, as screens should present it:
 * - **Designer:** `createListing` from one of the org's stores → `submitListing`
 *   freezes that store's **published** design (images inside; every image must
 *   be the org's own upload, or `409 external_images` names them) and sends it
 *   to review → an operator approves or rejects (`reviewNote` says why) → it is
 *   listed. A new submission goes back to review while the approved version
 *   keeps selling. A price needs Stripe connected (`409 seller_not_connected`).
 * - **Buyer:** browse `listMarketplaceThemes` → free or owned: `installTheme`
 *   into a store's **draft** (nothing goes live until they publish) → paid:
 *   `buyTheme` returns a Stripe Checkout URL on the designer's account; send the
 *   browser there. Stripe returns them to
 *   `/dashboard/marketplace/{slug}?purchase={id}` — call `confirmThemePurchase`
 *   there, and show "Payment pending" until it answers `paid`. **Never treat
 *   the return itself as paid.**
 * - **Operator** (`lib/api/admin.ts` pattern, `/admin`): the queue, a listing
 *   with a five-minute package link and the designer's demo store, approve /
 *   reject, and take down (`high`, step-up; stops every install, buyers' too).
 */
const MARKETPLACE_API_LIVE = true;

export type ListingStatus = "draft" | "pending" | "listed" | "rejected" | "delisted";

export type MarketplaceTheme = {
  /** `marketplace.buyTheme` takes this, not the slug. */
  listingId: number;
  slug: string;
  name: string;
  summary: string;
  description: string;
  /** https; the first is the card image. */
  previewImages: string[];
  /** The designer's tiers, smallest first, all-stores (`stores: null`) last. */
  licenceOptions: LicenceOption[];
  /** The lowest tier's price — show as "from". Minor units of `currency` (D31); format with its own exponent. */
  priceMinor: number;
  currency: string;
  free: boolean;
  designer: { name: string };
  /** The designer's live store wearing the theme, or null when it is not live. */
  demoUrl: string | null;
  version: number;
  themeId: string;
  documents: number;
  /** Installable by your org on at least one store: free, your own, or bought for a store. */
  owned: boolean;
  yours: boolean;
  /** Your org's paid licences: the tier, the stores in it, places left (`null`: unlimited). */
  licences: { purchaseId: number; stores: number | null; siteIds: number[]; placesLeft: number | null }[];
  /** Every store a licence covers. */
  licensedSiteIds: number[];
};

/** One licence tier: a number of the buyer's stores (`null`: all of them) at a price. */
export type LicenceOption = { stores: number | null; priceMinor: number };

export type MarketplaceTerms = { version: string; buyerLicense: string; sellerTerms: string };

/** The current terms, as Markdown, and the version to accept. Public. */
export const getMarketplaceTerms = (init?: RequestInit) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiGet<MarketplaceTerms>("/api/marketplace/terms", undefined, init));

export type ThemeListingVersion = { version: number; themeId: string; documents: number; images: number; bytes: number; createdAt: string };

export type ThemeListing = {
  id: number;
  slug: string;
  name: string;
  summary: string;
  description: string;
  previewImages: string[];
  licenceOptions: LicenceOption[];
  /** The lowest tier's price. */
  priceMinor: number;
  currency: string;
  status: ListingStatus;
  /** The reviewer's note — why it was rejected or taken down. */
  reviewNote: string | null;
  sourceSiteId: number | null;
  latestVersion: number;
  /** The version buyers get; null until one is approved. */
  listedVersion: number | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Licences sold. */
  sales: number;
  versions: ThemeListingVersion[];
};

export const listMarketplaceThemes = (init?: RequestInit) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiGet<{ items: MarketplaceTheme[] }>("/api/marketplace/themes", undefined, init));

/** `404` once a theme is neither listed nor bought by your org. */
export const getMarketplaceTheme = (slug: string, init?: RequestInit) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiGet<MarketplaceTheme>(`/api/marketplace/themes/${encodeURIComponent(slug)}`, undefined, init));

/** Your org's own listings, with review state, versions and sales. */
export const listMyThemeListings = (init?: RequestInit) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiGet<{ items: ThemeListing[] }>("/api/marketplace/listings", undefined, init));

type ListingResult = { listingId: number; slug: string; name: string; status: ListingStatus; licenceOptions: LicenceOption[]; priceMinor: number; currency: string; latestVersion: number; listedVersion: number | null };

export type ListingFields = {
  name: string;
  summary?: string;
  description?: string;
  /** Your own uploads only (`409`/`400 external_images` otherwise); up to six. */
  previewImages?: string[];
  /**
   * Up to four tiers, each priced 0 (free — then the only tier, all stores) or
   * at least 100 minor units, at most 1,000,000; two tiers may not cover the
   * same number of stores. Any price needs Stripe connected. Default: free.
   */
  licenceOptions?: LicenceOption[];
};

export const createThemeListing = (input: { siteId: number; slug?: string } & ListingFields) =>
  invokeAction<ListingResult>("marketplace.createListing", input);

/** Text and prices apply at once (to new purchases; licences sold keep their tier); the design changes only through `submitThemeListing`. Undoable. */
export const updateThemeListing = (input: { listingId: number; sourceSiteId?: number } & Partial<ListingFields>) =>
  invokeAction<ListingResult>("marketplace.updateListing", input);

/**
 * Freeze the source store's published design and send it for review.
 * `409 nothing_published`, `409 external_images` (`details.external` and
 * `details.unreadable` say where), `409 seller_not_connected`.
 */
export const submitThemeListing = (listingId: number, acceptTerms: string) =>
  invokeAction<ListingResult & { version: number; documents: number | null; images: number | null }>("marketplace.submitListing", { listingId, acceptTerms });

/** Out of the marketplace (or the queue). Buyers keep reinstalling what they paid for. */
export const withdrawThemeListing = (listingId: number) => invokeAction<ListingResult>("marketplace.withdrawListing", { listingId });

/**
 * Buy one of the designer's tiers, named by its `stores` (a number, or `null`
 * for all stores): a Stripe Checkout URL on the designer's account.
 * `400 no_such_option`, `409 free_theme`, `409 already_owned` (an all-stores
 * licence is already held), `409 own_theme`, `409 seller_unavailable`.
 * `billing.write`.
 */
export const buyTheme = (listingId: number, stores: number | null, acceptTerms: string) =>
  invokeAction<{ purchaseId: number; checkoutUrl: string | null; stores: number | null; priceMinor: number; currency: string }>("marketplace.buyTheme", {
    listingId,
    stores,
    acceptTerms,
  });

/** Ask Stripe whether the purchase is paid; grants the licence when it is. Safe to repeat. */
export const confirmThemePurchase = (purchaseId: number) =>
  invokeAction<{ purchaseId: number; status: "pending" | "paid" | "refunded"; stripeStatus?: string }>("marketplace.confirmPurchase", { purchaseId });

export type InstallResult = {
  theme: { slug: string; name: string; version: number };
  /** The paid licence used — `added` when this store just took a place in it. Null for free and own themes. */
  licence: { purchaseId: number; stores: number | null; siteId: number; added: boolean } | null;
  documents: number;
  removedDocuments: number;
};

/**
 * Install into a store's **draft** (`marketplace.installTheme`, `high`): the
 * same `409 unpublished_changes` as an import (send `discardUnpublished: true`
 * after asking), and nothing goes live until published. `409 not_owned` (paid,
 * no licence), `409 licence_full` (`details.licences`), `409 delisted`.
 * `dryRun` previews.
 */
export const installTheme = (
  slug: string,
  input: { siteId: number; acceptTerms: string; discardUnpublished?: boolean },
  opts: { dryRun?: boolean } = {},
) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () =>
    apiPost<ActionOutcome<InstallResult>>(`/api/marketplace/themes/${encodeURIComponent(slug)}/install${opts.dryRun ? "?dryRun=1" : ""}`, input),
  );

// ---------- operator (/admin) ----------

export type ReviewListing = Omit<ThemeListing, "sales" | "versions"> & { designer: { orgId: string; name: string; slug: string } };

export type ReviewListingDetail = Omit<ThemeListing, "sales" | "versions"> & {
  orgId: string;
  demoUrl: string | null;
  latest: { version: number; themeId: string; documents: number; images: number; bytes: number; packageUrl: string | null } | null;
};

export const listReviewQueue = (status?: ListingStatus, init?: RequestInit) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiGet<{ items: ReviewListing[] }>("/api/admin/marketplace", status ? { status } : undefined, init));

export const getReviewListing = (id: number, init?: RequestInit) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () =>
    apiGet<ReviewListingDetail>(`/api/admin/marketplace/${id}`, undefined, init),
  );

/** A rejection needs a `note` (shown to the designer). */
export const reviewThemeListing = (id: number, input: { decision: "approve" | "reject"; note?: string }) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiPost<ActionOutcome>(`/api/admin/marketplace/${id}/review`, input));

/** Take a theme down: `high`, step-up; nobody can install it afterwards. */
export const delistThemeListing = (id: number, reason: string) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () => apiPost<ActionOutcome>(`/api/admin/marketplace/${id}/delist`, { reason }));
