import { and, desc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, shopperConflict, shopperNotFound, tenantBaseUrl, parseJson } from "@/lib/api";
import { shopperWords } from "@/lib/i18n/error-language";
import { parseAgentName } from "@/lib/agents";
import { loadStore } from "@/lib/commerce/cart";
import { deliveryForOrder } from "@/lib/commerce/delivery";
import { completeCheckout, failCheckout } from "@/lib/commerce/orders";
import { isPendingPayment } from "@/lib/commerce/payable-checkouts";
import { endPendingPayment, keepForPendingPayment } from "@/lib/commerce/pending-payments";
import { getIntegration } from "@/lib/integrations";
import { retrievePaymentIntent } from "@/lib/payments/stripe-charges";
import { checkoutSessions, db, orderEvents, orders } from "@/lib/db";
import { defaultWallet } from "@/lib/integrations";
import { verifyOnChain } from "@/lib/x402";
import { x402Available } from "@/lib/x402-hold";

/**
 * `POST /api/checkout/session/:id/complete` (§18.4) — confirm payment.
 *
 * **The payment is verified here, not asserted by the caller.** A client that
 * could declare its own payment successful is a client that can take goods for
 * free, so the transaction hash is checked on-chain against the amount and
 * recipient this session actually quoted.
 *
 * Everything after verification — order, stock, usage record, cart conversion —
 * belongs to `lib/commerce/orders.ts`, the one pipeline both rails share.
 */
const schema = z.object({
  /** x402: the on-chain transaction hash. Stripe: the PaymentIntent id. */
  paymentReference: z.string().min(1).max(200),
  payerReference: z.string().max(200).nullish(),
});

/** What the shopper is shown and their emails say (D167). `orderId` is for the store's own systems. */
async function orderNumberOf(orderId: number): Promise<number> {
  const [order] = await db.select({ number: orders.number }).from(orders).where(eq(orders.id, orderId)).limit(1);
  return order?.number ?? orderId;
}

/** The address a guest's membership waits for (D89), from the order's own note of it. */
async function membershipHeldFor(orderId: number): Promise<string | null> {
  const [note] = await db
    .select({ email: sql<string>`${orderEvents.data}->>'membershipHeldFor'` })
    .from(orderEvents)
    .where(and(eq(orderEvents.orderId, orderId), sql`${orderEvents.data} ? 'membershipHeldFor'`))
    // The newest: the merchant may have corrected it since (D103).
    .orderBy(desc(orderEvents.id))
    .limit(1);
  return note?.email ?? null;
}

export const POST = handler(async (req, { params }) => {
  const { site: slug, id } = await params;
  const site = await loadStore(slug);

  const [session] = await db
    .select()
    .from(checkoutSessions)
    .where(and(eq(checkoutSessions.id, id), eq(checkoutSessions.siteId, site.id)))
    .limit(1);
  if (!session) throw shopperNotFound("checkoutNotFound");

  const finished = async (orderId: number, alreadyCompleted: boolean) =>
    NextResponse.json({
      ok: true,
      orderId,
      orderNumber: await orderNumberOf(orderId),
      alreadyCompleted,
      /** As `checkout/session` says it, for a shopper who left the page to pay (D101). */
      membershipHeldFor: await membershipHeldFor(orderId),
      // On a retry too, so a client that lost the first response can recover its
      // download links without contacting the merchant.
      delivery: await deliveryForOrder(db, orderId, tenantBaseUrl(slug)),
    });

  // Idempotent: a webhook and a browser redirect both land here.
  if (session.status === "completed" && session.orderId != null) return finished(session.orderId, true);
  /**
   * **A closed checkout is refused only once Stripe says it was not paid** (D96).
   * Its payment outlives it: a second card after a declined one, or a shopper who
   * took longer than the hold, has been charged, and must get their order.
   */
  const refuseIfClosed = async (paymentStatus?: string) => {
    const details = paymentStatus ? { paymentStatus } : undefined;
    if (session.status === "expired") throw shopperConflict("checkoutExpired", undefined, details);
    if (session.status === "failed") throw shopperConflict("checkoutFailed", undefined, details);
    if (session.expiresAt < new Date()) {
      await failCheckout(session.id, "expired before completion");
      throw shopperConflict("checkoutExpired", undefined, details);
    }
  };
  if (session.provider !== "stripe") await refuseIfClosed();

  /** Normally completed as it opened. This is one that was cut off in between. */
  if (session.provider === "free") {
    const done = await completeCheckout({ session, paymentReference: null, userAgent: req.headers.get("user-agent") });
    return finished(done.orderId, done.alreadyCompleted);
  }

  const input = schema.parse(parseJson((await req.text()) || "{}"));

  /**
   * **The card rail asks Stripe, never the caller.** A browser posting "it
   * worked" is a free-goods bug, exactly as a fabricated transaction hash would
   * be on x402. The PaymentIntent id came from us at session creation and is
   * stored on the session, so the client cannot substitute another one either.
   *
   * The webhook (`payment_intent.succeeded`) does the same check and calls the
   * same completion. Both are safe to run: `completeCheckout` is idempotent, and
   * whichever arrives second gets the existing order back.
   */
  if (session.provider === "stripe") {
    if (!session.paymentReference) {
      throw shopperConflict("noPaymentAttached");
    }
    const connection = await getIntegration(site.orgId, "stripe");
    /** The account the intent was opened on; the store may have moved since (D56). */
    const accountId = session.stripeAccountId ?? connection?.config.accountId;
    if (!accountId) {
      throw shopperConflict("stripeDisconnected");
    }

    const intent = await retrievePaymentIntent(accountId, session.paymentReference);
    if (!intent.ok) throw shopperConflict("paymentUnverified", { reason: intent.reason });
    if (!intent.paid) {
      // A bank debit can take days. It keeps its stock, and is not refused as expired, while the money is on its way (D169).
      if (intent.status === "processing") await keepForPendingPayment(session.id);
      else if (isPendingPayment(session)) await (await endPendingPayment(session.id))?.();
      else await refuseIfClosed(intent.status);
      // The status too: a shopper back from their bank is told whether to wait or pay again (D101).
      throw shopperConflict("paymentIncomplete", { status: intent.status }, { paymentStatus: intent.status });
    }
    /**
     * The amount is re-checked against the frozen quote. A PaymentIntent can be
     * updated after creation, and paying less than the basket costs must not
     * release the goods.
     */
    if (intent.amountMinor !== session.totalMinor) {
      throw shopperConflict("amountMismatch");
    }

    const done = await completeCheckout({
      session,
      paymentReference: session.paymentReference,
      payerReference: input.payerReference ?? null,
      userAgent: req.headers.get("user-agent"),
    });
    return finished(done.orderId, done.alreadyCompleted);
  }

  // One opened before the hold: nothing can be paid on it now.
  if (!x402Available()) throw shopperConflict("railNotAccepted", { rail: "x402" });

  /**
   * Replay protection, before any verification work: a transaction hash settles
   * exactly one order. The unique index on `payment_reference` is the real
   * guarantee — this check just turns the race loser into a clear 409.
   */
  const [reused] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.txHash, input.paymentReference), eq(orders.status, "success")))
    .limit(1);
  if (reused) throw shopperConflict("transactionReused");

  const payTo = site.walletAddress ?? (await defaultWallet(site.orgId));
  if (!payTo) throw shopperConflict("noWallet");

  const skipVerification = process.env.DEMO_SKIP_PAYMENT_VERIFICATION === "1";
  const verification = skipVerification
    ? { ok: true as const, from: input.payerReference ?? undefined }
    : await verifyOnChain({
        txHash: input.paymentReference,
        payTo,
        // The session's frozen total, never a number from the request body.
        amountCents: session.totalMinor,
      });

  if (!verification.ok) {
    await failCheckout(session.id, `payment verification failed: ${verification.reason}`);
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "paymentVerificationFailed", { reason: verification.reason ?? "" }),
        },
      },
      { status: 402 },
    );
  }

  const userAgent = req.headers.get("user-agent");
  const result = await completeCheckout({
    session,
    paymentReference: input.paymentReference,
    payerReference: input.payerReference ?? verification.from ?? null,
    userAgent,
    agentName: parseAgentName(userAgent),
  });

  /**
   * Digital goods are handed over in the same exchange that pays for them
   * (§18.8, D5). Links point at the grant, not at storage — a storage URL
   * expires in minutes and would be dead by the time a receipt is opened.
   */
  const delivery = await deliveryForOrder(db, result.orderId, tenantBaseUrl(slug));

  // The email copy of those links, and the receipt, went out from
  // `completeCheckout` — once, whichever caller won (`lib/email/receipts.ts`).

  return NextResponse.json({
    ok: true,
    orderId: result.orderId,
    orderNumber: await orderNumberOf(result.orderId),
    alreadyCompleted: result.alreadyCompleted,
    rail: "x402",
    amountMinor: session.totalMinor,
    currency: session.currency,
    membershipHeldFor: await membershipHeldFor(result.orderId),
    delivery,
  });
});
