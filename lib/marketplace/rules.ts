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
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, LISTING_SLUG_MAX)
      .replace(/-+$/g, "") || "theme"
  );
}

/**
 * A refunded purchase ends its licence (`./terms`). Only a **full** refund
 * does: a partial one is a designer's goodwill gesture, not a return, and the
 * buyer keeps what they still paid for.
 */
export function isFullRefund(purchase: { priceMinor: number }, amountRefundedMinor: number): boolean {
  return amountRefundedMinor >= purchase.priceMinor;
}

/** How many licence options a listing may offer. */
export const LICENCE_OPTIONS_MAX = 4;
/** The largest store count a tier may name; above it, offer "all stores" (`null`). */
export const LICENCE_STORES_MAX = 1000;

export type LicenceOption = { stores: number | null; priceMinor: number };

/** A free theme: everyone, every store, nothing to pay. */
export const FREE_LICENCE: LicenceOption[] = [{ stores: null, priceMinor: 0 }];

/**
 * **The designer decides how a theme is licensed** (owner, 2026-11-30): one to
 * four tiers, each a number of the buyer's stores — or `null`, all of them —
 * and a price that may scale however the designer likes. Two rules only:
 * a free theme is exactly one unlimited tier at 0 (a free theme limited to a
 * few stores would be a limit nobody pays to lift), and no two tiers cover the
 * same number of stores. Stored sorted, smallest first, unlimited last.
 */
export const licenceOptionsSchema = z
  .array(
    z
      .object({
        stores: z.number().int().min(1).max(LICENCE_STORES_MAX).nullable(),
        priceMinor: priceSchema,
      })
      .strict(),
  )
  .min(1)
  .max(LICENCE_OPTIONS_MAX)
  .superRefine((options, ctx) => {
    const free = options.filter((o) => o.priceMinor === 0);
    if (free.length && (options.length !== 1 || options[0].stores !== null)) {
      ctx.addIssue({ code: "custom", message: "A free theme has one option: every store, at 0. Price every option, or make it free." });
    }
    const counts = options.map((o) => o.stores ?? "all");
    if (new Set(counts).size !== counts.length) ctx.addIssue({ code: "custom", message: "Two options cover the same number of stores." });
  })
  .transform((options) => [...options].sort((a, b) => (a.stores ?? Infinity) - (b.stores ?? Infinity)));

export function isFree(options: LicenceOption[]): boolean {
  return options.length === 1 && options[0].priceMinor === 0;
}

/** The "from" price a card shows. */
export function lowestPrice(options: LicenceOption[]): number {
  return Math.min(...options.map((o) => o.priceMinor));
}

/** Room left in a licence: `Infinity` for all stores. */
export function placesLeft(storeLimit: number | null, bound: number): number {
  return storeLimit === null ? Infinity : Math.max(0, storeLimit - bound);
}
