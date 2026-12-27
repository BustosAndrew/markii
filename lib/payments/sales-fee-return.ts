import "server-only";

import { and, eq, like, sql } from "drizzle-orm";
import { allocate } from "../commerce/allocation";
import { recordUsage } from "../commerce/orders";
import { db, orders, sites, usageRecords } from "../db";
import type { ReversedCharge } from "./reversed-sales";
import { stripeFetch } from "../http/outbound";

/**
 * Giving Markii's sales fee back when a sale is refunded, or lost to a dispute (D59).
 *
 * A refund Markii issues already returns its share of the fee
 * (`refund_application_fee`, `stripe-refunds.ts`). A refund the merchant makes in
 * their own Stripe dashboard does not — Stripe leaves the fee with the platform —
 * so the `charge.refunded` event settles both: it works out what the fee should be
 * after this refund, returns whatever is still owed, and records it. Stripe's own
 * figures decide, never Markii's order row, so a merchant cannot be left paying a
 * fee on money they gave back, nor get one back for a refund that never happened.
 *
 * A lost dispute is the same: Stripe keeps the fee with the platform whatever the
 * outcome, so `charge.dispute.closed` comes through here too.
 *
 * The fee lives on **Markii's platform account**, so these calls carry no
 * `Stripe-Account`.
 */

const FEES = "https://api.stripe.com/v1/application_fees";
/** Matches the version the webhook endpoints send; reasoning in `lib/billing/stripe-billing.ts`. */
const API_VERSION = "2026-07-29.dahlia";

/**
 * How much of a fee is due back in total once `refundedMinor` of a charge has
 * been returned. Rounded down, where Stripe rounds its own proportional return to
 * the nearest, so this never asks for a second, one-cent return after one of
 * Stripe's.
 */
export function feeDueBack(feeMinor: number, chargeMinor: number, refundedMinor: number): number {
  if (chargeMinor <= 0) return 0;
  return Math.floor((feeMinor * Math.min(refundedMinor, chargeMinor)) / chargeMinor);
}

async function call<T>(path: string, init: { body?: URLSearchParams; idempotencyKey?: string } = {}): Promise<T | null> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) throw new Error("Markii has no Stripe credentials configured.");
  const res = await stripeFetch(`${FEES}/${path}`, {
    method: init.body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${secret}`,
      "Stripe-Version": API_VERSION,
      ...(init.body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
    },
    body: init.body?.toString(),
  });
  /** A fee another deployment on this Stripe account took. Not ours to return. */
  if (res.status === 404) return null;
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe sales fee: ${json.error?.message ?? res.status}`);
  return json;
}

/**
 * Returns what this refund or lost dispute makes due and records it on the usage ledger.
 *
 * Throws when Stripe cannot be reached: the webhook then answers an error, and
 * Stripe delivers the event again rather than the merchant's fee being forgotten.
 */
export async function returnSalesFee(
  charge: ReversedCharge,
  source: { orgId: string | null; livemode: boolean; lostMinor: number },
): Promise<string | null> {
  const feeId = typeof charge.application_fee === "string" ? charge.application_fee : charge.application_fee?.id;
  const goneBack = (charge.amount_refunded ?? 0) + source.lostMinor;
  if (!feeId || !charge.amount || !goneBack) return null;

  const fee = await call<{ amount: number; amount_refunded: number }>(encodeURIComponent(feeId));
  if (!fee) return null;

  const due = feeDueBack(fee.amount, charge.amount, goneBack);
  if (due > fee.amount_refunded) {
    await call(`${encodeURIComponent(feeId)}/refunds`, {
      body: new URLSearchParams({ amount: String(due - fee.amount_refunded) }),
      /** The running total, so a redelivered event cannot return it twice. */
      idempotencyKey: `markii_fee_return_${feeId}_${due}`,
    });
  }
  const returnedMinor = Math.max(due, fee.amount_refunded);
  if (returnedMinor === 0) return null;

  await db.transaction(async (tx) => {
    /** One event at a time per fee: each records the difference from what is already on the ledger. */
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${feeId}))`);

    const [recorded] = await tx
      .select({ total: sql<string>`coalesce(sum(-${usageRecords.feeMinor}), 0)` })
      .from(usageRecords)
      .where(like(usageRecords.dedupeKey, `fee_return:${feeId}:%`));
    const delta = returnedMinor - Number(recorded?.total ?? 0);
    if (delta <= 0) return;

    const [order] = charge.payment_intent
      ? await tx
          .select({ id: orders.id, siteId: orders.siteId, orgId: sites.orgId, currency: orders.currency })
          .from(orders)
          .innerJoin(sites, eq(sites.id, orders.siteId))
          .where(eq(orders.paymentReference, charge.payment_intent))
          .limit(1)
      : [];
    const orgId = order?.orgId ?? source.orgId;
    if (!orgId) return;

    const sales = order
      ? await tx
          .select({
            productClass: usageRecords.productClass,
            feeMinor: usageRecords.feeMinor,
            environment: usageRecords.environment,
            fxRate: usageRecords.fxRate,
          })
          .from(usageRecords)
          .where(and(eq(usageRecords.orderId, order.id), eq(usageRecords.type, "sale")))
      : [];
    const taken = (cls: "physical" | "digital") =>
      sales.filter((s) => s.productClass === cls).reduce((n, s) => n + (s.feeMinor ?? 0), 0);
    const weights = [taken("physical"), taken("digital")];
    /** With no order behind it this was a membership payment, and a membership is digital. */
    const [physical, digital] = weights[0] + weights[1] > 0 ? allocate(delta, weights) : [0, delta];

    for (const [productClass, amount] of [["physical", physical], ["digital", digital]] as const) {
      if (amount === 0) continue;
      await recordUsage(tx, {
        orgId,
        siteId: order?.siteId ?? null,
        orderId: order?.id ?? null,
        type: "refund",
        /** The sale's own reversal is metered by the refund itself; this row is only the fee. */
        amountMinor: 0,
        currency: order?.currency ?? (charge.currency ?? "usd").toUpperCase(),
        productClass,
        feeMinor: -amount,
        /** A membership payment has no order to find its sale by, so its fee goes back at today's rate. */
        fxRate: sales[0]?.fxRate,
        environment: sales[0]?.environment ?? (source.livemode ? "production" : "test"),
        dedupeKey: `fee_return:${feeId}:${returnedMinor}:${productClass}`,
      });
    }
  });
  return `Markii's sales fee on this payment: ${returnedMinor} of ${fee.amount} returned.`;
}
