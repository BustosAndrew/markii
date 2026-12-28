import "server-only";

import { and, eq, ne, sql } from "drizzle-orm";
import { db, emailDeliveries, orderEvents } from "../db";
import { consumeRateLimit } from "../rate-limit-store";
import { storeRecipients } from "./store-recipients";
import type { sendPlatformMail } from "./index";
import { undelivered } from "./templates/undelivered";

/**
 * Order emails that left and never arrived (§24, D147).
 *
 * A bounce was only ever recorded in the delivery log: the order went on saying its
 * receipt was sent, and the merchant heard about it when the customer complained.
 */

/** A bounce usually comes back within seconds. SES gives up on a slow server after about 14 hours. */
const LOOK_BACK_MS = 72 * 3_600_000;
const BATCH = 1_000;
const CLAIM = { limit: 1, windowMs: 30 * 60_000 };

/**
 * What the customer's mail server said about an email already sent: on its delivery
 * row, and on its order's timeline. Safe to call twice, since SNS delivers twice.
 */
export async function recordReturned(messageId: string, signal: { reason: string; detail?: string | null }): Promise<void> {
  const status = signal.reason === "complaint" ? ("complained" as const) : ("bounced" as const);
  await db.transaction(async (tx) => {
    const changed = await tx
      .update(emailDeliveries)
      .set({ status, reason: signal.detail ?? null })
      .where(and(eq(emailDeliveries.providerMessageId, messageId), ne(emailDeliveries.status, status)))
      .returning();
    const events = changed.flatMap((d) =>
      d.orderId === null
        ? []
        : [
            {
              orderId: d.orderId,
              type: "email_failed" as const,
              message:
                status === "bounced"
                  ? `"${d.subject}" did not reach ${d.toEmail}. Their mail server sent it back.`
                  : `${d.toEmail} reported "${d.subject}" as spam. They will get no more emails from your store.`,
              // `template` is also how erasing a customer finds this line.
              data: { provider: d.provider, to: d.toEmail, template: d.template, returned: status },
              visibility: "internal" as const,
              actorType: "system" as const,
              actorLabel: "Markii",
            },
          ],
    );
    if (events.length > 0) await tx.insert(orderEvents).values(events);
  });
}

type Undelivered = {
  orderId: number;
  orderNumber: number;
  siteId: number;
  storeName: string;
  deliveryId: number;
};

/**
 * Orders whose customer cannot be emailed at the address the order has now: mail to it
 * came back, or was not sent because earlier mail did. One line per order.
 *
 * Read account by account, so it uses the delivery log's index rather than the whole log.
 */
async function cannotBeReached(now: Date, onlyOrgId: string | undefined): Promise<Undelivered[]> {
  const rows = await db.execute<Undelivered>(sql`
    select o.id as "orderId", o.number as "orderNumber", s.id as "siteId", s.name as "storeName", max(d.id)::int as "deliveryId"
    from organizations g
    join lateral (
      select id, order_id, template, to_email from email_deliveries
      where org_id = g.id and created_at > ${new Date(now.getTime() - LOOK_BACK_MS).toISOString()}::timestamptz
        and status in ('bounced', 'suppressed') and order_id is not null
    ) d on true
    join orders o on o.id = d.order_id and lower(o.email) = lower(d.to_email)
    join sites s on s.id = o.site_id
    where g.suspended_at is null and g.closed_at is null ${onlyOrgId ? sql`and g.id = ${onlyOrgId}` : sql``}
      and o.status = 'success' and o.cancelled_at is null and o.financial_status <> 'refunded'
      -- Sent again since, and it arrived as far as anyone knows.
      and not exists (
        select 1 from email_deliveries later
        where later.order_id = o.id and later.template = d.template and later.id > d.id and later.status = 'sent'
      )
      -- Told once for each address. The address is read from the delivery named, never kept on the timeline.
      and not exists (
        select 1 from order_events e join email_deliveries told on told.id = (e.data ->> 'undeliveredAlert')::int
        where e.order_id = o.id and e.data ? 'undeliveredAlert' and lower(told.to_email) = lower(o.email)
      )
    group by o.id, s.id, s.name
    order by o.id
    limit ${BATCH}`);
  return [...rows];
}

/** One email per store, listing its orders. A failure is tried again by the next run. */
export async function tellAboutUndelivered(
  now: Date,
  onlyOrgId: string | undefined,
  send: typeof sendPlatformMail,
  result: { told: number; problems: string[] },
): Promise<void> {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  for (const [siteId, rows] of Map.groupBy(await cannotBeReached(now, onlyOrgId), (r) => r.siteId)) {
    const [{ storeName }] = rows;
    try {
      const to = await storeRecipients(siteId);
      if (to.length === 0) continue;
      if (!(await consumeRateLimit(`undelivered-alert:${siteId}`, CLAIM, now)).allowed) continue;
      const mail = await send({
        to,
        ...undelivered({
          storeName,
          orders: rows.map(({ orderId, orderNumber }) => ({ orderNumber, url: `${base}/dashboard/orders/${orderId}` })),
          ordersUrl: `${base}/dashboard/orders?siteId=${siteId}`,
        }),
      });
      if (!mail.sent) {
        if (mail.provider !== "none") result.problems.push(`Store ${siteId} could not be told about returned order emails: ${mail.reason}`);
        continue;
      }
      result.told++;
      await db.insert(orderEvents).values(
        rows.map((r) => ({
          orderId: r.orderId,
          type: "note" as const,
          message: `Emails about this order are not reaching the customer. We told you at ${to.join(", ")}. Correct their address, then send the emails again.`,
          data: { undeliveredAlert: r.deliveryId },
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
