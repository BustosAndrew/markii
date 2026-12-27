import "server-only";

import { formatMinor } from "@markii/renderer/money";
import { eq, like, sql } from "drizzle-orm";
import { recordUsage } from "../commerce/orders";
import type { ProductClass } from "../commerce/product-class";
import { db, orderEvents, orders, sites, usageRecords } from "../db";
import { reversalDue } from "./reversal";
import { stripeFetch } from "../http/outbound";

/**
 * Taking a sale back off the merchant's net sales when the money went back
 * without anyone recording it in Markii (`docs/PRICING.md` §4.1, §4.4).
 *
 * Two cases, and only two:
 *
 * - **A lost dispute.** The bank took the payment back, so it was never revenue.
 * - **A membership payment refunded in Stripe.** It has no order, so there is no
 *   refund a merchant could record here.
 *
 * An ordinary order refunded in Stripe's dashboard is *not* one of them: that is
 * flagged on the order for the merchant to record, because which lines came back
 * is theirs to say.
 *
 * Everything is worked out from the running total Stripe reports and compared with
 * what the ledger already holds, so a redelivered event writes nothing.
 */

const API = "https://api.stripe.com/v1";
/** Matches the version the webhook endpoints send; reasoning in `lib/billing/stripe-billing.ts`. */
const API_VERSION = "2026-07-29.dahlia";

export type ReversedCharge = {
  id?: string;
  payment_intent?: string | null;
  application_fee?: string | { id?: string } | null;
  amount?: number;
  amount_refunded?: number;
  currency?: string;
  disputed?: boolean;
};

/**
 * Reads from the merchant's account, where the charge lives. Null when Stripe has
 * no such object; any other failure throws, so Stripe delivers the event again.
 */
async function read<T>(account: string, path: string): Promise<T | null> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) throw new Error("Markii has no Stripe credentials configured.");
  const res = await stripeFetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${secret}`, "Stripe-Version": API_VERSION, "Stripe-Account": account },
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: string } };
  if (res.status === 404 || json.error?.code === "resource_missing") return null;
  if (!res.ok) throw new Error(`Stripe ${path.split("?")[0]}: ${json.error?.message ?? res.status}`);
  return json;
}

export function readCharge(account: string, chargeId: string): Promise<ReversedCharge | null> {
  return read<ReversedCharge>(account, `/charges/${encodeURIComponent(chargeId)}`);
}

/**
 * How much of a charge the customer's bank has taken back for good. A payment can
 * be disputed more than once, so this sums every lost dispute rather than trusting
 * the one an event happens to name. A dispute in another currency than the charge
 * is left out: there is no exchange rate here to compare them with.
 */
export async function lostToDisputes(account: string | undefined, charge: ReversedCharge): Promise<number> {
  if (!account || !charge.id || !charge.disputed) return 0;
  const list = await read<{ data?: { amount: number; currency: string; status: string }[] }>(
    account,
    `/disputes?${new URLSearchParams({ charge: charge.id, limit: "100" })}`,
  );
  return (list?.data ?? [])
    .filter((d) => d.status === "lost" && d.currency === charge.currency)
    .reduce((sum, d) => sum + d.amount, 0);
}

/** Records what a lost dispute, or a refunded membership payment, takes off net sales. */
export async function recordReversedSale(
  charge: ReversedCharge,
  source: { account: string | undefined; lostMinor: number; disputeId?: string },
): Promise<string | null> {
  const intentId = charge.payment_intent;
  if (!intentId || !source.account) return null;
  const [order] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.paymentReference, intentId))
    .limit(1);
  if (order) return source.disputeId ? reverseOrder(order.id, source.lostMinor, source.disputeId) : null;
  return reverseMembershipPayment(charge, intentId, { ...source, account: source.account });
}

async function reverseOrder(orderId: number, lostMinor: number, disputeId: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '8s'`);
    /** The lock a refund takes, so the two cannot each count the same money as theirs. */
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1).for("update");
    if (!order) return null;
    const [site] = order.siteId
      ? await tx.select({ orgId: sites.orgId }).from(sites).where(eq(sites.id, order.siteId)).limit(1)
      : [];
    const ledger = await tx.select().from(usageRecords).where(eq(usageRecords.orderId, orderId));
    const sale = ledger.find((r) => r.type === "sale");
    const orgId = site?.orgId ?? sale?.orgId;
    if (!orgId || !sale) return null;

    const sum = (cls: ProductClass, lost: boolean) =>
      ledger
        .filter((r) => (r.productClass ?? "physical") === cls && (r.type === "chargeback_lost") === lost)
        .reduce((n, r) => n + r.amountMinor, 0);

    let taken = 0;
    for (const cls of ["physical", "digital"] as const) {
      const due = reversalDue({
        /** After recorded refunds, on both sides: a dispute can only take what was left. */
        netMinor: sum(cls, false),
        paidMinor: order.amountCents - order.refundedMinor,
        returnedMinor: lostMinor,
      });
      const amount = due + sum(cls, true);
      if (amount <= 0) continue;
      taken += amount;
      await recordUsage(tx, {
        orgId,
        siteId: order.siteId,
        orderId,
        type: "chargeback_lost",
        amountMinor: -amount,
        currency: order.currency,
        productClass: cls,
        fxRate: sale.fxRate,
        /** Read from the sale, so a test sale's reversal never touches a real threshold. */
        environment: sale.environment,
        dedupeKey: `chargeback_lost:${disputeId}:${cls}`,
      });
    }
    if (taken === 0) return null;

    await tx.insert(orderEvents).values({
      orderId,
      type: "note",
      message:
        `The customer disputed this payment and their bank returned ${formatMinor(lostMinor, order.currency)} ` +
        "to them. That money no longer counts towards your sales threshold, and any Markii sales fee " +
        "on it comes back to you. Stock, downloads and memberships from this order were not changed.",
      data: { source: "stripe_webhook", disputeId, lostMinor, netSalesReversedMinor: taken },
      visibility: "internal",
      actorType: "system",
    });
    return `Took ${taken} ${order.currency} off net sales for order ${orderId}.`;
  });
}

/** The invoice a membership payment settled, or null for a payment that was not for one. */
export async function invoiceForPayment(account: string, intentId: string): Promise<string | null> {
  const payments = await read<{ data?: { invoice?: string | { id?: string } }[] }>(
    account,
    `/invoice_payments?${new URLSearchParams({
      "payment[type]": "payment_intent",
      "payment[payment_intent]": intentId,
    })}`,
  );
  const invoice = payments?.data?.[0]?.invoice;
  return (typeof invoice === "string" ? invoice : invoice?.id) ?? null;
}

async function reverseMembershipPayment(
  charge: ReversedCharge,
  intentId: string,
  source: { account: string; lostMinor: number; disputeId?: string },
): Promise<string | null> {
  const invoiceId = await invoiceForPayment(source.account, intentId);
  if (!invoiceId) return null;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${invoiceId}))`);
    const [sale] = await tx
      .select()
      .from(usageRecords)
      .where(eq(usageRecords.dedupeKey, `renewal:${invoiceId}`))
      .limit(1);
    if (!sale) return null;
    const [recorded] = await tx
      .select({ total: sql<string>`coalesce(sum(-${usageRecords.amountMinor}), 0)` })
      .from(usageRecords)
      .where(like(usageRecords.dedupeKey, `renewal_reversed:${invoiceId}:%`));

    const due = reversalDue({
      netMinor: sale.amountMinor,
      paidMinor: charge.amount ?? 0,
      returnedMinor: (charge.amount_refunded ?? 0) + source.lostMinor,
    });
    const amount = due - Number(recorded?.total ?? 0);
    if (amount <= 0) return null;
    await recordUsage(tx, {
      orgId: sale.orgId,
      siteId: sale.siteId,
      orderId: null,
      type: source.disputeId ? "chargeback_lost" : "refund",
      amountMinor: -amount,
      currency: sale.currency,
      productClass: sale.productClass ?? "digital",
      fxRate: sale.fxRate,
      environment: sale.environment,
      dedupeKey: `renewal_reversed:${invoiceId}:${due}`,
    });
    return `Took ${amount} ${sale.currency} off net sales for membership invoice ${invoiceId}.`;
  });
}
