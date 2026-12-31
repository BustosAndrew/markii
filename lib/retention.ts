/**
 * How long records that would otherwise pile up for good are kept (D77 and D80, owner).
 *
 * Pure, so the screens name the same periods as the jobs that delete
 * (`lib/cron/old-records.ts`, `lib/cron/old-carts.ts`).
 */

/** A year and a month, so a month can be compared with the same one last year. */
export const PAGE_VIEW_MONTHS = 13;
/** What Stripe sent with an event. The event's id is kept for good: it stops a replay being acted on twice. */
export const STRIPE_CONTENT_DAYS = 90;

/** Documents given to an agent (D176), counted from when they were attached. The chat that mentions one does not keep it. */
export const DOCUMENT_KEEP_DAYS = 30;

/** How long a shopper can come back to a cart, from when it was started. */
export const CART_LIFE_DAYS = 14;
/** For how long Stripe is asked whether an unfinished card checkout was paid after all (D75). */
export const PAYMENT_RECOVERY_DAYS = 7;
/**
 * What a merchant may choose for a cart nobody bought, in days **after it stops
 * working** (D80). Deleting a cart deletes its checkouts, so the least is the time a
 * lost payment can still be found in. The most is the plan's (`lib/plans.ts`).
 */
export const MIN_CART_DAYS = PAYMENT_RECOVERY_DAYS;
export const DEFAULT_CART_DAYS = 30;
/** The most that can be agreed on Enterprise: three years. */
export const MAX_CART_DAYS = 1_095;

/**
 * What applies: the merchant's choice, or the plan's limit if that is now lower.
 * The choice itself is kept, so moving back up a plan restores it.
 */
export function cartDaysKept(chosen: number, planMax: number): number {
  return Math.min(chosen, planMax);
}

/** The oldest page view that is kept and counted. */
export function pageViewsKeptFrom(now: Date = new Date()): Date {
  const from = new Date(now);
  /** To the month first, then the day: 31 March less 13 months is the end of February, not the start of March. */
  from.setUTCDate(1);
  from.setUTCMonth(from.getUTCMonth() - PAGE_VIEW_MONTHS);
  const lastDay = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0)).getUTCDate();
  from.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return from;
}

/**
 * Where a count of page views starts: the date asked for, or the oldest kept if
 * that is later. A count then covers the same period whether or not last night's
 * cleanup ran.
 */
export function pageViewsCountedFrom(from?: Date, now: Date = new Date()): Date {
  const kept = pageViewsKeptFrom(now);
  return from && from > kept ? from : kept;
}

export function stripeContentKeptFrom(now: Date = new Date()): Date {
  return new Date(now.getTime() - STRIPE_CONTENT_DAYS * 24 * 60 * 60 * 1000);
}
