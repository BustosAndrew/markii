import { z } from "zod";

/**
 * The theme marketplace's rules (D53, D54) — pure, so the actions, the routes
 * and the tests share one copy.
 *
 * Owner decisions (2026-11-30): **any org may list a theme, and a platform
 * operator approves it before buyers see it**; a theme may be **paid, to the
 * designer's own Stripe account** — Markii is never in the funds flow (D4) and
 * takes no fee on it.
 */

export const LISTING_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LISTING_SLUG_MAX = 60;
export const LISTING_NAME_MAX = 80;
export const LISTING_SUMMARY_MAX = 200;
export const LISTING_DESCRIPTION_MAX = 5000;
export const LISTING_PREVIEW_IMAGES_MAX = 6;
/** How many listings one org may hold, drafts included. */
export const LISTINGS_PER_ORG = 50;

/**
 * Prices are zero (free) or at least 100 minor units — above Stripe's smallest
 * charge in every currency it supports, so a price a designer can save is one a
 * buyer can pay — and at most 1,000,000 minor units.
 */
export const PRICE_MIN_MINOR = 100;
export const PRICE_MAX_MINOR = 1_000_000;

export const priceSchema = z
  .number()
  .int()
  .min(0)
  .max(PRICE_MAX_MINOR)
  .refine((v) => v === 0 || v >= PRICE_MIN_MINOR, `A price is free (0) or at least ${PRICE_MIN_MINOR} in the currency's smallest unit.`);

export const listingSlugSchema = z
  .string()
  .regex(LISTING_SLUG_PATTERN, "Lowercase letters, digits and single hyphens, like quiet-shop.")
  .max(LISTING_SLUG_MAX);

export const previewImagesSchema = z
  .array(z.string().max(2000).regex(/^https:\/\/\S+$/, "Use an https:// image URL."))
  .max(LISTING_PREVIEW_IMAGES_MAX);

export type ListingStatus = "draft" | "pending" | "listed" | "rejected" | "delisted";

/**
 * What a designer may do from each status. `pending` waits on review;
 * `delisted` was taken down by an operator and comes back only through a new
 * submission and a new review — a takedown is not undone by the designer.
 */
export function canSubmit(status: ListingStatus): boolean {
  return status !== "pending";
}

export function canWithdraw(status: ListingStatus): boolean {
  return status === "pending" || status === "listed";
}

/** Buyers see a listing only once a version is approved, and never while delisted or withdrawn. */
export function visibleToBuyers(listing: { status: ListingStatus; listedVersion: number | null }): boolean {
  return listing.listedVersion !== null && (listing.status === "listed" || listing.status === "pending");
}

/** A slug from a name: the store's own rule for handles, trimmed to fit. */
export function slugFromName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, LISTING_SLUG_MAX)
      .replace(/-+$/g, "") || "theme"
  );
}
