import "server-only";

import { eq } from "drizzle-orm";
import { tenantBaseUrl } from "../api";
import { deliveryForOrder } from "../commerce/delivery";
import { owedForOrder } from "../commerce/licence-keys";
import { db, orderEvents, orders, sites } from "../db";
import { accountOrderUrl, guestMembership, localizedOrderLines, orderLinesFor, orderMailContext } from "./context";
import { sendDeliveryMail } from "./deliver";
import { sendMerchantMail } from "./index";
import { orderConfirmation } from "./templates";
import type { SendResult } from "./types";

/** What a completed checkout sends. `lib/email/receipt-retries.ts` looks for these by name. */
export const COMPLETION_TEMPLATES = ["order_confirmation", "digital_delivery"] as const;
/** `licence_keys` is what follows later, when an order was owed some (D97). */
export type CompletionTemplate = (typeof COMPLETION_TEMPLATES)[number] | "licence_keys";

type Mailer = typeof sendMerchantMail;

/** Who asked for it, when it was not the checkout. */
type SentBy = { label: string; invocationId: string | null };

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
 * timeline, which is where a merchant checks whether a receipt went out. One that
 * did not go is tried again by an hourly job (D85).
 *
 * An order with no email address — an agent's x402 purchase, usually — sends
 * nothing and records nothing: the agent received its order and links in the
 * checkout response, so there was never anyone to mail.
 */
export async function sendCompletionMail(orderId: number, opts: { by?: SentBy } = {}): Promise<void> {
  for (const template of COMPLETION_TEMPLATES) {
    try {
      await sendCompletionTemplate(orderId, template, opts);
    } catch (e) {
      // One email's problem must not cost the shopper the other.
      console.error("[email] completion mail failed", {
        orderId,
        template,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
}

/**
 * Sends one of them. Null when there is nothing to send: no address, or no digital goods.
 *
 * A retry puts only its success on the timeline. The first failure is there already,
 * and a line for every attempt would bury the order's history.
 */
export async function sendCompletionTemplate(
  orderId: number,
  template: CompletionTemplate,
  opts: { retry?: boolean; send?: Mailer; by?: SentBy } = {},
): Promise<SendResult | null> {
  const send = opts.send ?? sendMerchantMail;
  const [row] = await db
    .select({
      order: orders,
      slug: sites.slug,
      name: sites.name,
      orgId: sites.orgId,
      defaultLanguage: sites.defaultLanguage,
      contactEmail: sites.contactEmail,
      customDomain: sites.customDomain,
      domainStatus: sites.domainStatus,
      languages: sites.languages,
    })
    .from(orders)
    .innerJoin(sites, eq(sites.id, orders.siteId))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!row?.order.email || !row.orgId) return null;
  const { order } = row;
  const to = order.email!;

  let subject = template === "licence_keys" ? "licence keys" : "digital delivery";
  let result: SendResult | null;
  if (template === "order_confirmation") {
    const lines = await localizedOrderLines(order, await orderLinesFor(order.id));
    const confirmation = orderConfirmation(
      orderMailContext({
        order,
        lines,
        storeName: row.name,
        supportEmail: row.contactEmail,
        storeLanguage: row.defaultLanguage,
        orderUrl: accountOrderUrl(order, row),
        membership: await guestMembership(order, row),
        keysOwed: (await owedForOrder(db, order.id)).length > 0,
      }),
    );
    subject = confirmation.subject;
    result = await send(row.orgId, {
      to,
      subject: confirmation.subject,
      html: confirmation.html,
      text: confirmation.text,
      template,
      orderId: order.id,
    });
  } else {
    const delivery = await deliveryForOrder(db, order.id, tenantBaseUrl(row.slug));
    result = await sendDeliveryMail(
      {
        orgId: row.orgId,
        orderId: order.id,
        orderNumber: order.number,
        to,
        storeName: row.name,
        delivery: template === "licence_keys" ? { ...delivery, downloads: [] } : delivery,
        template,
        totalMinor: order.amountCents,
        currency: order.currency,
        supportEmail: row.contactEmail,
        siteId: order.siteId,
        lang: order.language ?? row.defaultLanguage,
      },
      send,
    );
  }
  if (result && (result.sent || !opts.retry)) await recordOutcome(order.id, subject, to, template, result, opts.by);
  return result;
}

/** Orders emailed while the merchant waits. The hourly job sends the rest, and any of these that fail. */
const OWED_KEYS_NOW = 20;

/** Emails the customers whose owed keys have just been given out (D97). Never throws. */
export async function sendOwedKeys(orderIds: number[]): Promise<void> {
  for (const orderId of orderIds.slice(0, OWED_KEYS_NOW)) {
    try {
      await sendCompletionTemplate(orderId, "licence_keys");
    } catch (e) {
      console.error("[email] owed licence keys failed", { orderId, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** The same timeline entries `orders.resendConfirmation` writes, attributed to Markii unless a person asked. */
async function recordOutcome(
  orderId: number,
  subject: string,
  to: string,
  template: string,
  result: SendResult,
  by?: SentBy,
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
    actorLabel: by?.label ?? "Checkout",
    invocationId: by?.invocationId ?? null,
  });
}
