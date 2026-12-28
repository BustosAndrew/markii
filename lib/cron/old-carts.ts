import "server-only";

import { eq, sql } from "drizzle-orm";
import { db, organizations, sites } from "../db";
import { entitlementsFor } from "../plans";
import { cartDaysKept, MIN_CART_DAYS } from "../retention";

/**
 * Deletes carts nobody bought, once they are older than their store keeps them
 * (D80). They hold shoppers' emails and addresses, and were kept for good.
 *
 * Counted from when a cart stops working, so one a shopper can still open is
 * never touched. The plan's limit is applied here, on every run, rather than
 * written over the merchant's choice.
 *
 * **Deleting a cart deletes its checkouts**, so a cart is left alone when one of them:
 * - was paid (it is what a refund reads the order's lines from);
 * - was paid the wrong amount, which only the merchant can settle (D75);
 * - has a bank payment on its way (D169);
 * - still holds stock. The ledger counts that hold until it is released, and with
 *   its record gone nothing ever would release it. The hourly job frees it, and
 *   the cart goes the next night.
 *
 * In small batches, like `deleteOldRecords`. Whatever is left goes the next night.
 */

const BATCH = 1_000;
const BUDGET_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type OldCarts = { deleted: number; finished: boolean };

export async function deleteOldCarts(
  now: Date = new Date(),
  opts: { batch?: number; budgetMs?: number } = {},
): Promise<OldCarts> {
  const batch = opts.batch ?? BATCH;
  const stopAt = Date.now() + (opts.budgetMs ?? BUDGET_MS);
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();

  const stores = await db
    .select({ id: sites.id, chosen: sites.abandonedCartDays, org: organizations })
    .from(sites)
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(
      sql`exists (select 1 from carts c where c.site_id = ${sites.id} and c.status <> 'converted'
        and c.expires_at < ${before(MIN_CART_DAYS)}::timestamptz)`,
    )
    .orderBy(sites.id);

  let deleted = 0;
  for (const store of stores) {
    const days = cartDaysKept(store.chosen, entitlementsFor(store.org).abandonedCartMaxDays);
    for (;;) {
      if (Date.now() >= stopAt) return { deleted, finished: false };
      // The status is asked again outside: a cart paid for while this waits on it must stay.
      const { count } = await db.execute(sql`
        delete from carts where status <> 'converted' and id in (
          select c.id from carts c
          where c.site_id = ${store.id} and c.status <> 'converted'
            and c.expires_at < ${before(days)}::timestamptz
            and not exists (
              select 1 from checkout_sessions s
              where s.cart_id = c.id and (
                s.status = 'completed' or s.payment_problem_at is not null or s.payment_pending_at is not null
                or exists (select 1 from inventory_reservations r where r.checkout_session_id = s.id and r.status = 'held')
              )
            )
          limit ${batch}
        )`);
      deleted += count;
      if (count < batch) break;
    }
  }
  return { deleted, finished: true };
}
