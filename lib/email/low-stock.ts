import "server-only";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { siteHalted } from "../billing/standing-guard";
import { db, organizations, sites } from "../db";
import type { StockLevel } from "../low-stock";
import { sendPlatformMail } from "./index";
import { lowStock, type LowStockItem } from "./templates/low-stock";

/**
 * Tells the merchant when something they sell runs low or sells out (§24, D81).
 *
 * Markii's own mail, to the organization's billing email, like the new-order one.
 *
 * **Once per drop.** `stock_alerts` holds the level each item was last seen at, and
 * only a fall is told: fine to low, or either to sold out. Restocking is recorded
 * without a word, so the next fall is told again.
 *
 * **An item seen for the first time is only recorded.** A merchant who lists one
 * handmade bowl knows there is one, and the first run must not send every store a
 * list of its whole catalogue.
 *
 * The new levels are written before the email is sent, in the statement that finds
 * them, so two runs cannot both tell and a crash costs one email rather than
 * repeating it every hour.
 */

const RUN_BUDGET_MS = 200_000;

export type LowStockSweep = { stores: number; sent: number; failed: number; problems: string[] };

type Fallen = { name: string; title: string | null; available: number; level: StockLevel; oversells: boolean };

/**
 * Records every item's level at this store and returns those that fell.
 *
 * Stock is what is on hand, as the Google sync counts it: somebody paying for the
 * last one is not yet a sale. Each variant is an item, and so is a product with none.
 */
async function recordLevels(siteId: number, lowAt: number): Promise<Fallen[]> {
  const rows = await db.execute<Fallen>(sql`
    with items as (
      select p.id as product_id, null::int as variant_id, p.name, null::text as title, p.stock as available, false as oversells
      from products p
      where p.site_id = ${siteId} and p.enabled and p.track_stock
        and not exists (select 1 from variants v where v.product_id = p.id and v.archived_at is null)
      union all
      select p.id, v.id, p.name, v.title,
        coalesce((select sum(l.available_delta) from inventory_ledger l where l.variant_id = v.id), 0)::int,
        v.inventory_policy = 'continue'
      from products p join variants v on v.product_id = p.id and v.archived_at is null
      where p.site_id = ${siteId} and p.enabled and p.track_stock
    ), now_at as (
      select *, case when available <= 0 then 'out' when available <= ${lowAt}::int then 'low' else 'ok' end as level from items
    ), moved as (
      insert into stock_alerts (product_id, variant_id, level)
      select n.product_id, n.variant_id, n.level from now_at n
      where not exists (
        select 1 from stock_alerts a
        where a.product_id = n.product_id and a.variant_id is not distinct from n.variant_id and a.level = n.level
      )
      on conflict (product_id, variant_id) do update set level = excluded.level, updated_at = now()
        where stock_alerts.level <> excluded.level
      returning product_id, variant_id
    )
    -- Reads the levels as they were before this statement, so an item seen for the first time has none.
    select n.name, n.title, n.available, n.level, n.oversells
    from moved m
    join now_at n on n.product_id = m.product_id and n.variant_id is not distinct from m.variant_id
    join stock_alerts was on was.product_id = m.product_id and was.variant_id is not distinct from m.variant_id
    where n.level = 'out' or (n.level = 'low' and was.level = 'ok')
    order by n.available, n.name, n.title`);
  return [...rows].map((r) => ({ ...r, available: Number(r.available) }));
}

export async function sweepLowStock(
  opts: { budgetMs?: number; send?: typeof sendPlatformMail } = {},
): Promise<LowStockSweep> {
  const send = opts.send ?? sendPlatformMail;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const result: LowStockSweep = { stores: 0, sent: 0, failed: 0, problems: [] };

  const stores = await db
    .select({ id: sites.id, slug: sites.slug, name: sites.name, lowAt: sites.lowStockEmailAt, to: organizations.billingEmail })
    .from(sites)
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(and(eq(sites.status, "live"), isNotNull(sites.lowStockEmailAt)))
    // A different store first each time, so running out of time never leaves out the same ones.
    .orderBy(sql`random()`);

  for (const store of stores) {
    if (Date.now() >= stopAt) {
      result.problems.push(`Ran out of time after ${result.stores} of ${stores.length} stores.`);
      break;
    }
    try {
      // Not recorded either, so what sold out meanwhile is told when the store is back.
      if (!store.to || (await siteHalted(store.id)).halted) continue;
      result.stores++;
      const fallen = await recordLevels(store.id, store.lowAt!);
      if (fallen.length === 0) continue;
      const items = (level: StockLevel): LowStockItem[] =>
        fallen
          .filter((f) => f.level === level)
          .map((f) => ({ name: f.title ? `${f.name} (${f.title})` : f.name, left: f.available, oversells: f.oversells }));
      const mail = lowStock({
        storeName: store.name,
        soldOut: items("out"),
        low: items("low"),
        url: `${base}/dashboard/catalog?siteId=${store.id}`,
        settingsUrl: `${base}/dashboard/websites/${store.slug}`,
      });
      const sent = await send({ to: store.to, subject: mail.subject, html: mail.html, text: mail.text });
      if (sent.sent) result.sent++;
      // A deployment with no platform mail at all (self-hosted, local) has nothing to report.
      else if (sent.provider !== "none") {
        result.failed++;
        result.problems.push(`Store ${store.id}: ${sent.reason}`);
      }
    } catch (e) {
      result.failed++;
      result.problems.push(`Store ${store.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}
