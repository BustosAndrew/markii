import "server-only";

import { formatMinor } from "@markii/renderer/money";
import { and, eq, isNull, or, type SQL } from "drizzle-orm";
import { db, disputes, orderEvents, orders, organizations, sites, usageRecords, type Dispute } from "../db";
import { notFound } from "../api";
import { sendPlatformMail } from "../email";
import { disputeNotice } from "../email/templates";
import { getIntegration } from "../integrations";
import { consumeRateLimit } from "../rate-limit-store";
import { currentStoreScope } from "../store-scope";
import { siteScope } from "../tenancy";
import { deadlineWords, disputeIsOver, disputeReason, disputeState, isAppeal, isInquiry, replyBlock } from "./dispute-state";
import { invoiceForPayment } from "./reversed-sales";

/**
 * Customers' disputes, shown on the order and emailed to the merchant (§20, D76).
 *
 * The bank gives a merchant days to reply, and silence loses the money. Stripe
 * holds the dispute; this copies what is needed to say that there is one, why, and
 * by when. The reply is `./stripe-disputes` (D165).
 *
 * **It moves no money and changes no order.** A lost dispute coming off net sales
 * is `./reversed-sales`.
 */

/** The shared platform stream also carries everyone's sign-in codes. */
const NOTICE_LIMIT = { limit: 50, windowMs: 24 * 60 * 60_000 };

export type StripeDispute = {
  id?: string;
  status?: string;
  reason?: string;
  amount?: number;
  currency?: string;
  created?: number;
  payment_intent?: string | { id?: string } | null;
  evidence_details?: { due_by?: number | null; submission_count?: number } | null;
};

/**
 * The org's disputes the caller may see. One whose store was deleted belongs to no
 * store, so only someone who can reach every store sees it.
 */
export function ownDisputes(orgId: string): SQL {
  const org = eq(disputes.orgId, orgId);
  return currentStoreScope() === "all" ? org : and(org, siteScope(orgId, disputes.siteId))!;
}

type Source = { account: string; eventAt: Date; livemode: boolean };
type Outcome = { changed: boolean; detail: string };

/** What was paid for: an order, or a membership payment, which has none. */
async function findSale(account: string, paymentIntentId: string) {
  const [order] = await db
    .select({ orderId: orders.id, siteId: orders.siteId, orgId: sites.orgId })
    .from(orders)
    .leftJoin(sites, eq(sites.id, orders.siteId))
    .where(
      and(
        eq(orders.paymentReference, paymentIntentId),
        or(isNull(orders.stripeAccountId), eq(orders.stripeAccountId, account)),
      ),
    )
    .limit(1);

  let ledger;
  if (order) {
    if (order.orgId) return { ...order, orgId: order.orgId };
    /** Its store was deleted. The money can still be taken back, so the merchant must still hear. */
    ledger = eq(usageRecords.orderId, order.orderId);
  } else {
    const invoiceId = await invoiceForPayment(account, paymentIntentId);
    if (!invoiceId) return null;
    ledger = eq(usageRecords.dedupeKey, `renewal:${invoiceId}`);
  }
  const [sale] = await db
    .select({ orgId: usageRecords.orgId, siteId: usageRecords.siteId })
    .from(usageRecords)
    .where(ledger)
    .limit(1);
  return sale ? { orderId: order?.orderId ?? null, ...sale } : null;
}

export async function recordDispute(
  dispute: StripeDispute,
  source: Source,
  send: typeof sendPlatformMail = sendPlatformMail,
): Promise<Outcome> {
  const { id, status } = dispute;
  const paymentIntentId =
    typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
  if (!id || !status || !paymentIntentId) {
    return { changed: false, detail: "Event carried no dispute id, status or payment." };
  }

  const [known] = await db.select({ id: disputes.id }).from(disputes).where(eq(disputes.id, id)).limit(1);
  const sale = known ? null : await findSale(source.account, paymentIntentId);
  if (!known && !sale) {
    return { changed: false, detail: `Dispute ${id} is about ${paymentIntentId}, which was not sold through Markii.` };
  }

  const dueBy = dispute.evidence_details?.due_by;
  const facts = {
    status,
    reason: dispute.reason ?? "general",
    amountMinor: dispute.amount ?? 0,
    currency: (dispute.currency ?? "usd").toUpperCase(),
    evidenceDueAt: dueBy ? new Date(dueBy * 1000) : null,
    lastEventAt: source.eventAt,
    ...(dispute.evidence_details?.submission_count === undefined ? {} : { replied: dispute.evidence_details.submission_count > 0 }),
  };

  const { row, changed, notify } = await db.transaction(async (tx) => {
    let isNew = false;
    if (sale) {
      const added = await tx
        .insert(disputes)
        .values({
          id,
          ...sale,
          ...facts,
          stripeAccountId: source.account,
          paymentReference: paymentIntentId,
          livemode: source.livemode,
          openedAt: dispute.created ? new Date(dispute.created * 1000) : source.eventAt,
        })
        .onConflictDoNothing()
        .returning({ id: disputes.id });
      isNew = added.length > 0;
    }
    const [before] = await tx.select().from(disputes).where(eq(disputes.id, id)).limit(1).for("update");

    /** Stripe does not promise order, and its times are whole seconds: an ending is never undone by its own second. */
    const older =
      source.eventAt < before.lastEventAt ||
      (source.eventAt.getTime() === before.lastEventAt.getTime() &&
        disputeIsOver(before.status) &&
        !disputeIsOver(status));
    if (older) return { row: before, changed: false, notify: false };

    const moved = isNew || before.status !== status;
    /** Once per stage: a question that becomes a chargeback has a new deadline, and now the money is gone. */
    const notify = disputeState(status) === "needs_reply" && before.notifiedStatus !== status;
    const [row] = await tx
      .update(disputes)
      .set({ ...facts, ...(notify ? { notifiedStatus: status } : {}), updatedAt: new Date() })
      .where(eq(disputes.id, id))
      .returning();

    const message = moved ? timelineWords(row) : null;
    if (message && row.orderId) {
      await tx.insert(orderEvents).values({
        orderId: row.orderId,
        type: "note",
        message,
        data: { source: "stripe_webhook", dispute: id, status },
        visibility: "internal",
        actorType: "system",
        actorLabel: "Stripe",
      });
    }
    return { row, changed: moved, notify };
  });

  if (notify) await tellMerchant(row, send);
  return {
    changed: changed || notify,
    detail: `Dispute ${id} is "${row.status}"${row.orderId ? ` on order ${row.orderId}` : ""}${notify ? "; the merchant was told" : ""}.`,
  };
}

/** Null for a lost one: `./reversed-sales` writes that entry, with what it did to the merchant's sales. */
function timelineWords(d: Dispute): string | null {
  const amount = formatMinor(d.amountMinor, d.currency);
  const why = disputeReason(d.reason);
  const by = d.evidenceDueAt ? ` Reply by ${deadlineWords(d.evidenceDueAt)}.` : "";
  switch (disputeState(d.status)) {
    case "needs_reply":
      if (isAppeal(d.status)) {
        return `The bank turned down your reply to the dispute.${d.evidenceDueAt ? ` You can appeal in Stripe until ${deadlineWords(d.evidenceDueAt)}.` : ""}`;
      }
      return isInquiry(d.status)
        ? `The customer's bank asked about ${amount} of this payment.${why ? ` ${why}` : ""}${by}`
        : `The customer disputed ${amount} of this payment.${why ? ` ${why}` : ""}${by}`;
    case "waiting":
      return "Your reply to the dispute was sent. The bank is deciding.";
    case "won":
      return `You won the dispute. ${amount} stays yours.`;
    case "closed":
      return d.status === "prevented"
        ? "The dispute was settled before it became a chargeback."
        : "The bank closed its question about this payment without taking any money.";
    case "lost":
      return null;
    default:
      return `The customer disputed ${amount} of this payment.${why ? ` ${why}` : ""}`;
  }
}

/** The payment at Stripe: in the merchant's own, or in the Stripe screens on our Payments page if we opened the account. */
export function replyPlace(
  d: Pick<Dispute, "stripeAccountId" | "paymentReference" | "livemode">,
  managedAccountId: string | null | undefined,
): { inMarkii: boolean; url: string } {
  return d.stripeAccountId === managedAccountId
    ? { inMarkii: true, url: "/dashboard/payments" }
    : {
        inMarkii: false,
        url: `https://dashboard.stripe.com/${d.stripeAccountId}/${d.livemode ? "" : "test/"}payments/${d.paymentReference}`,
      };
}

export function serializeDispute(d: Dispute, managedAccountId: string | null | undefined) {
  const state = disputeState(d.status);
  return {
    id: d.id,
    state,
    inquiry: isInquiry(d.status),
    appeal: isAppeal(d.status),
    reason: disputeReason(d.reason),
    amountMinor: d.amountMinor,
    currency: d.currency,
    /** Null when there is nothing to reply to, or the bank takes no reply. */
    replyBy: state === "needs_reply" ? (d.evidenceDueAt?.toISOString() ?? null) : null,
    /** Whether the reply can be sent from its page in Markii (D165). */
    canReply: replyBlock(d) === null,
    reply: replyPlace(d, managedAccountId),
    livemode: d.livemode,
    openedAt: d.openedAt.toISOString(),
  };
}

type Found = { dispute: Dispute; siteName: string | null; email: string | null; orderNumber: number | null };

export async function findDispute(orgId: string, id: string): Promise<Found> {
  const [row] = await db
    .select({ dispute: disputes, siteName: sites.name, email: orders.email, orderNumber: orders.number })
    .from(disputes)
    .leftJoin(sites, eq(sites.id, disputes.siteId))
    .leftJoin(orders, eq(orders.id, disputes.orderId))
    .where(and(eq(disputes.id, id), ownDisputes(orgId)))
    .limit(1);
  if (!row) throw notFound("Dispute");
  return row;
}

export function listedDispute({ dispute, siteName, email, orderNumber }: Found, managedAccountId: string | null | undefined) {
  return {
    ...serializeDispute(dispute, managedAccountId),
    /** Null for a membership payment, which has no order, and for an order whose store was deleted. */
    orderId: dispute.siteId === null ? null : dispute.orderId,
    /** What people call it (D167). `orderId` is what opens it. */
    orderNumber: dispute.siteId === null ? null : orderNumber,
    membership: dispute.orderId === null,
    store: dispute.siteId === null ? null : { id: dispute.siteId, name: siteName ?? "" },
    /** Null for a membership payment, and once the customer was erased. */
    email,
  };
}

/**
 * One email per stage. **A send that fails is thrown**, after giving the claim
 * back, so Stripe delivers the event again and the email gets another try: this
 * is the one notice whose loss costs the merchant the sale.
 */
async function tellMerchant(d: Dispute, send: typeof sendPlatformMail): Promise<void> {
  const [org] = await db
    .select({ to: organizations.billingEmail })
    .from(organizations)
    .where(eq(organizations.id, d.orgId))
    .limit(1);
  if (!org?.to) return;
  const { to } = org;
  const [site] = d.siteId
    ? await db.select({ name: sites.name }).from(sites).where(eq(sites.id, d.siteId)).limit(1)
    : [];
  const [order] = d.orderId ? await db.select({ number: orders.number }).from(orders).where(eq(orders.id, d.orderId)).limit(1) : [];

  const note = async (sent: boolean, message: string) => {
    if (!d.orderId) return;
    await db.insert(orderEvents).values({
      orderId: d.orderId,
      type: sent ? "email_sent" : "email_failed",
      message,
      data: { to, template: "dispute", dispute: d.id },
      visibility: "internal",
      actorType: "system",
      actorLabel: "Stripe",
    });
  };

  const budget = await consumeRateLimit(`dispute-notice:org:${d.orgId}`, NOTICE_LIMIT);
  if (!budget.allowed) {
    await note(false, `Did not email you about this dispute: you already had ${NOTICE_LIMIT.limit} of these emails today.`);
    return;
  }

  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const place = replyPlace(d, (await getIntegration(d.orgId, "stripe"))?.config.managedAccountId);
  const here = replyBlock(d) === null;
  const mail = await send({
    to,
    ...disputeNotice({
      storeName: site?.name ?? null,
      orderNumber: order?.number ?? null,
      amountMinor: d.amountMinor,
      currency: d.currency,
      status: d.status,
      reason: disputeReason(d.reason),
      replyBy: d.evidenceDueAt,
      livemode: d.livemode,
      button: here ? "Reply to the dispute" : place.inMarkii ? "Open your Stripe account in Markii" : "Open in Stripe",
      replyUrl: here ? `${base}/dashboard/orders/disputes/${d.id}` : place.inMarkii ? `${base}${place.url}` : place.url,
      orderUrl: d.orderId && d.siteId ? `${base}/dashboard/orders/${d.orderId}` : null,
    }),
  });
  if (mail.sent) return note(true, `Told you about this dispute at ${to}.`);
  /** A deployment with no platform mail at all (self-hosted, local): trying again cannot help. */
  if (mail.provider === "none") return;

  await db.update(disputes).set({ notifiedStatus: null }).where(eq(disputes.id, d.id));
  throw new Error(`Dispute ${d.id} is recorded, but its email to the merchant was not sent: ${mail.reason}`);
}
