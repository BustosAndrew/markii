import "server-only";

import { eq } from "drizzle-orm";
import { owedForOrder } from "../commerce/licence-keys";
import { db, orderEvents, orders, sites } from "../db";
import { consumeRateLimit } from "../rate-limit-store";
import { storeRecipients } from "./store-recipients";
import { orderLinesFor, orderMailContext } from "./context";
import { sendPlatformMail } from "./index";
import { newOrder } from "./templates/new-order";
import type { SendResult } from "./types";

/**
 * Tells the merchant an order came in (§24, D66).
 *
 * **Markii's mail to the merchant**, so `sendPlatformMail`, to the people chosen for
 * this store (D168) or else the billing email. The shopper is Reply-To, as on a form
 * submission.
 *
 * Called from `completeCheckout` by the one caller that completed the order, so
 * it goes once. **Never throws**: the shopper has paid, and a mail problem must
 * not become an error on their screen.
 *
 * A membership's own subscription and its renewals create no order, so they
 * send nothing here.
 */

/**
 * Per store per day. This stream also carries sign-in codes and invoices for
 * everyone, so one store's busiest day must not use it up. Orders past it are
 * noted on their timeline; nothing about the order itself changes.
 */
export const NEW_ORDER_MAIL_LIMIT = { limit: 200, windowMs: 24 * 60 * 60_000 };

export async function sendNewOrderMail(orderId: number): Promise<void> {
  try {
    const [row] = await db
      .select({
        order: orders,
        siteId: sites.id,
        slug: sites.slug,
        storeName: sites.name,
        enabled: sites.newOrderEmails,
      })
      .from(orders)
      .innerJoin(sites, eq(sites.id, orders.siteId))
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!row?.enabled) return;
    const { order } = row;
    const to = await storeRecipients(row.siteId);
    if (to.length === 0) return;

    const budget = await consumeRateLimit(`new-order-mail:site:${row.siteId}`, NEW_ORDER_MAIL_LIMIT);
    if (!budget.allowed) {
      await record(order.id, to, {
        sent: false,
        provider: "none",
        reason: `this store reached ${NEW_ORDER_MAIL_LIMIT.limit} new-order emails today.`,
      });
      return;
    }

    const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
    const mail = newOrder({
      order: { ...orderMailContext({ order, lines: await orderLinesFor(order.id), storeName: row.storeName }), lang: null },
      provider: order.provider,
      customerEmail: order.email,
      keysOwed: (await owedForOrder(db, order.id)).reduce((n, o) => n + o.units, 0),
      url: `${base}/dashboard/orders/${order.id}`,
      settingsUrl: `${base}/dashboard/websites/${row.slug}`,
    });
    const sent = await sendPlatformMail({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      ...(order.email ? { replyTo: order.email } : {}),
    });
    // A deployment with no platform mail at all (self-hosted, local) is not this order's problem.
    if (!sent.sent && sent.provider === "none") return;
    await record(order.id, to, sent);
  } catch (e) {
    console.error("[email] new-order mail failed", {
      orderId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** On the order's timeline, worded so it cannot be mistaken for the customer's receipt. */
async function record(orderId: number, recipients: string[], result: SendResult): Promise<void> {
  const to = recipients.join(", ");
  await db.insert(orderEvents).values({
    orderId,
    type: result.sent ? "email_sent" : "email_failed",
    message: result.sent
      ? `Told you about this order at ${to}.`
      : `Could not email you about this order at ${to}: ${result.reason}`,
    data: result.sent
      ? { provider: result.provider, id: result.id, to, template: "new_order" }
      : { provider: result.provider, reason: result.reason, to, template: "new_order" },
    visibility: "internal",
    actorType: "system",
    actorId: null,
    actorLabel: "Checkout",
    invocationId: null,
  });
}
