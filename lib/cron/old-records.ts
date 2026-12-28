import "server-only";

import { sql } from "drizzle-orm";
import { db } from "../db";
import { pageViewsKeptFrom, stripeContentKeptFrom } from "../retention";

/**
 * Deletes page views past 13 months and empties Stripe events past 90 days
 * (D77, `lib/retention.ts`). Both had been kept for good. Carts counted, store
 * searches and Test Lab results (D161, D162) go with the page views they sit beside.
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

export type OldRecords = { pageViews: number; shopRecords: number; stripeContents: number; finished: boolean };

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
  let shopRecords = 0;
  let shopFinished = true;
  for (const old of [
    sql`shop_events where id in (select id from shop_events where created_at < ${viewsBefore}::timestamptz limit ${batch})`,
    sql`search_terms where id in (select id from search_terms where day < (${viewsBefore}::timestamptz at time zone 'UTC')::date limit ${batch})`,
    sql`test_runs where id in (select id from test_runs where created_at < ${viewsBefore}::timestamptz limit ${batch})`,
  ]) {
    const gone = await drain(() => db.execute(sql`delete from ${old}`));
    shopRecords += gone.total;
    shopFinished &&= gone.finished;
  }
  const contents = await drain(() =>
    db.execute(sql`
      update stripe_webhook_events set payload = '{}'::jsonb where id in (
        select id from stripe_webhook_events
        where received_at < ${contentsBefore}::timestamptz and payload <> '{}'::jsonb
        limit ${batch}
      )`),
  );
  return {
    pageViews: views.total,
    shopRecords,
    stripeContents: contents.total,
    finished: views.finished && shopFinished && contents.finished,
  };
}
