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
  /** Minor units of `currency` (D31); 0 is free. Format with the currency's own exponent. */
  priceMinor: number;
  currency: string;
  free: boolean;
  designer: { name: string };
  /** The designer's live store wearing the theme, or null when it is not live. */
  demoUrl: string | null;
  version: number;
  themeId: string;
  documents: number;
  /** Installable by your org now: free, bought, or your own. */
  owned: boolean;
  yours: boolean;
};

export type ThemeListingVersion = { version: number; themeId: string; documents: number; images: number; bytes: number; createdAt: string };

export type ThemeListing = {
  id: number;
  slug: string;
  name: string;
  summary: string;
  description: string;
  previewImages: string[];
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
  /** Orgs that bought it. */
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

type ListingResult = { listingId: number; slug: string; name: string; status: ListingStatus; priceMinor: number; currency: string; latestVersion: number; listedVersion: number | null };

export type ListingFields = {
  name: string;
  summary?: string;
  description?: string;
  /** Your own uploads only (`409`/`400 external_images` otherwise); up to six. */
  previewImages?: string[];
  /** 0 (free) or at least 100 minor units; a price needs Stripe connected. */
  priceMinor?: number;
};

export const createThemeListing = (input: { siteId: number; slug?: string } & ListingFields) =>
  invokeAction<ListingResult>("marketplace.createListing", input);

/** Text and price apply at once; the design changes only through `submitThemeListing`. Undoable. */
export const updateThemeListing = (input: { listingId: number; sourceSiteId?: number } & Partial<ListingFields>) =>
  invokeAction<ListingResult>("marketplace.updateListing", input);

/**
 * Freeze the source store's published design and send it for review.
 * `409 nothing_published`, `409 external_images` (`details.external` and
 * `details.unreadable` say where), `409 seller_not_connected`.
 */
export const submitThemeListing = (listingId: number) =>
  invokeAction<ListingResult & { version: number; documents: number | null; images: number | null }>("marketplace.submitListing", { listingId });

/** Out of the marketplace (or the queue). Buyers keep reinstalling what they paid for. */
export const withdrawThemeListing = (listingId: number) => invokeAction<ListingResult>("marketplace.withdrawListing", { listingId });

/**
 * A Stripe Checkout URL on the designer's account. `409 free_theme`,
 * `409 already_owned`, `409 own_theme`, `409 seller_unavailable`. `billing.write`.
 */
export const buyTheme = (listingId: number) =>
  invokeAction<{ purchaseId: number; checkoutUrl: string | null; priceMinor: number; currency: string }>("marketplace.buyTheme", { listingId });

/** Ask Stripe whether the purchase is paid; grants the licence when it is. Safe to repeat. */
export const confirmThemePurchase = (purchaseId: number) =>
  invokeAction<{ purchaseId: number; status: "pending" | "paid" | "refunded"; stripeStatus?: string }>("marketplace.confirmPurchase", { purchaseId });

/**
 * Install into a store's **draft** — `builder.importTheme` underneath, so the
 * same `409 unpublished_changes` (send `discardUnpublished: true` after asking)
 * and nothing goes live until published. `409 not_owned` for a paid theme not
 * bought; `409 delisted` once taken down. `?dryRun` previews.
 */
export const installTheme = (slug: string, input: { siteId: number; discardUnpublished?: boolean }, opts: { dryRun?: boolean } = {}) =>
  callWhenLive(MARKETPLACE_API_LIVE, SECTION, () =>
    apiPost<ActionOutcome & { theme: { slug: string; name: string; version: number } }>(
      `/api/marketplace/themes/${encodeURIComponent(slug)}/install${opts.dryRun ? "?dryRun=1" : ""}`,
      input,
    ),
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
