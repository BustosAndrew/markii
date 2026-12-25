/**
 * How long records that would otherwise pile up for good are kept (D77, owner).
 *
 * Pure, so the screens that count page views name the same period as the job that
 * deletes them (`lib/cron/old-records.ts`).
 */

/** A year and a month, so a month can be compared with the same one last year. */
export const PAGE_VIEW_MONTHS = 13;
/** What Stripe sent with an event. The event's id is kept for good: it stops a replay being acted on twice. */
export const STRIPE_CONTENT_DAYS = 90;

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
