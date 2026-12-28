import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { shopperConflict } from "../api";
import { checkoutSessions, db, type Cart, type Site } from "../db";
import { getIntegration } from "../integrations";
import { accountForPayment } from "../payments/accounts";
import { cancelPaymentIntent } from "../payments/stripe-charges";
import { isPendingPayment, REPLACED } from "./payable-checkouts";
import { releaseForSession } from "./reservations";

/**
 * Opening checkout again for a cart that already has one open (§18.4) — after
 * "Change cart", a reload, or a declined card.
 *
 * The earlier checkout still held the cart's stock for fifteen minutes, so a
 * shopper buying the last unit was refused by their own hold. It also left two
 * payable checkouts for one basket. Replacing it hands its stock to the new one
 * — but only once the money side is settled, and that differs by rail:
 *
 * - **Card**: the old PaymentIntent is cancelled first. If Stripe says it has
 *   been paid or is processing, the new checkout is refused — a second payment
 *   for one basket is worse than a wait, and the webhook completes the first. If
 *   Stripe does not say, the old checkout is left exactly as it was.
 * - **x402**: an on-chain payment cannot be cancelled or asked about. The hold
 *   moves, and the old session **stays completable**: USDC already sent to it
 *   still becomes an order, which `consumeForSession` takes out of stock with or
 *   without a hold.
 * - **Free**: nothing was ever going to be paid, so it is simply closed.
 */
export type ReplacedCheckouts = {
  /** Sessions whose stock the new checkout takes over. */
  release: string[];
  /** Those among them that must not become an order now: card ones, cancelled, and free ones. */
  closed: string[];
};

/** Settles the money side. Call before a new payment is opened; throws when one may still land. */
export async function callOffEarlierCheckouts(site: Site, cart: Cart): Promise<ReplacedCheckouts> {
  const earlier = await db
    .select({
      id: checkoutSessions.id,
      provider: checkoutSessions.provider,
      paymentReference: checkoutSessions.paymentReference,
      stripeAccountId: checkoutSessions.stripeAccountId,
      status: checkoutSessions.status,
      expiresAt: checkoutSessions.expiresAt,
      paymentPendingAt: checkoutSessions.paymentPendingAt,
    })
    .from(checkoutSessions)
    .where(
      and(
        eq(checkoutSessions.cartId, cart.id),
        or(
          inArray(checkoutSessions.status, ["requires_payment", "processing"]),
          /**
           * A declined card marks the session failed, but its intent can still be
           * paid with another card — so it has to be cancelled like an open one.
           */
          and(
            eq(checkoutSessions.provider, "stripe"),
            inArray(checkoutSessions.status, ["failed", "expired"]),
            isNotNull(checkoutSessions.paymentReference),
            sql`${checkoutSessions.failureReason} is distinct from ${REPLACED}`,
          ),
        ),
      ),
    );

  const out: ReplacedCheckouts = { release: [], closed: [] };
  if (earlier.length === 0) return out;

  const connection = earlier.some((s) => s.provider === "stripe")
    ? await getIntegration(site.orgId, "stripe")
    : null;

  for (const session of earlier) {
    if (session.provider !== "stripe") {
      out.release.push(session.id);
      if (session.provider === "free") out.closed.push(session.id);
      continue;
    }
    const accountId = accountForPayment(connection, session.stripeAccountId);
    if (!accountId || !session.paymentReference) {
      // Stripe is disconnected, so this cannot be asked about, and the bank may still pay it.
      if (isPendingPayment(session) && session.expiresAt > new Date()) throw shopperConflict("paymentStillProcessing");
      continue;
    }
    const outcome = await cancelPaymentIntent(accountId, session.paymentReference);
    if (outcome === "paid") throw shopperConflict("cartCheckedOut");
    // One that was on its way when last asked still counts as that when Stripe does not say (D169).
    if (outcome === "in_flight" || (outcome === "unknown" && isPendingPayment(session))) throw shopperConflict("paymentStillProcessing");
    if (outcome === "canceled") {
      out.release.push(session.id);
      out.closed.push(session.id);
    }
  }
  return out;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Takes the replaced checkouts' rows before anything else is locked: one may be completing at this moment. */
export async function lockReplaced(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.select({ id: checkoutSessions.id }).from(checkoutSessions).where(inArray(checkoutSessions.id, ids)).orderBy(checkoutSessions.id).for("update");
}

/** Gives back the replaced checkouts' stock, in the transaction that reserves it again — so nobody else can take it between. */
export async function releaseReplaced(tx: Tx, replaced: ReplacedCheckouts): Promise<void> {
  for (const id of replaced.release) await releaseForSession(tx, id, REPLACED);
  if (replaced.closed.length > 0) {
    await tx
      .update(checkoutSessions)
      .set({ status: "expired", failureReason: REPLACED, paymentPendingAt: null })
      .where(and(inArray(checkoutSessions.id, replaced.closed), sql`${checkoutSessions.status} <> 'completed'`));
  }
}
