import "server-only";

import { formatMinor } from "@markii/renderer/money";
import { and, eq, sql } from "drizzle-orm";
import { db, orderEvents, orders, organizations, refunds, sites, type Order } from "../db";
import { sendPlatformMail } from "../email";
import { refundAlert, type RefundAlert } from "../email/templates/refund-alert";
import { consumeRateLimit } from "../rate-limit-store";

/**
 * Refunds the merchant has to act on (§18.7, D84): one made in Stripe that Markii
 * has no record of, and one Stripe could not deliver. Each goes on the order's
 * timeline and to the merchant's inbox, once.
 *
 * **It flags and never fabricates.** A refund row needs to know which lines came
 * back and whether to restock them, which a Stripe charge does not carry and
 * `computeRefund` refuses to guess (D36).
 */

/** The shared platform stream also carries everyone's sign-in codes. */
const ALERT_LIMIT = { limit: 50, windowMs: 24 * 60 * 60_000 };
const TEMPLATE = "refund_alert";

type Send = typeof sendPlatformMail;
type Outcome = { changed?: boolean; detail: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** `key` names what happened, so a redelivered event neither repeats the note nor the email. */
type Alert = Pick<RefundAlert, "kind" | "amountMinor" | "currency" | "reason" | "livemode"> & {
  key: string;
  note: string;
  data: Record<string, unknown>;
};

const already = async (tx: Tx | typeof db, orderId: number, type: "note" | "email_sent", key: string) =>
  (
    await tx
      .select({ id: orderEvents.id })
      .from(orderEvents)
      .where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.type, type), sql`${orderEvents.data} ->> 'refundAlert' = ${key}`))
      .limit(1)
  ).length > 0;

async function noteOnce(tx: Tx, orderId: number, alert: Alert): Promise<void> {
  if (await already(tx, orderId, "note", alert.key)) return;
  await tx.insert(orderEvents).values({
    orderId,
    type: "note",
    message: alert.note,
    data: { source: "stripe_webhook", refundAlert: alert.key, ...alert.data },
    visibility: "internal",
    actorType: "system",
    actorLabel: "Stripe",
  });
}

export type RefundedCharge = {
  id?: string;
  payment_intent?: string | { id?: string } | null;
  amount_refunded?: number;
  currency?: string;
};

/** `charge.refunded`: reconciles to nothing for Markii's own refunds, which are recorded already. */
export async function recordOutsideRefund(
  charge: RefundedCharge,
  opts: { livemode: boolean },
  send: Send = sendPlatformMail,
): Promise<Outcome> {
  const intent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intent) return { changed: false, detail: "Charge carries no PaymentIntent; no order to match." };
  const refundedAtStripe = charge.amount_refunded ?? 0;

  const found = await db.transaction(async (tx) => {
    /**
     * Bounded, because Markii's own refund holds the lock below across a call to
     * Stripe, and Stripe's delivery times out around 30 seconds. Failing fast
     * marks the event `failed`, and the retry arrives when the lock is long gone.
     */
    await tx.execute(sql`set local lock_timeout = '8s'`);

    /**
     * **`for update` is what makes this race-free.** Markii's own refund path
     * calls Stripe while holding this exact lock and commits straight after, so
     * the event can arrive before the refund row exists. Reading without the lock
     * would report the platform's own refund as one issued behind its back.
     */
    const [order] = await tx.select().from(orders).where(eq(orders.paymentReference, intent)).limit(1).for("update");
    if (!order) return `No order for PaymentIntent ${intent}.`;
    if (refundedAtStripe <= order.refundedMinor) {
      return `Stripe reports ${refundedAtStripe} refunded on order ${order.id}; Markii already has ${order.refundedMinor}. Nothing to reconcile.`;
    }

    const currency = (charge.currency ?? order.currency).toUpperCase();
    const amountMinor = refundedAtStripe - order.refundedMinor;
    const alert: Alert = {
      kind: "outside",
      key: `outside:${refundedAtStripe}`,
      amountMinor,
      currency,
      reason: null,
      livemode: opts.livemode,
      note:
        `${formatMinor(amountMinor, currency)} was refunded in Stripe and is not recorded here. Record it on this ` +
        "order so its stock, the customer's downloads and your sales totals match the money.",
      data: {
        chargeId: charge.id ?? null,
        paymentIntentId: intent,
        amountRefundedAtStripe: refundedAtStripe,
        amountRefundedInMarkii: order.refundedMinor,
        unrecordedMinor: amountMinor,
        currency,
      },
    };
    await noteOnce(tx, order.id, alert);
    return { order, alert };
  });

  if (typeof found === "string") return { changed: false, detail: found };
  await tellMerchant(found.order, found.alert, send);
  return { detail: `Flagged ${found.alert.amountMinor} ${found.alert.currency} refunded outside Markii on order ${found.order.id}.` };
}

export type RefundUpdate = { id?: string; status?: string; failure_reason?: string | null };

/**
 * `charge.refund.updated`: one Markii recorded while Stripe still called it
 * `pending`, and that never reached the customer.
 *
 * **It does not reverse the refund row.** That would re-take stock, re-meter the
 * sale and reinstate access, which `orders.refund` declines to automate.
 */
export async function recordFailedRefund(
  refund: RefundUpdate,
  opts: { livemode: boolean },
  send: Send = sendPlatformMail,
): Promise<Outcome> {
  const { id, status } = refund;
  if (!id) return { changed: false, detail: "Event carried no refund id." };
  if (status !== "failed" && status !== "canceled") {
    return { changed: false, detail: `Refund ${id} is "${status}"; nothing wrong.` };
  }
  const [row] = await db
    .select({ refund: refunds, order: orders })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .where(eq(refunds.processorReference, id))
    .limit(1);
  if (!row) return { changed: false, detail: `No Markii refund recorded against ${id}.` };

  const { order } = row;
  const { amountMinor, currency } = row.refund;
  const reason = refund.failure_reason && refund.failure_reason !== "unknown" ? refund.failure_reason.replace(/_/g, " ") : null;
  const alert: Alert = {
    kind: "failed",
    key: `failed:${id}`,
    amountMinor,
    currency,
    reason,
    livemode: opts.livemode,
    note:
      `The ${formatMinor(amountMinor, currency)} refund did not reach the customer` +
      `${reason ? ` (Stripe's reason: ${reason})` : ""}. Stripe puts the money back in your balance, so arrange another ` +
      "way to pay them. The refund is still recorded here: any stock it returned and access it ended stay that way.",
    data: { refundId: row.refund.id, processorRefundId: id, status, failureReason: refund.failure_reason ?? null },
  };
  await db.transaction(async (tx) => {
    await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, order.id)).for("update");
    await noteOnce(tx, order.id, alert);
  });
  await tellMerchant(order, alert, send);
  return { detail: `Flagged failed Stripe refund ${id} on order ${order.id}.` };
}

/** **A send that fails is thrown**, so Stripe delivers the event again and only the email is retried. */
async function tellMerchant(order: Order, alert: Alert, send: Send): Promise<void> {
  if (!order.siteId || (await already(db, order.id, "email_sent", alert.key))) return;
  const [store] = await db
    .select({ name: sites.name, orgId: sites.orgId, to: organizations.billingEmail })
    .from(sites)
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(eq(sites.id, order.siteId))
    .limit(1);
  if (!store?.to) return;
  const { to } = store;

  const record = (sent: boolean, message: string) =>
    db.insert(orderEvents).values({
      orderId: order.id,
      type: sent ? "email_sent" : "email_failed",
      message,
      data: { to, template: TEMPLATE, refundAlert: alert.key },
      visibility: "internal",
      actorType: "system",
      actorLabel: "Stripe",
    });

  const budget = await consumeRateLimit(`refund-alert:org:${store.orgId}`, ALERT_LIMIT);
  if (!budget.allowed) {
    await record(false, `Did not email you about this refund: you already had ${ALERT_LIMIT.limit} of these emails today.`);
    return;
  }
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const { kind, amountMinor, currency, reason, livemode } = alert;
  const mail = await send({
    to,
    ...refundAlert({
      kind,
      amountMinor,
      currency,
      reason,
      livemode,
      storeName: store.name,
      orderNumber: order.number,
      orderUrl: `${base}/dashboard/orders/${order.id}`,
    }),
  });
  if (mail.sent) {
    await record(true, `Told you about this refund at ${to}.`);
  } else if (mail.provider !== "none") {
    // "none" is a deployment with no platform mail at all: trying again cannot help.
    throw new Error(`The refund on order ${order.id} is noted, but its email to the merchant was not sent: ${mail.reason}`);
  }
}
