import "server-only";

import { sql } from "drizzle-orm";
import { db } from "../db";
import { pageViewsKeptFrom, stripeContentKeptFrom } from "../retention";

/**
 * Deletes page views past 13 months and empties Stripe events past 90 days
 * (D77, `lib/retention.ts`). Both had been kept for good.
 *
 * **A Stripe event's row stays**, with its id, type, status and detail. The id is
 * what stops the same event being acted on twice.
 *
 * In small batches, each its own statement, so a large first run never holds a
 * lock that storefronts writing page views would wait on. Whatever is left when
 * the time runs out goes the next night.
 */

const BATCH = 5_000;
const BUDGET_MS = 60_000;

export type OldRecords = { pageViews: number; stripeContents: number; finished: boolean };

export async function deleteOldRecords(
  now: Date = new Date(),
  opts: { batch?: number; budgetMs?: number } = {},
): Promise<OldRecords> {
  const batch = opts.batch ?? BATCH;
  const stopAt = Date.now() + (opts.budgetMs ?? BUDGET_MS);
  const viewsBefore = pageViewsKeptFrom(now).toISOString();
  const contentsBefore = stripeContentKeptFrom(now).toISOString();

  /** Runs one batch at a time until a batch comes back short, which means nothing is left. */
  async function drain(run: () => Promise<{ count: number }>): Promise<{ total: number; finished: boolean }> {
    let total = 0;
    while (Date.now() < stopAt) {
      const { count } = await run();
      total += count;
      if (count < batch) return { total, finished: true };
    }
    return { total, finished: false };
  }

  const views = await drain(() =>
    db.execute(sql`
      delete from agent_traffic where id in (
        select id from agent_traffic where created_at < ${viewsBefore}::timestamptz limit ${batch}
      )`),
  );
  const contents = await drain(() =>
    db.execute(sql`
      update stripe_webhook_events set payload = '{}'::jsonb where id in (
        select id from stripe_webhook_events
        where received_at < ${contentsBefore}::timestamptz and payload <> '{}'::jsonb
        limit ${batch}
      )`),
  );
  return { pageViews: views.total, stripeContents: contents.total, finished: views.finished && contents.finished };
}
