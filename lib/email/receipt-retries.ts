import "server-only";

import { sql } from "drizzle-orm";
import { hasFile } from "../commerce/removed-files";
import { db, orderEvents } from "../db";
import { consumeRateLimit } from "../rate-limit-store";
import { storeRecipients } from "./store-recipients";
import { sendMerchantMail, sendPlatformMail } from "./index";
import { sendCompletionTemplate, type CompletionTemplate } from "./receipts";
import { loadSendingCap } from "./sending-cap-guard";
import { tellAboutUndelivered } from "./undelivered";
import { isSesConfigured } from "./ses";
import { receiptsMissing } from "./templates/receipts-missing";

/**
 * Receipts and download links that never reached the customer (§24, D85).
 *
 * Checkout sends them once. If the mail provider was down, the store had used up its
 * emails for the day, or the function stopped before sending, this sends them again
 * for three days: about 1, 2, 4, 8, 16, 32 and 64 hours after the order. Licence keys
 * an order was owed (D97) count from when it was given them instead.
 *
 * **Only what never left.** Mail that was accepted is not sent again, bounced or not,
 * and an address on the suppression list is never tried again. The merchant is told
 * about those instead (`undelivered.ts`).
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Longer than a checkout can still be sending its own. */
const LEAVE_ALONE_MS = 15 * MINUTE_MS;
const GIVE_UP_AFTER_MS = 72 * HOUR_MS;
/** By now it is not a hiccup, and the customer may be asking. */
const TELL_AFTER_MS = 4 * HOUR_MS;
const RUN_BUDGET_MS = 200_000;
const BATCH = 1_000;
/** This many in a row is the provider being down, not a bad address. */
const PROVIDER_DOWN_AFTER = 5;
/** One attempt per order and email in this window, whichever run gets there first. */
const CLAIM = { limit: 1, windowMs: 30 * MINUTE_MS };

export type ReceiptRetries = { due: number; sent: number; failed: number; told: number; problems: string[] };

type Missing = {
  orderId: number;
  orderNumber: number;
  siteId: number;
  orgId: string;
  storeName: string;
  template: CompletionTemplate;
  /** Tried long enough ago to try again. */
  due: boolean;
  /** Old enough to tell the merchant, who has not been told. */
  tell: boolean;
  status: "failed" | "capped" | null;
  reason: string | null;
};

async function missingMail(now: Date, onlyOrgId: string | undefined, want: "due" | "tell"): Promise<Missing[]> {
  const at = (ms: number) => sql`${new Date(now.getTime() - ms).toISOString()}::timestamptz`;
  const rows = await db.execute<Missing>(sql`
    with owed_mail as (
      select id as order_id, template, created_at as since
      from orders cross join (values ('order_confirmation'), ('digital_delivery')) as v(template)
      where created_at > ${at(GIVE_UP_AFTER_MS)} and created_at <= ${at(LEAVE_ALONE_MS)}
      union all
      select k.order_id, 'licence_keys', max(k.assigned_at)
      from licence_keys k join orders o on o.id = k.order_id
      where k.assigned_at > ${at(GIVE_UP_AFTER_MS)} and k.assigned_at <= ${at(LEAVE_ALONE_MS)}
        and k.revoked_at is null and k.assigned_at >= o.created_at + interval '1 minute'
      group by k.order_id
    )
    select * from (
      select o.id as "orderId", o.number as "orderNumber", s.id as "siteId", s.org_id as "orgId", s.name as "storeName",
        t.template, last.status, last.reason, t.since,
        (last.created_at is null or ${at(0)} - t.since >= 2 * (last.created_at - t.since)) as due,
        (t.since <= ${at(TELL_AFTER_MS)} and not exists (
          select 1 from order_events e where e.order_id = o.id and e.data ->> 'receiptAlert' = t.template
        )) as tell
      from owed_mail t
      join orders o on o.id = t.order_id
      join sites s on s.id = o.site_id
      join organizations g on g.id = s.org_id
      left join lateral (
        select d.status, d.reason, d.created_at from email_deliveries d
        where d.order_id = o.id and d.template = t.template and d.created_at >= t.since order by d.id desc limit 1
      ) last on true
      where o.status = 'success' and o.email <> ''
        and o.cancelled_at is null and o.financial_status <> 'refunded'
        and g.suspended_at is null and g.closed_at is null
        and (last.status is null or last.status in ('failed', 'capped'))
        and not exists (
          select 1 from email_deliveries d
          where d.order_id = o.id and d.template = t.template and d.created_at >= t.since and d.status not in ('failed', 'capped')
        )
        -- The timeline too: a store imported from another deployment brings it, and not the delivery log.
        and not exists (
          select 1 from order_events e
          where e.order_id = o.id and e.type = 'email_sent' and e.data ->> 'template' = t.template and e.created_at >= t.since
        )
        -- Download links only for what the sale itself delivered, not for what the merchant added later.
        and (t.template <> 'digital_delivery'
          or exists (select 1 from download_grants d join digital_assets on digital_assets.id = d.asset_id
            where d.order_id = o.id and d.revoked_at is null and ${hasFile} and d.created_at < o.created_at + interval '1 minute')
          or exists (select 1 from licence_keys k where k.order_id = o.id and k.revoked_at is null
            and k.assigned_at < o.created_at + interval '1 minute'))
        ${onlyOrgId ? sql`and s.org_id = ${onlyOrgId}` : sql``}
    ) m
    where ${want === "due" ? sql`m.due` : sql`m.tell`}
    order by m.since, m.template desc
    limit ${BATCH}`);
  return [...rows];
}

export async function retryReceipts(
  now: Date = new Date(),
  opts: { onlyOrgId?: string; send?: typeof sendMerchantMail; tell?: typeof sendPlatformMail; budgetMs?: number } = {},
): Promise<ReceiptRetries> {
  const result: ReceiptRetries = { due: 0, sent: 0, failed: 0, told: 0, problems: [] };
  // No merchant mail on this deployment at all, so nothing here failed.
  if (!opts.send && !isSesConfigured()) return result;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);

  const due = await missingMail(now, opts.onlyOrgId, "due");
  result.due = due.length;
  const overCap = new Map<string, boolean>();
  let inARow = 0;
  for (const m of due) {
    if (Date.now() >= stopAt) {
      result.problems.push("Ran out of time before trying every order email.");
      break;
    }
    // Asked first: an attempt over the limit cannot go, and would only add a line to the log.
    if (!overCap.has(m.orgId)) overCap.set(m.orgId, (await loadSendingCap(m.orgId, now))?.allowed === false);
    if (overCap.get(m.orgId)) continue;
    if (!(await consumeRateLimit(`receipt-retry:${m.orderId}:${m.template}`, CLAIM, now)).allowed) continue;

    let sent: boolean | null;
    try {
      const outcome = await sendCompletionTemplate(m.orderId, m.template, { retry: true, send: opts.send });
      sent = outcome && outcome.sent;
    } catch (e) {
      console.error(`[receipts] order ${m.orderId} ${m.template}`, e);
      sent = false;
    }
    if (sent === null) continue;
    if (sent) {
      result.sent++;
      inARow = 0;
    } else {
      result.failed++;
      if (++inARow >= PROVIDER_DOWN_AFTER) {
        result.problems.push(`Stopped after ${PROVIDER_DOWN_AFTER} order emails failed in a row.`);
        break;
      }
    }
  }

  await tellMerchants(await missingMail(now, opts.onlyOrgId, "tell"), now, opts.tell ?? sendPlatformMail, result);
  await tellAboutUndelivered(now, opts.onlyOrgId, opts.tell ?? sendPlatformMail, result);
  return result;
}

const MISSING: Record<CompletionTemplate, string> = {
  order_confirmation: "their receipt",
  digital_delivery: "their download links",
  licence_keys: "their licence keys",
};

/** One email per store, listing its orders. Each order is told about once. */
async function tellMerchants(
  missing: Missing[],
  now: Date,
  send: typeof sendPlatformMail,
  result: ReceiptRetries,
): Promise<void> {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  for (const [siteId, rows] of Map.groupBy(missing, (m) => m.siteId)) {
    const [{ storeName }] = rows;
    try {
      const to = await storeRecipients(siteId);
      if (to.length === 0) continue;
      if (!(await consumeRateLimit(`receipt-alert:${siteId}`, CLAIM, now)).allowed) continue;
      const mail = await send({
        to,
        ...receiptsMissing({
          storeName,
          orders: [...Map.groupBy(rows, (r) => r.orderId)].map(([orderId, r]) => ({
            orderNumber: r[0].orderNumber,
            downloads: r.some((x) => x.template === "digital_delivery"),
            receipt: r.some((x) => x.template === "order_confirmation"),
            keys: r.some((x) => x.template === "licence_keys"),
            url: `${base}/dashboard/orders/${orderId}`,
          })),
          overDailyLimit: rows.some((r) => r.status === "capped"),
          ordersUrl: `${base}/dashboard/orders?siteId=${siteId}`,
        }),
      });
      if (!mail.sent) {
        if (mail.provider !== "none") result.problems.push(`Store ${siteId} could not be told about order emails: ${mail.reason}`);
        continue;
      }
      result.told++;
      result.problems.push(
        `Store ${siteId}: ${rows.length} order ${rows.length === 1 ? "email" : "emails"} not sent after 4 hours. Last reason: ${rows.at(-1)!.reason ?? "never tried"}`,
      );
      await db.insert(orderEvents).values(
        rows.map((r) => ({
          orderId: r.orderId,
          type: "note" as const,
          message: `The customer has still not been sent ${MISSING[r.template]}. We told you at ${to.join(", ")}, and keep trying for three days.`,
          data: { receiptAlert: r.template },
          visibility: "internal" as const,
          actorType: "system" as const,
          actorLabel: "Markii",
        })),
      );
    } catch (e) {
      result.problems.push(`Store ${siteId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
