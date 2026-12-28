import "server-only";

import { and, asc, count, eq, gt, or, sql } from "drizzle-orm";
import { accountStanding, storefrontHeld } from "../billing/standing";
import { asListed } from "../channels/catalog";
import { withLiveStock } from "../commerce/live-stock";
import { db, integrations, organizations, products, sites } from "../db";
import type { ActionContext } from "../actions/types";
import { getIntegration } from "../integrations";
import { storefrontUrl } from "../queries";
import { ownSites } from "../tenancy";
import { GoogleRefusal, KEY_REFUSED, merchantClient, parseServiceAccount } from "./client";
import { retriesSoon, sendPage, stopReason, SYNC_PAGE, type FeedPage } from "./sync";

/**
 * Sending an organization's products to Google (§8): one page at a time for the
 * Sync button (`integrations.syncProducts`), and everything once a day from
 * {@link sweepGoogleSync}. Both send the same page through {@link sendFeedPage}.
 */

type Handle = typeof db | ActionContext["db"];

export class FeedNotConnected extends Error {}

/** A little under a day, so an hourly job lands on about the same hour rather than one later each time. */
const DAILY_MS = 23 * 60 * 60 * 1000;
/** After a failure that trying again will not fix by itself. */
const SOON_MS = 50 * 60 * 1000;

/**
 * Notes how a sync is going on the connection's own row.
 *
 * Merged in the database, and only while the same account is still connected. A
 * page takes up to a minute, and writing back the settings read at its start
 * would undo a disconnect or a new key saved meanwhile.
 */
async function note(
  handle: Handle,
  orgId: string,
  merchantId: string,
  change: { set?: Record<string, string>; remove?: string[]; message?: string | null },
): Promise<void> {
  const kept = (change.remove ?? []).reduce((config, key) => sql`${config} - ${key}::text`, sql`${integrations.config}`);
  await handle
    .update(integrations)
    .set({
      config: sql`(${kept}) || ${JSON.stringify(change.set ?? {})}::jsonb`,
      ...(change.message !== undefined ? { message: change.message } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(integrations.orgId, orgId),
        eq(integrations.provider, "google"),
        eq(integrations.status, "connected"),
        sql`${integrations.config}->>'merchantId' = ${merchantId}`,
      ),
    );
}

export type SentPage = FeedPage & {
  /** Every enabled product in a live store, skipped ones included. */
  total: number;
  /** Where to go on from, after a stop as well. Null when all have been dealt with. */
  nextCursor: number | null;
};

/** Sends the page after `cursor`. Throws {@link FeedNotConnected}, or Google's refusal of the account itself. */
export async function sendFeedPage(
  orgId: string,
  cursor: number,
  opts: { handle?: Handle; dryRun?: boolean; now?: Date } = {},
): Promise<SentPage> {
  const handle = opts.handle ?? db;
  const integration = await getIntegration(orgId, "google", handle);
  const { merchantId, serviceAccountJson, country = "US" } = integration?.config ?? {};
  const account = serviceAccountJson ? parseServiceAccount(serviceAccountJson) : null;
  if (integration?.status !== "connected" || !merchantId || !account) {
    throw new FeedNotConnected("Google Merchant Center is not connected");
  }

  const onSale = and(eq(sites.status, "live"), ownSites(orgId), eq(products.enabled, true));
  const [{ total }] = await handle.select({ total: count() }).from(products).innerJoin(sites, eq(sites.id, products.siteId)).where(onSale);
  if (opts.dryRun) {
    return { synced: 0, failed: 0, skipped: [], problems: [], stopped: null, retrySoon: false, through: null, listGone: false, total, nextCursor: null };
  }

  const rows = await handle
    .select({ product: products, site: sites })
    .from(products)
    .innerJoin(sites, eq(sites.id, products.siteId))
    .where(and(onSale, gt(products.id, cursor)))
    .orderBy(asc(products.id))
    .limit(SYNC_PAGE);
  const siteOf = new Map(rows.map((r) => [r.product.id, r.site]));
  const live = await asListed(await withLiveStock(rows.map((r) => r.product), { holds: false }));

  const google = await merchantClient(account, merchantId);
  /** Kept, and looked up again only when the country changes or the list is gone: Google limits these calls. */
  const known = integration.config.dataSourceCountry === country ? integration.config.dataSource : undefined;
  const dataSource = known ?? (await google.dataSource(country));

  const page = await sendPage(
    google,
    dataSource,
    live.map((p) => {
      const site = siteOf.get(p.id)!;
      return { ...p, store: { url: storefrontUrl(site), language: site.defaultLanguage } };
    }),
  );
  const last = rows.at(-1)?.product.id ?? null;
  const finished = !page.stopped && page.through === last && rows.length < SYNC_PAGE;

  const now = opts.now ?? new Date();
  await note(handle, orgId, merchantId, {
    set: {
      ...(page.listGone ? {} : { dataSource, dataSourceCountry: country }),
      ...(finished ? { lastSyncAt: now.toISOString(), autoAfter: new Date(now.getTime() + DAILY_MS).toISOString() } : {}),
    },
    remove: [...(page.listGone ? ["dataSource", "dataSourceCountry"] : []), ...(finished ? ["autoCursor"] : [])],
    ...(finished ? { message: null } : {}),
  });
  return { ...page, total, nextCursor: finished ? null : (page.through ?? cursor) };
}

/** Time for new pages in one run. A page can take a minute after this, and the function has five. */
const RUN_BUDGET_MS = 200_000;
export const MARKII_FAULT = "Something went wrong at Markii.";
/** So one very large catalogue cannot hold up every other store; it goes on an hour later. */
const PAGES_PER_ORG = 10;
const BATCH = 200;

export type GoogleSweepResult = {
  due: number;
  finished: number;
  /** Ran out of time or pages; the next run carries on from the same product. */
  unfinished: number;
  stopped: number;
  problems: string[];
};

/**
 * Sends every connected organization's products again, once a day.
 *
 * Google drops a listing that stops being sent, and a price or stock change is
 * wrong there until the next sync, so this is what keeps a listing true.
 *
 * **Only after a merchant has synced once themselves.** Connecting an account is
 * not yet asking for the whole catalogue to be published.
 *
 * It mints no actor and writes no audit rows, like the abandoned-cart job: it
 * repeats what a person already chose, and a row per page per day would bury the
 * changes people make. How it went is on the connection.
 */
export async function sweepGoogleSync(
  now: Date = new Date(),
  opts: { clock?: () => number; onlyOrgId?: string } = {},
): Promise<GoogleSweepResult> {
  const clock = opts.clock ?? Date.now;
  const start = clock();
  const config = integrations.config;
  const candidates = await db
    .select({ orgId: integrations.orgId, config, org: organizations })
    .from(integrations)
    .innerJoin(organizations, eq(organizations.id, integrations.orgId))
    .where(
      and(
        eq(integrations.provider, "google"),
        eq(integrations.status, "connected"),
        or(sql`${config} ? 'lastSyncAt'`, sql`${config} ? 'dataSource'`),
        // Both are ISO strings in UTC, which sort as text.
        sql`coalesce(${config}->>'autoAfter', '') <= ${now.toISOString()}`,
        opts.onlyOrgId ? eq(integrations.orgId, opts.onlyOrgId) : undefined,
      ),
    )
    .orderBy(sql`coalesce(${config}->>'autoAfter', '')`)
    .limit(BATCH);

  const result: GoogleSweepResult = { due: 0, finished: 0, unfinished: 0, stopped: 0, problems: [] };
  for (const row of candidates) {
    // Its stores are not serving, so Google must not go on sending shoppers to them.
    if (storefrontHeld(accountStanding(row.org, now))) continue;
    if (clock() - start > RUN_BUDGET_MS) break;
    result.due++;
    const { orgId } = row;
    const merchantId = row.config.merchantId;
    let cursor = Number(row.config.autoCursor) || 0;
    let stop: { reason: string; soon: boolean } | null = null;
    let done = false;
    try {
      for (let n = 0; n < PAGES_PER_ORG && !done && !stop && clock() - start <= RUN_BUDGET_MS; n++) {
        const page = await sendFeedPage(orgId, cursor, { now });
        if (page.stopped) stop = { reason: page.stopped, soon: page.retrySoon };
        done = page.nextCursor === null;
        cursor = page.nextCursor ?? 0;
      }
    } catch (e) {
      if (e instanceof GoogleRefusal) stop = { reason: stopReason(e), soon: retriesSoon(e) };
      else if (e instanceof FeedNotConnected) stop = { reason: KEY_REFUSED, soon: false };
      else {
        console.error(`[google-sync] ${orgId}`, e);
        stop = { reason: MARKII_FAULT, soon: true };
      }
    }
    if (done) {
      result.finished++;
      continue;
    }
    if (stop) {
      result.stopped++;
      result.problems.push(`${orgId}: ${stop.reason}`);
    } else result.unfinished++;
    if (!merchantId) continue;
    await note(db, orgId, merchantId, {
      set: {
        autoCursor: String(cursor),
        ...(stop ? { autoAfter: new Date(now.getTime() + (stop.soon ? SOON_MS : DAILY_MS)).toISOString() } : {}),
      },
      remove: stop ? [] : ["autoAfter"],
      // One that clears up by itself is not worth a merchant's attention.
      ...(stop && !stop.soon ? { message: `The daily sync stopped. ${stop.reason}` } : {}),
    });
  }
  return result;
}
