import "server-only";

import { eq } from "drizzle-orm";
import { tenantBaseUrl } from "../api";
import { deliveryForOrder } from "../commerce/delivery";
import { db, orderEvents, orders, sites } from "../db";
import { accountOrderUrl, localizedOrderLines, orderLinesFor, orderMailContext } from "./context";
import { sendDeliveryMail } from "./deliver";
import { sendMerchantMail } from "./index";
import { orderConfirmation } from "./templates";
import type { SendResult } from "./types";

/**
 * The mail a completed checkout sends on its own (§24): the order confirmation,
 * and — for digital goods — the delivery email with the download links.
 *
 * **Called from `completeCheckout`, after its commit, and only by the caller
 * that actually completed the order.** The card rail's browser redirect and its
 * `payment_intent.succeeded` webhook race to complete the same session, and the
 * row lock there decides one winner; sending from here rather than from each
 * route is what makes "exactly once" a property of the pipeline instead of a
 * promise every caller has to keep. Before this, only the x402 route sent
 * anything (delivery only), and a card order sent no receipt at all.
 *
 * In the language the order was placed in (`orders.language`, D55), or else
 * the store's own.
 *
 * **Never throws.** The shopper has paid and the order exists; a mail problem
 * must not turn that into an error response. Each outcome lands on the order's
 * timeline, which is where a merchant checks whether a receipt went out.
 *
 * An order with no email address — an agent's x402 purchase, usually — sends
 * nothing and records nothing: the agent received its order and links in the
 * checkout response, so there was never anyone to mail.
 */
export async function sendCompletionMail(orderId: number): Promise<void> {
  try {
    const [row] = await db
      .select({
        order: orders,
        slug: sites.slug,
        name: sites.name,
        orgId: sites.orgId,
        defaultLanguage: sites.defaultLanguage,
        customDomain: sites.customDomain,
        domainStatus: sites.domainStatus,
        languages: sites.languages,
      })
      .from(orders)
      .innerJoin(sites, eq(sites.id, orders.siteId))
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!row?.order.email || !row.orgId) return;
    const { order } = row;
    const to = order.email!;

    const lines = await localizedOrderLines(order, await orderLinesFor(order.id));
    const confirmation = orderConfirmation(
      orderMailContext({
        order,
        lines,
        storeName: row.name,
        storeLanguage: row.defaultLanguage,
        orderUrl: accountOrderUrl(order, row),
      }),
    );
    const sent = await sendMerchantMail(row.orgId, {
      to,
      subject: confirmation.subject,
      html: confirmation.html,
      text: confirmation.text,
      template: "order_confirmation",
      orderId: order.id,
    });
    await recordOutcome(order.id, confirmation.subject, to, "order_confirmation", sent);

    const delivery = await deliveryForOrder(db, order.id, tenantBaseUrl(row.slug));
    const delivered = await sendDeliveryMail({
      orgId: row.orgId,
      orderId: order.id,
      to,
      storeName: row.name,
      delivery,
      totalMinor: order.amountCents,
      currency: order.currency,
      siteId: order.siteId,
      lang: order.language ?? row.defaultLanguage,
    });
    if (delivered) await recordOutcome(order.id, "digital delivery", to, "digital_delivery", delivered);
  } catch (e) {
    console.error("[email] completion mail failed", {
      orderId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** The same timeline entries `orders.resendConfirmation` writes, attributed to Markii rather than a person. */
async function recordOutcome(
  orderId: number,
  subject: string,
  to: string,
  template: string,
  result: SendResult,
): Promise<void> {
  await db.insert(orderEvents).values({
    orderId,
    type: result.sent ? "email_sent" : "email_failed",
    message: result.sent ? `Sent "${subject}" to ${to}.` : `Could not send "${subject}" to ${to}: ${result.reason}`,
    data: result.sent
      ? { provider: result.provider, id: result.id, to, template }
      : { provider: result.provider, reason: result.reason, to, template },
    visibility: "internal",
    actorType: "system",
    actorId: null,
    actorLabel: "Checkout",
    invocationId: null,
  });
}
