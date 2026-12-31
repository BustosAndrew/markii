import { and, eq, isNotNull, lt, or, sql } from "drizzle-orm";
import { after, NextResponse } from "next/server";
import {
  checkoutSessions,
  customerMemberships,
  db,
  integrations,
  organizations,
  sites,
  stripeWebhookEvents,
  themeLicenceSites,
  themePurchases,
} from "@/lib/db";
import { completeCheckout, failCheckout, recordUsage } from "@/lib/commerce/orders";
import { flagUnmatchedPayment, PAID_WITHOUT_CHECKOUT } from "@/lib/commerce/lost-payments";
import { isPendingPayment } from "@/lib/commerce/payable-checkouts";
import { endPendingPayment, keepForPendingPayment } from "@/lib/commerce/pending-payments";
import { recordMembershipRedemptions } from "@/lib/commerce/discounts";
import { UNFINISHED_AFTER_MS } from "@/lib/cron/findings";
import {
  extendRenewedMembership,
  grantSubscriptionMembership,
} from "@/lib/commerce/memberships";
import {
  invoiceSalesFee,
  membershipSubscriptionOwner,
  markTrialOver,
  noSuchSubscription,
  setInvoiceSalesFee,
} from "@/lib/commerce/membership-billing";
import { collectsPerSale, saleFeeFor, totalFee } from "@/lib/billing/sale-fee";
import {
  lostToDisputes,
  readCharge,
  recordReversedSale,
  type ReversedCharge,
} from "@/lib/payments/reversed-sales";
import { recordDispute, type StripeDispute } from "@/lib/payments/disputes";
import { recordFailedRefund, recordOutsideRefund, type RefundedCharge, type RefundUpdate } from "@/lib/payments/refund-alerts";
import { returnSalesFee } from "@/lib/payments/sales-fee-return";
import { mirrorCancellation, mirrorSubscription } from "@/lib/billing/mirror";
import {
  siteForCustomer,
  siteForMembershipSubscription,
  siteHalted,
} from "@/lib/billing/standing-guard";
import { confirmJoining } from "@/lib/commerce/join-confirmations";
import { recordRenewalFailure, recordSubscriptionEnded, tellChargedWithoutAccess } from "@/lib/commerce/membership-failures";
import { syncMembershipCollection } from "@/lib/commerce/membership-holds";
import {
  pauseMembershipCollection,
  resumeMembershipCollection,
} from "@/lib/commerce/membership-billing";
import { retrieveSubscription, toSnapshot } from "@/lib/billing/stripe-billing";
import { upsertIntegration } from "@/lib/integrations";
import { withAccountState } from "@/lib/payments/accounts";
import { retrievePaymentIntent } from "@/lib/payments/stripe-charges";
import { fetchAccount, readAccount, type StripeAccountBody } from "@/lib/payments/connect";
import {
  cardPaymentsChange,
  renewingOnAccount,
  tellCardPayments,
  tellStripeDisconnected,
} from "@/lib/payments/account-alerts";
import { isFullRefund, markPurchasePaid } from "@/lib/marketplace/purchases";
import {
  diagnoseSignatureFailure,
  parseStripeEvent,
  verifyStripeSignature,
  type StripeEventEnvelope,
} from "@/lib/payments/stripe-webhook";

/**
 * `POST /api/webhooks/stripe` (§17) — verified, deduplicated Stripe events.
 *
 * **Two endpoints point here, and keeping them apart is the point.** Stripe
 * Connect delivers events for *merchants'* accounts as well as Markii's own, and
 * they are configured as separate endpoints with separate signing secrets. An
 * event carrying `account` belongs to a connected merchant; one without it is
 * the platform's. Confusing the two would let a merchant's `invoice.paid` mark
 * Markii's own subscription current, or the reverse (`docs/BACKEND.md`).
 *
 * **Both directions of money are now handled, and they are handled apart.** The
 * merchant's money — Connect account state (`account.updated`,
 * `account.application.deauthorized`), payment outcomes (`payment_intent.*`),
 * refunds (`charge.refunded`, `charge.refund.updated`) and disputes
 * (`charge.dispute.*`) — moves on the merchant's own account. Markii's money — `customer.subscription.*`,
 * `invoice.paid`, `invoice.payment_failed` — moves on the platform account and
 * decides what the merchant is entitled to.
 *
 * The billing handlers call `platformOnly` before doing anything, because the
 * separation is semantic as well as cryptographic: a *merchant's* customers
 * subscribing to a *merchant's* products emits the same event types, and acting
 * on one would let a merchant rewrite their own Markii entitlements from an
 * account they control.
 *
 * Handlers get added to `HANDLERS` as each capability is built; anything
 * recognised but unhandled is recorded as `ignored` **with a reason**, never
 * silently swallowed, because an event dropped while its handler was missing is
 * not redelivered later.
 *
 * Not an action (§22): there is no actor and no organization on the request.
 * Stripe is an unauthenticated caller proving itself with a signature.
 */

/**
 * Event types with a handler behind them.
 *
 * The map exists rather than a bare `if` so that "recognised but unhandled" and
 * "unrecognised" stay different states in the record. The first is a gap this
 * codebase knows about; the second is Stripe sending something nobody expected.
 */
type HandlerResult = {
  detail?: string;
  /**
   * `false` when the handler ran but **changed nothing** — an event for an
   * account this deployment does not know, say. Recorded as `ignored` rather
   * than `processed`, because this table exists to answer "what did Stripe send
   * and what did we do about it", and logging a no-op as processed misleads
   * whoever reads it during a billing dispute.
   */
  changed?: boolean;
};

/**
 * A theme marketplace checkout on a designer's connected account was paid
 * (D54). The buyer's own return (`marketplace.confirmPurchase`) grants the
 * licence too; this is what grants it when they close the tab first. Matched
 * on the Checkout Session id **and** the account it was created on, so a
 * session id reported from any other account changes nothing.
 * `async_payment_succeeded` is the same moment for a payment method that
 * settles later (a bank debit, if the designer's Stripe offers one).
 */
async function themeCheckoutPaid(event: StripeEventEnvelope): Promise<HandlerResult> {
  const session = event.data.object as { id?: string; payment_status?: string; payment_intent?: string | null };
  if (!event.account) return { changed: false, detail: "Not a connected-account event; Markii's own account sells no themes." };
  if (!session.id) return { changed: false, detail: "Event carried no Checkout Session id." };
  const [purchase] = await db
    .select()
    .from(themePurchases)
    .where(and(eq(themePurchases.checkoutSessionId, session.id), eq(themePurchases.sellerAccountId, event.account)))
    .limit(1);
  if (!purchase) return { changed: false, detail: `No theme purchase for Checkout Session ${session.id}.` };
  if (session.payment_status !== "paid") {
    return { changed: false, detail: `Checkout Session ${session.id} is ${session.payment_status ?? "unknown"}, not paid; nothing granted.` };
  }
  const outcome = await markPurchasePaid(db, purchase, session.payment_intent ?? null);
  return outcome.changed
    ? { detail: `Theme purchase ${purchase.id} paid; licence granted.` }
    : { changed: false, detail: `Theme purchase ${purchase.id} was already paid.` };
}

/**
 * A charge on a designer's account was refunded — if it paid for a theme, a
 * **full** refund ends that licence (`lib/marketplace/terms.ts`). Returns null
 * when the charge is not a theme purchase, so order reconciliation runs as
 * before.
 */
async function themeRefund(event: StripeEventEnvelope): Promise<HandlerResult | null> {
  const charge = event.data.object as { payment_intent?: string; amount_refunded?: number };
  if (!event.account || !charge.payment_intent) return null;
  const [purchase] = await db
    .select()
    .from(themePurchases)
    .where(and(eq(themePurchases.paymentIntentId, charge.payment_intent), eq(themePurchases.sellerAccountId, event.account)))
    .limit(1);
  if (!purchase) return null;
  if (purchase.status !== "paid") return { changed: false, detail: `Theme purchase ${purchase.id} is ${purchase.status}; nothing to end.` };
  const refunded = charge.amount_refunded ?? 0;
  if (!isFullRefund(purchase, refunded)) {
    return { changed: false, detail: `Theme purchase ${purchase.id} partly refunded (${refunded} of ${purchase.priceMinor}); the licence stands.` };
  }
  await db.transaction(async (tx) => {
    await tx.update(themePurchases).set({ status: "refunded" }).where(eq(themePurchases.id, purchase.id));
    // Its stores leave it: a store it covered needs another licence to reinstall.
    await tx.delete(themeLicenceSites).where(eq(themeLicenceSites.purchaseId, purchase.id));
  });
  return { detail: `Theme purchase ${purchase.id} fully refunded; licence ended.` };
}

const HANDLERS: Record<string, (event: StripeEventEnvelope) => Promise<HandlerResult>> = {
  "checkout.session.completed": themeCheckoutPaid,
  "checkout.session.async_payment_succeeded": themeCheckoutPaid,

  /**
   * The merchant's Connect account changed — verification completed, a
   * capability granted or revoked, new requirements raised.
   *
   * **`charges_enabled` is the only honest gate for offering the card rail.** An
   * account can be connected and still unable to take payments while Stripe
   * waits on documents, and a storefront that offers card checkout in that
   * window fails the shopper at the moment they enter their card.
   */
  "account.updated": async (event) => {
    const account = event.data.object as StripeAccountBody;
    const accountId = event.account ?? account.id;
    if (!accountId) {
      return { changed: false, detail: "Event carried no account id; nothing to update." };
    }

    const row = await integrationForAccount(accountId);
    if (!row) {
      /**
       * Not an error. Stripe sends events for every account connected to the
       * platform, including ones this deployment does not know about — a
       * connection made against a different environment, or one already
       * removed. Recording that is more useful than failing and retrying for
       * three days over an account nobody here owns.
       */
      return { changed: false, detail: `No connected account ${accountId} in this deployment.` };
    }

    /**
     * An org may hold a second, inactive account (D56). News about that one is
     * recorded without touching whether the store can take cards.
     */
    const told = readAccount(account, accountId);
    /**
     * An event carries the account as it was when it was sent, and they can
     * arrive late or out of order. One that would switch cards on or off is
     * checked with Stripe first; if Stripe cannot be asked, the event stands.
     */
    const switches = row.config.accountId === accountId && row.config.chargesEnabled !== String(told.chargesEnabled);
    const state = (switches && (await fetchAccount(accountId))) || told;
    /** Locked, so two events at once cannot both see the switch and email twice. */
    const moved = await db.transaction(async (tx) => {
      const [now] = await tx.select().from(integrations).where(eq(integrations.id, row.id)).limit(1).for("update");
      /** A disconnect since the read above stands. */
      const next = now && withAccountState(now, state);
      if (!next) return null;
      const { change, config } = cardPaymentsChange(now.config, next.config);
      await upsertIntegration(row.orgId, "stripe", next.status, config, next.message, tx);
      return { change, config };
    });
    if (!moved) return { changed: false, detail: `${accountId} is not in use by org ${row.orgId}.` };
    const { change, config } = moved;
    return tellAfter({
      detail: `charges_enabled=${state.chargesEnabled} payouts_enabled=${state.payoutsEnabled}`,
      ...(change
        ? { notify: () => tellCardPayments(row.orgId, change, config, { livemode: event.livemode === true }) }
        : {}),
    });
  },

  /**
   * The card payment succeeded. **This is the authoritative completion signal.**
   *
   * The shopper's browser also posts to `/complete`, but a browser can be closed
   * mid-redirect and its word is not evidence anyway. Stripe telling us is what
   * guarantees an order exists for money that moved. Both paths call the same
   * idempotent `completeCheckout`, so whichever arrives second returns the
   * existing order rather than creating a second one.
   */
  "payment_intent.succeeded": async (event) => {
    const intent = event.data.object as { id?: string; amount?: number; metadata?: Record<string, string> | null };
    if (!intent.id) return { changed: false, detail: "Event carried no PaymentIntent id." };

    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.paymentReference, intent.id))
      .limit(1);
    if (!session) {
      /** A merchant's own payments come here too, and are none of ours. One carrying our id was, so it is reported. */
      const ours = intent.metadata?.markii_session_id;
      return {
        changed: false,
        detail: ours ? `${PAID_WITHOUT_CHECKOUT} ${intent.id}, checkout ${ours}.` : `No checkout session for ${intent.id}.`,
      };
    }
    if (session.status === "completed" && session.orderId != null) {
      return { changed: false, detail: `Session ${session.id} was already completed.` };
    }

    /**
     * The amount is re-checked against the frozen quote. A PaymentIntent can be
     * updated after it is created, and paying less than the basket costs must
     * not release the goods. The money has moved all the same, so the merchant
     * and Markii are told (D75).
     */
    if (typeof intent.amount === "number" && intent.amount !== session.totalMinor) {
      const notify = await flagUnmatchedPayment(session, intent.amount);
      return tellAfter({
        changed: false,
        detail: `Amount ${intent.amount} does not match session total ${session.totalMinor}; not completed.`,
        ...(notify ? { notify } : {}),
      });
    }

    const done = await completeCheckout({
      session,
      paymentReference: intent.id,
      payerReference: null,
    });
    return { detail: `Completed session ${session.id} as order ${done.orderId}.` };
  },

  /**
   * One card was declined. **The checkout stays open** (D96): the same payment
   * can still be made with another card, on the page the shopper is looking at.
   * Ending it here gave their stock away and then told them "already failed"
   * after the second card was charged. The hold runs out by itself.
   *
   * **For a bank payment on its way it is the end** (D169): the shopper left days
   * ago. Stripe is asked, since this can be about an attempt before the one accepted.
   */
  "payment_intent.payment_failed": async (event) => {
    const { id } = event.data.object as { id?: string };
    const session = id ? await checkoutPaidBy(id) : null;
    if (id && session && isPendingPayment(session)) {
      const account = event.account ?? session.stripeAccountId;
      const intent = account ? await retrievePaymentIntent(account, id) : null;
      // Thrown, so Stripe sends it again (D130).
      if (!intent?.ok) throw new Error(`Could not ask Stripe how the payment ${id} ended.`);
      if (!intent.paid && intent.status !== "processing") return bankSaidNo(session.id);
    }
    return { changed: false, detail: `A payment attempt on ${id ?? "an unnamed payment"} was declined; its checkout stays open.` };
  },

  /** Accepted by the bank and not paid yet. The hourly job finds these too, without this event (D169). */
  "payment_intent.processing": async (event) => {
    const { id } = event.data.object as { id?: string };
    const session = id ? await checkoutPaidBy(id) : null;
    if (!session) return { changed: false, detail: `No checkout session for ${id ?? "an unnamed payment"}.` };
    // It can arrive after the payment has ended, so Stripe is asked how it stands now.
    const account = event.account ?? session.stripeAccountId;
    const intent = account ? await retrievePaymentIntent(account, id!) : null;
    if (!intent?.ok) throw new Error(`Could not ask Stripe about the payment ${id}.`);
    if (intent.status !== "processing") return { changed: false, detail: `The payment ${id} is already "${intent.status}".` };
    const kept = await keepForPendingPayment(session.id);
    return { changed: kept, detail: kept ? `Stock kept for session ${session.id}: its payment is on its way.` : `Session ${session.id} needs nothing.` };
  },

  /** The payment was called off and can never be made. **Release the stock.** */
  "payment_intent.canceled": releaseIntent,

  /**
   * **Markii's own subscription changed.** Platform events only — a merchant's
   * account never sends these, and `platformOnly` refuses one that claims to.
   *
   * This is the **authoritative** signal for what a merchant is entitled to, in
   * exactly the way `payment_intent.succeeded` is authoritative for a shopper's
   * order. The `billing.changePlan` action writes the same mirror optimistically
   * from Stripe's API response, but its transaction can roll back after Stripe
   * has already changed, and a merchant can also cancel or upgrade from Stripe's
   * own billing portal where Markii is never in the loop. Both paths run through
   * `mirrorSubscription`, so the reconciliation cannot reach a different answer
   * than the action would have.
   */
  "customer.subscription.created": subscriptionChanged,
  "customer.subscription.updated": subscriptionChanged,

  /**
   * The subscription is gone — the period ended after a cancellation, or Stripe
   * gave up dunning it.
   *
   * Handled separately from an update because the object no longer exists:
   * keeping its id would leave the org pointing at something Stripe 404s on, and
   * the next plan change would try to modify it instead of creating a new one.
   * Entitlements drop to the floor plan here, and this is the **only** place a
   * merchant loses access — never at the moment they click cancel.
   */
  "customer.subscription.deleted": async (event) => {
    /**
     * On a connected account this is a *shopper's* membership subscription
     * ending, not Markii's billing. It revokes nothing: `ends_at` already covers
     * the period they paid for and status is derived from it, so access lapses
     * on its own once nothing extends it. Ending it here would delete time the
     * member had bought. What it does record is that nothing will renew it, and
     * it tells them both when that is because the payment failed (D73).
     */
    const sub = event.data.object as {
      id?: string;
      customer?: string;
      cancellation_details?: { reason?: string | null } | null;
    };
    if (event.account && sub.id) {
      return tellAfter(await recordSubscriptionEnded(event.account, sub.id, sub.cancellation_details?.reason ?? null));
    }
    if (!sub.id) return { changed: false, detail: "Event carried no subscription id." };

    const orgId = await orgForSubscription(sub.id, sub.customer);
    if (!orgId) return { changed: false, detail: `No organization for subscription ${sub.id}.` };

    const result = await mirrorCancellation(db, orgId, sub.id);
    if ("stale" in result) return { changed: false, detail: result.reason };
    return {
      detail: `Subscription ${sub.id} deleted; ${orgId} dropped to ${result.planId}.`,
      changed: result.planChanged,
    };
  },

  /**
   * A subscription invoice was paid. **The moment an `incomplete` signup becomes
   * a paying customer.**
   *
   * The subscription is re-read from Stripe rather than trusted from the invoice
   * body: the invoice says money arrived, but what the org is *entitled* to comes
   * from the subscription's price, and reading it back is what keeps one
   * derivation of that instead of two.
   */
  /**
   * **The pre-charge gate.** Stripe raises this when it drafts a subscription's
   * next invoice, roughly an hour before finalising and charging it — the only
   * moment at which a payment can still be prevented rather than regretted.
   *
   * On a connected account it is a *shopper* about to be billed by a merchant.
   * If that merchant's store is halted, collection is paused here so the charge
   * never happens; `invoice.paid` refusing to extend `ends_at` is the fallback
   * for anything that slips past, not the intended path.
   */
  "invoice.created": async (event) => {
    if (!event.account) {
      return {
        changed: false,
        detail: "Platform invoice.created — Markii billing a merchant; nothing to hold.",
      };
    }

    const invoice = event.data.object as RenewalInvoice & {
      id?: string;
      status?: string;
      subscription?: string | { id?: string };
      parent?: { subscription_details?: { subscription?: string | { id?: string } } };
    };
    const raw = invoice.parent?.subscription_details?.subscription ?? invoice.subscription ?? null;
    const subscriptionId = typeof raw === "string" ? raw : (raw?.id ?? null);
    if (!subscriptionId) {
      return { changed: false, detail: "Connected-account invoice is not for a subscription." };
    }

    const siteId = await siteForMembershipSubscription(subscriptionId);
    if (siteId == null) {
      /** A subscription the merchant runs outside Markii. Not ours to pause. */
      return {
        changed: false,
        detail: `No Markii membership for subscription ${subscriptionId}; left alone.`,
      };
    }

    const halt = await siteHalted(siteId);
    if (!halt.halted) {
      /**
       * **The store is trading, so anything still paused must be released.**
       *
       * This is the self-healing half, and it exists because the bulk
       * reconciler is not guaranteed to have run: `syncMembershipCollection`
       * fires only on a plan change or a store pause/un-pause, caps at one
       * batch, and can fail per-subscription. Anything it missed would otherwise
       * stay paused indefinitely — a merchant back in good standing whose
       * members silently never bill again.
       *
       * The read inside `resumeMembershipCollection` makes this a no-op for the
       * overwhelming majority of invoices, which are for stores that were never
       * halted at all.
       */
      const resumed = await resumeMembershipCollection(event.account, subscriptionId);
      if (!resumed.ok) {
        return {
          changed: false,
          detail:
            `Store ${siteId} is trading, but collection state for ${subscriptionId} ` +
            `could not be read or cleared: ${resumed.message}`,
        };
      }
      const fee = await chargeRenewalFee(event, invoice, siteId);
      const wording = await wordFirstCharge(event.account, invoice, subscriptionId);
      return {
        changed: !resumed.alreadyActive || fee !== null || wording !== null,
        detail:
          (resumed.alreadyActive
            ? `Store ${siteId} is trading; invoice left to bill.`
            : `Store ${siteId} is trading again; released the paused collection on ${subscriptionId}.`) +
          (fee ? ` ${fee}` : "") +
          (wording ? ` ${wording}` : ""),
      };
    }

    const paused = await pauseMembershipCollection(event.account, subscriptionId);
    if (!paused.ok) {
      return {
        changed: false,
        detail:
          `Store ${siteId} is halted (${halt.cause}) but collection could not be paused for ` +
          `${subscriptionId}: ${paused.message}`,
      };
    }
    return {
      changed: !paused.alreadyPaused,
      detail: paused.alreadyPaused
        ? `Store ${siteId} halted (${halt.cause}); collection already paused for ${subscriptionId}.`
        : `Store ${siteId} halted (${halt.cause}); paused collection for ${subscriptionId} so the ` +
          "shopper is not charged. Voided by Stripe rather than kept as a draft, so nothing " +
          "back-bills when the store returns.",
    };
  },

  "invoice.paid": invoiceSettled,

  /**
   * A subscription payment failed. Recorded, but **entitlements do not move
   * here.**
   *
   * Stripe retries over days, and `customer.subscription.updated` reports the
   * status change (`past_due`, then `unpaid` if it gives up) as it happens.
   * Revoking on this event would take a working storefront offline over a card
   * that is usually about to succeed, and would then disagree with the status
   * the subscription itself carries.
   */
  "invoice.payment_failed": invoiceSettled,
  /** The bank wants the cardholder to confirm. To a member it is the same: the renewal is not paid until they act. */
  "invoice.payment_action_required": invoiceSettled,

  /**
   * A charge on the merchant's account was refunded — **by anyone**.
   *
   * Markii's own processor refunds land here too, and they are the easy case:
   * the refund is already recorded, so this reconciles to nothing. The case this
   * handler exists for is the other one — a merchant refunding from their own
   * Stripe dashboard, which Connect Standard entitles them to do and which
   * Markii would otherwise never learn about. Their order would keep showing
   * `paid`, the threshold meter would keep counting a sale that was reversed,
   * and the stock would never come back.
   *
   * It is put on the order's timeline and emailed to the merchant, who records it
   * (`lib/payments/refund-alerts.ts`, D84).
   */
  "charge.refunded": async (event) => {
    const theme = await themeRefund(event);
    if (theme) return theme;
    /**
     * Markii's sales fee goes back in proportion, whoever made the refund (D59).
     * Before the order below, because a membership payment has no order at all.
     */
    const settled = await settleReversedCharge(event, event.data.object as ReversedCharge);
    const reconciled = await recordOutsideRefund(event.data.object as RefundedCharge, { livemode: event.livemode === true });
    return settled ? { changed: true, detail: `${reconciled.detail} ${settled}` } : reconciled;
  },

  /** Opened, or moved on: the order shows it and the merchant is emailed when a reply is due (§20, D76). */
  "charge.dispute.created": disputeMoved,
  "charge.dispute.updated": disputeMoved,

  /**
   * A dispute ended. Only a **lost** one moves money: the bank has taken the
   * money back for good, so the sale comes off the merchant's net sales and
   * Markii's fee on it is returned (`docs/PRICING.md` §4.4). A won dispute, or an
   * inquiry that went no further, leaves the sale standing.
   *
   * No figure moves while a dispute is open. The money is only held then, and
   * counting it as lost would have to be undone for every merchant who wins.
   *
   * The charge is read back from Stripe because the event carries the dispute,
   * which names neither the fee nor what was already refunded.
   */
  "charge.dispute.closed": async (event) => {
    const dispute = event.data.object as { id?: string; status?: string; charge?: string | { id?: string } };
    const recorded = await disputeMoved(event);
    if (!event.account) return recorded;
    if (dispute.status !== "lost") {
      return { ...recorded, detail: `${recorded.detail} It closed as "${dispute.status}"; the sale stands.` };
    }
    const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
    if (!dispute.id || !chargeId) return { changed: false, detail: "Event carried no dispute or charge id." };
    const charge = await readCharge(event.account, chargeId);
    if (!charge) return { changed: false, detail: `Stripe has no charge ${chargeId} on ${event.account}.` };

    const settled = await settleReversedCharge(event, charge, dispute.id);
    return settled
      ? { detail: `Dispute ${dispute.id} was lost. ${settled}` }
      : { changed: recorded.changed, detail: `Dispute ${dispute.id} was lost; no Markii sale left to reverse for ${chargeId}.` };
  },

  /** One accepted as `pending` that then failed: the customer never got the money (D84). */
  "charge.refund.updated": (event) =>
    recordFailedRefund(event.data.object as RefundUpdate, { livemode: event.livemode === true }),

  /**
   * The merchant revoked Markii's access from their own Stripe dashboard.
   *
   * **This has to turn the card rail off immediately.** Markii cannot create
   * charges on that account any more, so a storefront still offering card
   * checkout would take a shopper to a payment that cannot succeed. Under
   * Connect Standard the merchant can do this at any time without telling us,
   * which is precisely why the webhook is the only way to find out.
   */
  "account.application.deauthorized": async (event) => {
    const accountId = event.account ?? (event.data.object as { id?: string }).id;
    if (!accountId) {
      return { changed: false, detail: "Event carried no account id; nothing to disconnect." };
    }

    /**
     * Asked by account as well as by connection (D138): members can still be
     * renewing on an account the merchant has moved off or disconnected here.
     */
    const livemode = event.livemode === true;
    const members = await renewingOnAccount(accountId);
    const tell = async (inUseBy: string | null) => {
      for (const orgId of new Set([...(inUseBy ? [inUseBy] : []), ...members.keys()])) {
        await tellStripeDisconnected(orgId, {
          accountId,
          takingCards: orgId === inUseBy,
          renewingMembers: members.get(orgId) ?? 0,
          livemode,
        });
      }
    };

    const row = await integrationForAccount(accountId);
    if (!row || row.config.accountId !== accountId) {
      return tellAfter({
        changed: false,
        detail: row
          ? `${accountId} is not the account org ${row.orgId} uses.`
          : `No connected account ${accountId} in this deployment.`,
        ...(members.size > 0 ? { notify: () => tell(null) } : {}),
      });
    }

    /**
     * The account id is kept rather than cleared. It is not a credential, and a
     * merchant who reconnects the same account should be recognisable — while
     * `chargesEnabled: false` is what actually gates the rail.
     */
    await upsertIntegration(
      row.orgId,
      "stripe",
      "not_connected",
      {
        ...row.config,
        accountId,
        chargesEnabled: "false",
        payoutsEnabled: "false",
      },
      "This Stripe account was disconnected from Markii in the Stripe dashboard.",
    );
    return tellAfter({
      detail: `Disconnected ${accountId}; card rail is off for org ${row.orgId}.`,
      notify: () => tell(row.orgId),
    });
  },
};

async function disputeMoved(event: StripeEventEnvelope): Promise<HandlerResult> {
  if (!event.account) {
    return { changed: false, detail: "A dispute on Markii's own account is not a merchant's sale." };
  }
  return recordDispute(event.data.object as StripeDispute, {
    account: event.account,
    eventAt: new Date(event.created * 1000),
    livemode: event.livemode === true,
  });
}

/**
 * Settles what a refund or a lost dispute means for Markii's own figures: its
 * sales fee, and the merchant's net sales. Null when neither moved.
 */
async function settleReversedCharge(
  event: StripeEventEnvelope,
  charge: ReversedCharge,
  disputeId?: string,
): Promise<string | null> {
  const lostMinor = await lostToDisputes(event.account, charge);
  const feeReturned = await returnSalesFee(charge, {
    orgId: event.account ? ((await integrationForAccount(event.account))?.orgId ?? null) : null,
    livemode: event.livemode === true,
    lostMinor,
  });
  const reversed = await recordReversedSale(charge, { account: event.account, lostMinor, disputeId });
  return [reversed, feeReturned].filter(Boolean).join(" ") || null;
}

type RenewalInvoice = {
  currency?: string;
  subtotal?: number;
  total_excluding_tax?: number | null;
  amount_paid?: number;
};

/** What a renewal meters as: its price without tax (`docs/PRICING.md` §4.1). */
function renewalNetMinor(invoice: RenewalInvoice): number {
  return invoice.total_excluding_tax ?? invoice.subtotal ?? invoice.amount_paid ?? 0;
}

/**
 * Sets Markii's sales fee on a membership renewal before the member is charged
 * (D59). Always an exact amount, zero included: the subscription still carries the
 * share worked out for its first payment, and the store's sales have moved since.
 *
 * A first invoice is already final when this arrives and carries its own share, so
 * only drafts are set. A failure to reach Stripe is thrown — Stripe waits for this
 * event before it charges, and delivers it again.
 */
async function chargeRenewalFee(
  event: StripeEventEnvelope,
  invoice: RenewalInvoice & { id?: string; status?: string },
  siteId: number,
): Promise<string | null> {
  if (!event.account || !invoice.id || invoice.status !== "draft") return null;
  const [site] = await db
    .select({ orgId: sites.orgId, status: sites.status })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  if (!site) return null;

  const feeMinor = totalFee(
    await saleFeeFor(db, {
      orgId: site.orgId,
      currency: invoice.currency ?? "usd",
      saleMinor: { physical: 0, digital: renewalNetMinor(invoice) },
      production: site.status === "live" && event.livemode === true,
    }),
  );
  const set = await setInvoiceSalesFee(event.account, invoice.id, feeMinor);
  if (set.ok) return `Markii's sales fee on it: ${feeMinor}.`;
  if (!set.gone) throw new Error(`Could not set the sales fee on ${invoice.id}: ${set.message}`);
  return `Markii's sales fee was not set: ${set.message}`;
}

/**
 * Says "TRIAL OVER" on the card statement for a member's first full charge after a free
 * or cheaper start (D118). `first_charge_at` is set only until that charge is taken or
 * fails, so no later one carries it.
 *
 * Like the fee, a failure to reach Stripe is thrown so the event comes again before
 * the charge, and a refusal is not: the member is charged without the words.
 */
async function wordFirstCharge(
  account: string,
  invoice: { id?: string; status?: string; total?: number },
  subscriptionId: string,
): Promise<string | null> {
  if (!invoice.id || invoice.status !== "draft" || invoice.total === 0) return null;
  const [first] = await db
    .select({ id: customerMemberships.id })
    .from(customerMemberships)
    .where(and(eq(customerMemberships.stripeSubscriptionId, subscriptionId), isNotNull(customerMemberships.firstChargeAt)))
    .limit(1);
  if (!first) return null;
  const set = await markTrialOver(account, invoice.id);
  if (set.ok) {
    if (set.japanese === "refused") console.error(`[webhook] no Japanese statement wording on ${invoice.id}`);
    const japanese = { set: ", and the same in Japanese on cards from Japan", refused: ", but not in Japanese on cards from Japan" };
    return `First full charge: the card statement will say "${set.line}"${set.japanese ? japanese[set.japanese] : ""}.`;
  }
  if (!set.gone) throw new Error(`Could not set the statement wording on ${invoice.id}: ${set.message}`);
  console.error(`[webhook] statement wording on ${invoice.id}: ${set.message}`);
  return `The card statement will not say the trial is over: ${set.message}`;
}

/**
 * The fee a renewal settled, or null when it belongs on the merchant's monthly
 * invoice. An amount Stripe took is recorded whatever the merchant's setting says
 * now, and one it cannot report is recorded as nothing taken — never as something
 * still owed, which would bill the merchant for it a second time.
 */
async function renewalFeeTaken(
  account: string | undefined,
  invoiceId: string,
  orgId: string,
): Promise<number | null> {
  const taken = account ? await invoiceSalesFee(account, invoiceId) : null;
  if (taken) return taken;
  const [org] = await db
    .select({
      planId: organizations.planId,
      planGivenAt: organizations.planGivenAt,
      feeCollection: organizations.feeCollection,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  return org && !collectsPerSale(org) ? null : 0;
}

async function checkoutPaidBy(paymentIntentId: string) {
  const [session] = await db.select().from(checkoutSessions).where(eq(checkoutSessions.paymentReference, paymentIntentId)).limit(1);
  return session ?? null;
}

async function bankSaidNo(sessionId: string): Promise<HandlerResult> {
  const notify = await endPendingPayment(sessionId);
  if (!notify) return { changed: false, detail: `Session ${sessionId} had already ended.` };
  return tellAfter({
    detail: `The bank payment for session ${sessionId} was not completed; its stock was given back.`,
    notify: async () => void (await notify()),
  });
}

async function releaseIntent(event: StripeEventEnvelope): Promise<HandlerResult> {
  const intent = event.data.object as { id?: string };
  if (!intent.id) return { changed: false, detail: "Event carried no PaymentIntent id." };

  const session = await checkoutPaidBy(intent.id);
  if (!session) return { changed: false, detail: `No checkout session for ${intent.id}.` };
  if (session.status === "completed") {
    /**
     * A late failure event for a checkout that already completed must not
     * release stock the buyer has paid for.
     */
    return { changed: false, detail: `Session ${session.id} already completed; stock kept.` };
  }

  if (isPendingPayment(session)) return bankSaidNo(session.id);
  await failCheckout(session.id, `Stripe reported ${event.type}`);
  return { detail: `Released the reservation for session ${session.id}.` };
}

/**
 * Finds which org a Connect event belongs to.
 *
 * The webhook is unauthenticated and carries no session, so the connected
 * account id is the **only** link back to a tenant — and it is matched against
 * stored connections rather than trusted as an org identifier, so an event for
 * an unknown account resolves to nothing instead of to somebody.
 */
/**
 * Refuses a billing event that arrived carrying a connected account.
 *
 * Markii's own subscriptions live on the **platform** account. An event with
 * `account` set is a *merchant's* — their own customers' subscriptions to their
 * own products, which have nothing to do with what they owe Markii. Acting on
 * one would let a merchant's billing activity rewrite their Markii entitlements,
 * and a merchant controls their own Stripe account.
 *
 * The signing secrets already separate the two endpoints; this is the second
 * lock, on the semantics rather than the transport.
 */
function platformOnly(event: StripeEventEnvelope): HandlerResult | null {
  return event.account
    ? {
        changed: false,
        detail:
          `Subscription lifecycle event on connected account ${event.account} changes no Markii ` +
          "billing state. A shopper's recurring membership is granted by invoice.paid (§18.9), " +
          "not by the subscription being created or updated — a subscription exists before its " +
          "first invoice is paid.",
      }
    : null;
}

/** Shared by `customer.subscription.created` and `.updated` — same mirror, same guard. */
async function subscriptionChanged(event: StripeEventEnvelope): Promise<HandlerResult> {
  const guard = platformOnly(event);
  if (guard) return guard;

  const snapshot = toSnapshot(event.data.object as Parameters<typeof toSnapshot>[0]);
  if (!snapshot) return { changed: false, detail: "Event carried an unusable subscription." };

  const orgId = await orgForSubscription(snapshot.subscriptionId, snapshot.customerId);
  if (!orgId) {
    /**
     * Not an error. Stripe sends events for every subscription on the platform
     * account, including ones created against a different environment sharing
     * the same Stripe account, or an org since deleted.
     */
    return {
      changed: false,
      detail: `No organization for subscription ${snapshot.subscriptionId}.`,
    };
  }

  const result = await mirrorSubscription(db, orgId, snapshot, { guardAgainstStale: true });
  if ("stale" in result) return { changed: false, detail: result.reason };

  /**
   * **This is where a merchant's own storefronts come back.** Paying restores
   * standing, so their shoppers' memberships must start billing again — and
   * losing standing must stop them. Reconciled rather than toggled, so the
   * outcome is the same whichever direction this event moved.
   *
   * Only on `planChanged`, because Stripe raises `customer.subscription.updated`
   * for changes that touch nothing here — a card swap, a metadata edit — and
   * walking every member's subscription on each of those would spend hundreds of
   * Stripe calls to make no change.
   */
  let holds = "";
  if (result.planChanged) {
    /**
     * **Scheduled after the response, not awaited inside it.**
     *
     * Stripe expects a webhook answered in seconds and treats a slow reply as a
     * failed delivery, then retries it. Reconciling a store with hundreds of
     * members is one Stripe round trip each, so awaiting it here would put the
     * whole sweep inside that window — and the retry would run the same sweep
     * again, compounding exactly the problem that caused it.
     *
     * Nothing is lost by deferring: the reconcile is idempotent, and every
     * subscription it misses is corrected at its next `invoice.created`, which
     * heals in both directions.
     */
    after(async () => {
      try {
        const sync = await syncMembershipCollection(orgId);
        if (sync.failed > 0 || sync.truncated) {
          console.error(
            `[webhook] membership collection reconcile for ${orgId}: ` +
              `${sync.paused} paused, ${sync.resumed} resumed, ${sync.failed} failed` +
              `${sync.truncated ? `, TRUNCATED at ${sync.considered}` : ""}` +
              (sync.problems.length ? ` — ${sync.problems.join("; ")}` : ""),
          );
        }
      } catch (e) {
        console.error(
          `[webhook] membership collection reconcile threw for ${orgId}: ` +
            `${e instanceof Error ? e.message : e}`,
        );
      }
    });
    /**
     * Says what actually happened at the moment this row was written — the
     * reconcile was *scheduled*. Reporting counts here would claim an outcome
     * that has not been decided yet.
     */
    holds = " Membership collection reconcile scheduled.";
  }

  return {
    detail:
      `Subscription ${snapshot.subscriptionId} is ${result.status}; ` +
      `${orgId} on ${result.planId}${result.planChanged ? " (changed)" : ""}.` +
      holds,
  };
}

/**
 * `invoice.paid` / `invoice.payment_failed` — re-read the subscription and
 * mirror it.
 *
 * The invoice says what happened to the money; the subscription says what the
 * merchant is entitled to. Deriving entitlements from the invoice would be a
 * second derivation to keep in step with the first.
 */
async function invoiceSettled(event: StripeEventEnvelope): Promise<HandlerResult> {
  /**
   * **The same event type means opposite things on the two endpoints.** On the
   * platform account it is Markii billing a merchant; on a connected account it
   * is a *shopper* paying a *merchant* for a recurring membership (§18.9).
   * Forking on `account` is what keeps a merchant's own customers from touching
   * Markii's billing state, and vice versa.
   */
  if (event.account) return membershipRenewed(event);

  const invoice = event.data.object as {
    id?: string;
    customer?: string;
    subscription?: string | { id?: string };
    parent?: { subscription_details?: { subscription?: string | { id?: string } } };
  };

  /**
   * `invoice.subscription` moved under `parent.subscription_details` in the
   * 2025-03-31 API version this codebase pins. Reading only the old field would
   * make every invoice look like a one-off and silently stop reconciling.
   */
  const raw =
    invoice.parent?.subscription_details?.subscription ?? invoice.subscription ?? null;
  const subscriptionId = typeof raw === "string" ? raw : (raw?.id ?? null);
  if (!subscriptionId) {
    return { changed: false, detail: `Invoice ${invoice.id ?? "?"} is not for a subscription.` };
  }

  const orgId = await orgForSubscription(subscriptionId, invoice.customer);
  if (!orgId) {
    return { changed: false, detail: `No organization for subscription ${subscriptionId}.` };
  }

  const fresh = await retrieveSubscription(subscriptionId);
  if (!fresh.ok) {
    /**
     * Thrown, not swallowed: this is the event that flips a paid signup to
     * active, and losing it leaves a merchant who has been charged sitting on
     * the floor plan. A 500 puts it back in Stripe's three-day retry window.
     */
    throw new Error(`Could not read subscription ${subscriptionId}: ${fresh.message}`);
  }

  const result = await mirrorSubscription(db, orgId, fresh.snapshot, { guardAgainstStale: true });
  if ("stale" in result) return { changed: false, detail: result.reason };
  return {
    detail: `${event.type} for ${subscriptionId}: ${orgId} is ${result.status} on ${result.planId}.`,
    changed: result.planChanged || event.type === "invoice.paid",
  };
}

/** Sends the notices once Stripe has its answer: two mails take longer than it should wait. */
function tellAfter(outcome: HandlerResult & { notify?: () => Promise<void> }): HandlerResult {
  const { notify, ...result } = outcome;
  if (notify) {
    after(() => notify().catch((e) => console.error("[webhook] notice failed", e)));
  }
  return result;
}

/**
 * A shopper's recurring membership was paid for (§18.9) — **the only thing that
 * grants recurring access.**
 *
 * Not subscription creation, deliberately: a subscription exists in
 * `incomplete` before its first invoice is paid, so granting there would hand a
 * shopper access before their card was charged. This is the same rule
 * `payment_intent.succeeded` follows for one-off orders — Stripe saying money
 * moved is the authority, and nothing else is.
 *
 * `invoice.payment_failed` moves **no access**: `ends_at` already covers the
 * period the member paid for and status is derived from it. It is recorded, and
 * the member and the merchant are told once per invoice (D73).
 */
async function membershipRenewed(event: StripeEventEnvelope): Promise<HandlerResult> {
  const invoice = event.data.object as {
    id?: string;
    amount_remaining?: number;
    amount_due?: number;
    hosted_invoice_url?: string | null;
    next_payment_attempt?: number | null;
    subscription?: string | { id?: string };
    parent?: { subscription_details?: { subscription?: string | { id?: string } } };
    lines?: { data?: { period?: { start?: number; end?: number } }[] };
    currency?: string;
    subtotal?: number;
    total?: number;
    total_excluding_tax?: number | null;
    amount_paid?: number;
  };

  const raw = invoice.parent?.subscription_details?.subscription ?? invoice.subscription ?? null;
  const subscriptionId = typeof raw === "string" ? raw : (raw?.id ?? null);
  if (!subscriptionId || !invoice.id) {
    return { changed: false, detail: "Connected-account invoice is not for a subscription." };
  }

  if (event.type !== "invoice.paid") {
    return tellAfter(
      await recordRenewalFailure(event.account!, subscriptionId, {
        id: invoice.id,
        amountMinor: invoice.amount_remaining ?? invoice.amount_due ?? 0,
        currency: (invoice.currency ?? "usd").toUpperCase(),
        payUrl: invoice.hosted_invoice_url ?? null,
        retryAt: invoice.next_payment_attempt ? new Date(invoice.next_payment_attempt * 1000) : null,
      }),
    );
  }

  /**
   * **A halted store does not renew.** Whether the merchant paused it themselves
   * or their own trial lapsed, the storefront is not serving — so the access
   * this payment would buy is unreachable, and extending `ends_at` would record
   * a period the member cannot use.
   *
   * **The shopper has already been charged when this arrives.** `invoice.paid`
   * is Stripe reporting money that moved on the *merchant's* account, and Markii
   * is never in that flow (D4) — so nothing here can undo it. That payment is
   * the merchant's to refund, so they are emailed about it (D130). It is rare:
   * `invoice.created` pauses collection before a halted store's renewal is charged.
   *
   * Not metered either: Markii does not recognise revenue against a threshold
   * for access it just refused to grant.
   */
  const accountId = event.account!;
  const paidInvoice = {
    id: invoice.id,
    amountMinor: invoice.amount_paid ?? 0,
    currency: (invoice.currency ?? "usd").toUpperCase(),
  };
  const renewalSiteId = await siteForMembershipSubscription(subscriptionId);
  if (renewalSiteId != null) {
    const halt = await siteHalted(renewalSiteId);
    if (halt.halted) {
      return tellAfter({
        ...(paidInvoice.amountMinor > 0
          ? { notify: () => tellChargedWithoutAccess({ accountId, why: "offline", invoice: paidInvoice, from: { subscriptionId } }) }
          : {}),
        changed: false,
        detail:
          `Store ${renewalSiteId} is halted (${halt.cause}), so membership subscription ` +
          `${subscriptionId} was not renewed and invoice ${invoice.id} was not metered. ` +
          "The shopper was charged on the merchant's own account; that payment is the " +
          "merchant's to refund.",
      });
    }
  }

  /**
   * The period Stripe actually billed, rather than a nominal 31 or 366 days.
   * Using Stripe's own bounds keeps `ends_at` in step with what the shopper was
   * charged for, including a proration or a trial that made this period an
   * unusual length.
   */
  const period = invoice.lines?.data?.[0]?.period;
  const days =
    period?.start && period?.end && period.end > period.start
      ? Math.max(1, Math.round((period.end - period.start) / 86_400))
      : 31;
  /** By its total: an invoice settled from the member's credit was not free. */
  const freeUntil = invoice.total === 0 && period?.end ? new Date(period.end * 1000) : null;

  let joined: number | null = null;
  let result = await extendRenewedMembership(db, {
    subscriptionId,
    days,
    invoiceId: invoice.id,
    freeUntil,
  });

  /**
   * **First payment.** Checkout writes no membership row — there is no honest
   * state for "exists but not yet paid" — so the first invoice is what creates
   * it, resolved from the subscription's metadata. `grantSubscriptionMembership`
   * re-checks those ids against Markii's own rows rather than trusting them: a
   * merchant controls the metadata on their own account.
   */
  if (!result.ok && event.account) {
    const owner = await membershipSubscriptionOwner(event.account, subscriptionId);
    /**
     * Thrown, so Stripe sends the event again (D130). Somebody has just paid, and
     * nothing else will ever make their membership. Only Stripe saying there is no
     * such subscription, or no such account to ask, is an answer.
     */
    if (!owner.ok && !noSuchSubscription(owner)) {
      throw new Error(`Could not read subscription ${subscriptionId}: ${owner.message}`);
    }
    /**
     * The first payment has no membership row to join through, so the halt check
     * above found no site. Reach it through the customer instead — otherwise a
     * checkout begun moments before a store halted would still create a
     * membership on it.
     */
    if (owner.ok && owner.customerId) {
      const firstSiteId = await siteForCustomer(owner.customerId);
      if (firstSiteId != null) {
        const halt = await siteHalted(firstSiteId);
        if (halt.halted) {
          const { customerId, productId } = owner;
          return tellAfter({
            notify: () => tellChargedWithoutAccess({ accountId, why: "offline", invoice: paidInvoice, from: { customerId, productId } }),
            changed: false,
            detail:
              `Store ${firstSiteId} is halted (${halt.cause}), so no membership was created for ` +
              `subscription ${subscriptionId}. The shopper was charged on the merchant's own ` +
              "account; that payment is the merchant's to refund.",
          });
        }
      }
    }
    if (owner.ok && owner.customerId && owner.productId) {
      const { customerId, productId, discounts } = owner;
      const stripeAccountId = event.account;
      const invoiceId = invoice.id;
      /** A discount on the first payment only: the next one is higher, as it is after a free start. */
      const lowerFirst = discounts.some((d) => !d.every) && period?.end ? new Date(period.end * 1000) : null;
      /** Together: once the membership exists a redelivery stops above, and the use would never be counted. */
      const granted = await db.transaction(async (tx) => {
        const made = await grantSubscriptionMembership(tx, {
          customerId,
          productId,
          subscriptionId,
          stripeAccountId,
          days,
          invoiceId,
          firstChargeAt: freeUntil ?? lowerFirst,
        });
        if (made.ok) {
          await recordMembershipRedemptions(tx, {
            siteId: made.siteId,
            customerId,
            subscriptionId,
            applied: discounts,
          });
        }
        return made;
      });
      if (granted.ok) {
        joined = granted.membershipId;
        result = {
          ok: true,
          membershipId: granted.membershipId,
          endsAt: granted.endsAt,
          alreadyApplied: false,
          orgId: granted.orgId,
          siteId: granted.siteId,
        };
      } else {
        return tellAfter({
          changed: false,
          detail: granted.reason,
          notify: () => tellChargedWithoutAccess({ accountId, why: "not_sold", invoice: paidInvoice, from: { customerId, productId } }),
        });
      }
    }
  }

  if (!result.ok) {
    /**
     * Not an error. A merchant's Stripe account carries every subscription they
     * sell, including ones Markii knows nothing about — a plan they run outside
     * the platform, or a membership since deleted.
     */
    return { changed: false, detail: result.reason };
  }
  if (result.alreadyApplied) {
    return {
      changed: false,
      detail: `Invoice ${invoice.id} already extended membership ${result.membershipId}.`,
    };
  }

  /**
   * **The renewal meters** (§17, `docs/PRICING.md` §4.1).
   *
   * A renewal is real revenue on the merchant's account with no order behind it,
   * so it writes a `usage_record` with a null `orderId`. Leaving it out would
   * understate the merchant's threshold — and now that threshold fees are
   * actually invoiced, an understated threshold is an undercharge on a real
   * invoice rather than a wrong number on a dashboard.
   *
   * **A membership is `digital`** (`lib/commerce/product-class.ts`): it counts
   * toward the one threshold like any sale and bills at the digital rate above it
   * (D39, D120).
   */
  const meteredMinor = renewalNetMinor(invoice);

  if (meteredMinor > 0) {
    await recordUsage(db, {
      orgId: result.orgId,
      siteId: result.siteId,
      /** No order exists — Stripe billed this on its own schedule. */
      orderId: null,
      type: "sale",
      /**
       * **Excludes tax**, per §4.1's net-sales definition: metering tax would
       * bill a merchant against money they merely collected for a government.
       * `total_excluding_tax` is Stripe's own figure for exactly that;
       * `subtotal` is the fallback on invoices that predate it.
       */
      amountMinor: meteredMinor,
      currency: (invoice.currency ?? "usd").toUpperCase(),
      productClass: "digital",
      feeMinor: await renewalFeeTaken(event.account, invoice.id, result.orgId),
      /**
       * Stripe's own flag, not an inference. A merchant testing their store in
       * test mode must never move a real threshold (§4.1), and this is the only
       * trustworthy source for which mode the money moved in.
       */
      environment: event.livemode ? "production" : "test",
      /** One metering event per invoice, so a redelivery cannot double-count. */
      dedupeKey: `renewal:${invoice.id}`,
    });
  }

  const newMember = joined;
  return tellAfter({
    detail:
      `Membership ${result.membershipId} extended ${days} day(s) to ` +
      `${result.endsAt?.toISOString() ?? "no expiry"}; metered ${meteredMinor} ` +
      `${(invoice.currency ?? "usd").toUpperCase()} as digital.`,
    ...(newMember === null
      ? {}
      : {
          notify: async () => {
            const told = await confirmJoining(newMember);
            if (told.problem) console.error(`[webhook] ${told.problem}`);
          },
        }),
  });
}

/**
 * Resolves a Stripe subscription to a tenant.
 *
 * By subscription id first, falling back to the customer — a
 * `customer.subscription.created` arrives before the action has stored the
 * subscription id, so the customer is the only link that exists yet. Both are
 * unique columns, so neither lookup can resolve to more than one org.
 */
async function orgForSubscription(
  subscriptionId: string,
  customer?: string | { id?: string } | null,
): Promise<string | null> {
  const [bySub] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.stripeSubscriptionId, subscriptionId))
    .limit(1);
  if (bySub) return bySub.id;

  const customerId = typeof customer === "string" ? customer : (customer?.id ?? null);
  if (!customerId) return null;

  const [byCustomer] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, customerId))
    .limit(1);
  return byCustomer?.id ?? null;
}

async function integrationForAccount(accountId: string) {
  const [row] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.provider, "stripe"),
        sql`(${integrations.config} ->> 'accountId' = ${accountId} or ${integrations.config} ->> 'managedAccountId' = ${accountId})`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Types this codebase intends to handle once §17's Stripe half is built. Listed
 * so an operator can see, in the table, which expected events are arriving and
 * being parked rather than having to guess from Stripe's dashboard.
 */
const EXPECTED_TYPES = new Set([
  "invoice.finalized",
  "customer.subscription.trial_will_end",
  "payment_method.attached",
  "payment_method.detached",
  /** Handled today — listed so the expected/unexpected split stays complete. */
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "invoice.created",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "payment_intent.processing",
  "payment_intent.canceled",
  "charge.refunded",
  "charge.refund.updated",
  "account.updated",
  "account.application.deauthorized",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
]);

function secretFor(hasAccount: boolean): string | undefined {
  /**
   * Connect events are signed with the connected-accounts endpoint's secret.
   * Falling back to the platform secret would be worse than failing: it would
   * make an unverifiable event look verified the moment the two secrets were
   * ever set to the same value.
   */
  return hasAccount
    ? process.env.STRIPE_CONNECT_WEBHOOK_SECRET
    : process.env.STRIPE_WEBHOOK_SECRET;
}

/**
 * Generous, because `after` runs inside this budget: the response goes back to
 * Stripe immediately, but the deferred reconcile still needs room to finish.
 * Without it the platform default could cut the sweep off mid-way — leaving
 * some members paused and some not, with nothing recorded to say so.
 */
export const maxDuration = 300;

export const POST = async (req: Request) => {
  /**
   * The raw body, read exactly once. `req.json()` would discard the byte
   * sequence Stripe signed — re-serialising changes whitespace and key order,
   * and the HMAC would never match again.
   */
  const raw = await req.text();

  const event = parseStripeEvent(raw);
  if (!event) {
    return NextResponse.json({ error: "Body is not a Stripe event." }, { status: 400 });
  }

  const secret = secretFor(Boolean(event.account));
  if (!secret) {
    /**
     * Configuration required, and it says which endpoint is missing. A 200 here
     * would tell Stripe the event was accepted and stop the retries, discarding
     * events for the entire window in which the secret was absent.
     */
    return NextResponse.json(
      {
        error: {
          code: "CONFIGURATION_REQUIRED",
          message: event.account
            ? "STRIPE_CONNECT_WEBHOOK_SECRET is not set; Connect events cannot be verified."
            : "STRIPE_WEBHOOK_SECRET is not set; platform events cannot be verified.",
        },
      },
      { status: 503 },
    );
  }

  const verified = verifyStripeSignature({
    payload: raw,
    header: req.headers.get("stripe-signature"),
    secret,
  });
  if (!verified.ok) {
    /**
     * 400, and nothing is recorded: an unverified payload is not evidence of
     * anything, and writing it would let anyone fill this table.
     *
     * **The diagnosis goes to the log, never the response.** A rejected caller
     * learns only that it was rejected — telling it which secret is configured,
     * or what mode this deployment runs in, would be handing an attacker the
     * map. But the operator needs exactly that, and without it the most common
     * cause of this failure (a signing secret from the wrong *mode*, which no
     * startup check can detect because every secret looks like `whsec_…`)
     * presents as a bare "signature does not match" forever.
     */
    const key = process.env.STRIPE_SECRET_KEY ?? "";
    console.warn(
      `[stripe-webhook] rejected unverified event (${verified.reason}) — ` +
        diagnoseSignatureFailure({
          reason: verified.reason,
          claimedLivemode: typeof event.livemode === "boolean" ? event.livemode : undefined,
          isConnectEvent: Boolean(event.account),
          keyIsLive: !key.startsWith("sk_test") && !key.startsWith("rk_test"),
        }),
    );
    return NextResponse.json({ error: verified.reason }, { status: 400 });
  }

  /**
   * Claim the event. The primary key is Stripe's own id, so a redelivery
   * collides here instead of running the handler a second time — `invoice.paid`
   * processed twice is a merchant charged twice.
   *
   * `onConflictDoNothing` rather than a read-then-write: two concurrent
   * deliveries of the same event would both pass a prior existence check.
   */
  const claimed = await db
    .insert(stripeWebhookEvents)
    .values({
      id: event.id,
      type: event.type,
      stripeAccount: event.account ?? null,
      livemode: Boolean(event.livemode),
      status: "received",
      payload: event as unknown as Record<string, unknown>,
    })
    .onConflictDoNothing({ target: stripeWebhookEvents.id })
    .returning({ id: stripeWebhookEvents.id });

  if (claimed.length === 0) {
    /**
     * Already claimed — but *claimed* is not *done*, and the difference is what
     * makes the 500-so-Stripe-retries path below actually work.
     *
     * The row is written before the handler runs, so a handler that throws
     * leaves a `failed` row behind. Treating every collision as a duplicate
     * would make the retry a no-op and quietly discard the event the retry
     * existed to deliver — the 500 would look like it asked for another attempt
     * and then refuse it.
     *
     * So a `failed` row is reprocessed, and so is one left at `received` for
     * longer than this function may run: the process was cut off, or the database
     * went away and took the note of the failure with it. Treating that as done
     * lost the event for good, and with it a paid order (D75). Handlers are idempotent (`completeCheckout` returns the
     * existing order, the integration writes are upserts, and the refund
     * handlers do their reads and writes in one transaction), so a second run
     * of one that failed part-way is safe.
     */
    const [retaken] = await db
      .update(stripeWebhookEvents)
      .set({ status: "received", receivedAt: new Date(), processedAt: null, detail: null })
      .where(
        and(
          eq(stripeWebhookEvents.id, event.id),
          or(
            eq(stripeWebhookEvents.status, "failed"),
            and(
              eq(stripeWebhookEvents.status, "received"),
              lt(stripeWebhookEvents.receivedAt, new Date(Date.now() - UNFINISHED_AFTER_MS)),
            ),
          ),
        ),
      )
      .returning({ id: stripeWebhookEvents.id });
    if (!retaken) {
      const [seen] = await db
        .select({ status: stripeWebhookEvents.status })
        .from(stripeWebhookEvents)
        .where(eq(stripeWebhookEvents.id, event.id))
        .limit(1);
      /**
       * Another delivery is on it and may yet fail, so Stripe is not told it is
       * done: a 200 here would end the retries that are the way back.
       */
      if (seen?.status === "received") {
        return NextResponse.json(
          { error: "This event is still being processed.", eventId: event.id },
          { status: 503, headers: { "Retry-After": "600" } },
        );
      }
      return NextResponse.json({ ok: true, duplicate: true });
    }
  }

  /**
   * **Mode agreement, checked on a verified event** — here `livemode` is
   * Stripe's own claim rather than the payload's, because the signature covered
   * it.
   *
   * A verified event whose mode disagrees with `STRIPE_SECRET_KEY` means a real
   * endpoint is pointed at the wrong deployment: live events arriving somewhere
   * holding test keys, or the reverse. Acting on it would resolve ids against
   * the other mode's data — every lookup missing, or worse, coincidentally
   * matching an unrelated row.
   *
   * Recorded as `ignored` **with a reason** rather than dropped, which is the
   * same treatment a recognised-but-unhandled type gets. `stripe_webhook_events`
   * exists to answer "what did Stripe send and what did we do about it", and
   * this is a case where the answer needs to be findable — unlike a signature
   * failure, nothing else about it looks wrong.
   */
  const secretKey = process.env.STRIPE_SECRET_KEY ?? "";
  const keyIsLive = !secretKey.startsWith("sk_test") && !secretKey.startsWith("rk_test");
  if (Boolean(event.livemode) !== keyIsLive) {
    const detail =
      `Mode mismatch: a ${event.livemode ? "live" : "test"}-mode event reached a deployment ` +
      `configured with a ${keyIsLive ? "live" : "test"}-mode STRIPE_SECRET_KEY. Nothing was ` +
      `acted on — ids from one mode do not resolve in the other. Point this endpoint at the ` +
      `matching deployment, or fix the key.`;
    await db
      .update(stripeWebhookEvents)
      .set({ status: "ignored", detail, processedAt: new Date() })
      .where(eq(stripeWebhookEvents.id, event.id));
    console.warn(`[stripe-webhook] ${detail}`);
    /**
     * 200, not an error. The event was verified and understood; this deployment
     * is simply not its audience. A 5xx would make Stripe retry for three days
     * against a mismatch that retrying cannot fix.
     */
    return NextResponse.json({ ok: true, handled: false, reason: detail });
  }

  const handler = HANDLERS[event.type];
  if (!handler) {
    const detail = EXPECTED_TYPES.has(event.type)
      ? "Recognised, but no handler is wired for it yet (§17)."
      : "Unrecognised event type; nothing in this codebase subscribes to it.";
    await db
      .update(stripeWebhookEvents)
      .set({ status: "ignored", detail, processedAt: new Date() })
      .where(eq(stripeWebhookEvents.id, event.id));
    return NextResponse.json({ ok: true, handled: false, reason: detail });
  }

  try {
    const result = await handler(event);
    const changed = result.changed !== false;
    await db
      .update(stripeWebhookEvents)
      .set({
        status: changed ? "processed" : "ignored",
        /** `ignored` must carry a reason — the database enforces it too. */
        detail: result.detail ?? (changed ? null : "Handler made no change."),
        processedAt: new Date(),
      })
      .where(eq(stripeWebhookEvents.id, event.id));
    return NextResponse.json({
      ok: true,
      handled: changed,
      ...(changed ? {} : { reason: result.detail ?? "Handler made no change." }),
    });
  } catch (e) {
    const detail = (e instanceof Error && e.message) || "handler threw";
    try {
      await db
        .update(stripeWebhookEvents)
        .set({ status: "failed", detail, processedAt: new Date() })
        .where(eq(stripeWebhookEvents.id, event.id));
    } catch (lost) {
      // Often the same outage. The row stays `received`, which a later retry takes over.
      console.error("[stripe-webhook] could not record a failure", event.id, lost);
    }

    /**
     * **500, so Stripe retries.** This is the opposite of the SES webhook, and
     * for a good reason: SNS disables a subscription after an hour of failures,
     * so dropping one bounce beats losing every future one. Stripe instead
     * retries with backoff for three days and surfaces the failure in its
     * dashboard — so a transient error here is worth another attempt, and
     * swallowing it would lose a payment event permanently.
     *
     * The row already records the failure, so the retry is visible either way.
     */
    console.error("[stripe-webhook] handler failed", event.type, detail);
    return NextResponse.json({ error: "handler failed", eventId: event.id }, { status: 500 });
  }
};
