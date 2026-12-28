import "server-only";

import { and, eq, isNull, lt, ne, sql } from "drizzle-orm";
import { connectionChecks, db } from "../db";

/**
 * What the last daily check found, by connection (D158). The key names the thing
 * itself (`domain:shop.acme.com`, `email:acme.com`), so a store that changes its
 * domain starts with a clean record.
 */

/** Broken at two daily checks in a row, not at one: DNS and networks have bad minutes. */
export const CONFIRMED_AFTER_MS = 20 * 60 * 60 * 1000;
/** A domain nobody uses any more stops being checked, and its record goes. */
const FORGET_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const BOUNCES = "bounces";

/** Records one check. True once it has been broken long enough to say so. */
export async function recordCheck(key: string, works: boolean, now: Date): Promise<boolean> {
  const [row] = await db
    .insert(connectionChecks)
    .values({ key, checkedAt: now, failingSince: works ? null : now })
    .onConflictDoUpdate({
      target: connectionChecks.key,
      set: works
        ? { checkedAt: now, failingSince: null, toldAt: null }
        : { checkedAt: now, failingSince: sql`coalesce(${connectionChecks.failingSince}, excluded.failing_since)` },
    })
    .returning({ failingSince: connectionChecks.failingSince });
  return row.failingSince !== null && now.getTime() - row.failingSince.getTime() >= CONFIRMED_AFTER_MS;
}

/** True for whoever gets to tell the merchant: once per break, however many runs there are. */
export async function claimTelling(key: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(connectionChecks)
    .set({ toldAt: now })
    .where(and(eq(connectionChecks.key, key), isNull(connectionChecks.toldAt)))
    .returning({ key: connectionChecks.key });
  return rows.length > 0;
}

/** The email did not go, so the next check tries again. */
export async function releaseTelling(key: string): Promise<void> {
  await db.update(connectionChecks).set({ toldAt: null }).where(eq(connectionChecks.key, key));
}

export async function forgetOldChecks(now: Date): Promise<void> {
  await db
    .delete(connectionChecks)
    .where(and(ne(connectionChecks.key, BOUNCES), lt(connectionChecks.checkedAt, new Date(now.getTime() - FORGET_AFTER_MS))));
}
