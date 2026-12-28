import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { canDeliverTo } from "@/lib/address";
import { recordShopEvent } from "@/lib/analytics/record";
import { MAX_AMOUNT_MINOR } from "@markii/renderer/money";
import { handler, shopperBadRequest, shopperConflict, tenantBaseUrl, parseJson } from "@/lib/api";
import { shopperWords } from "@/lib/i18n/error-language";
import { saleFeeFor, splitSale, totalFee, withoutFee } from "@/lib/billing/sale-fee";
import { currentCustomerId } from "@/lib/auth/shopper";
import {
  assertPurchasable,
  identifyShopper,
  loadCart,
  loadStore,
} from "@/lib/commerce/cart";
import { deliveryForOrder } from "@/lib/commerce/delivery";
import { limitedPerCustomer } from "@/lib/commerce/discounts";
import { assertCartAccess, recurringMembershipInCart } from "@/lib/commerce/memberships";
import { completeCheckout, failCheckout } from "@/lib/commerce/orders";
import { snapshotLines } from "@/lib/commerce/pricing";
import { assertDiscountsFree, callOffOtherUses } from "@/lib/commerce/discount-holds";
import { callOffEarlierCheckouts, lockReplaced, releaseReplaced } from "@/lib/commerce/replaced-checkouts";
import {
  RESERVATION_TTL_MS,
  reserveForSession,
  sweepExpiredReservations,
} from "@/lib/commerce/reservations";
import { checkoutSessions, db, orders } from "@/lib/db";
import { rememberCartLanguage, shopperLanguage } from "@/lib/i18n/cart";
import { startPayment } from "@/lib/payments";

/**
 * `POST /api/checkout/session` (§18.4) — open a checkout for a cart.
 *
 * This is the moment three things happen together and must not come apart:
 * the price is recomputed and **frozen**, stock is **reserved**, and a payment
 * is started on the chosen rail. Reservation and session creation share one
 * transaction, so a checkout can never exist holding no stock, and stock can
 * never be held by a checkout that failed to open.
 *
 * A `provisional` total cannot open a checkout. Tax and shipping are not
 * calculable yet (§18.6), so a store selling shippable goods gets a clear
 * refusal instead of an under-collected total the merchant would eat.
 *
 * **When nothing is due the order is placed here** (D96), and the answer carries
 * it. Stripe refuses a payment of zero, so there is no payment to start.
 */
const schema = z.object({
  cartToken: z.string().min(1).max(200),
  /** Omitted, it is card — unless the store takes only x402 (D58). */
  rail: z.enum(["stripe", "x402"]).optional(),
  email: z.email().max(255).optional(),
});

export const POST = handler(async (req, { params }) => {
  const { site: slug } = await params;
  const site = await loadStore(slug);
  await assertPurchasable(site);

  const { rail: askedRail, ...body } = schema.parse(parseJson((await req.text()) || "{}"));
  const x402Only = site.paymentProviders.x402 && !site.paymentProviders.stripe;
  const input = { ...body, rail: askedRail ?? (x402Only ? ("x402" as const) : ("stripe" as const)) };
  /** The language checkout opens in is the one the order's mail is written in (D55). */
  let cart = await rememberCartLanguage(await loadCart(site, input.cartToken), await shopperLanguage(site));

  /**
   * Claim the cart for the signed-in shopper before the session freezes its
   * `customerId`. Done here rather than at cart creation because signing in
   * *after* filling a basket is the ordinary order of events. The email address
   * goes on with it, and a discount either one rules out stops here (D99).
   */
  const known = await identifyShopper(site, cart, input.email);
  cart = known.cart;
  const priced = known.priced;
  if (priced.lines.length === 0) throw shopperBadRequest("cartEmpty");

  /** Nothing to pay, so it does not matter which payments the store takes. */
  const free = priced.totalState === "final" && priced.totalMinor === 0;
  if (!free && !site.paymentProviders[input.rail]) {
    throw shopperConflict("railNotAccepted", { rail: input.rail });
  }

  /**
   * Re-check the membership gate (§18.9) **before** payment starts, not after.
   *
   * `addLine` already refused anything the shopper could not access, but a
   * membership can lapse between filling a cart and paying for it. Checking here
   * is the last point where a refusal costs nobody anything; the same check at
   * completion would take money on the x402 rail — which settles irreversibly —
   * and then decline to hand over the goods.
   *
   * **Whose membership:** the shopper signed in here, or else the customer the
   * cart was claimed for when its lines were added — how a member sent from an
   * exported storefront (D53) checks out on this host without a session on it.
   * Either way the tiers are read now, so a lapse since is still refused.
   */
  await assertCartAccess(site.id, priced.lines, (await currentCustomerId(site.id)) ?? cart.customerId);

  /**
   * A recurring membership (§18.9) does not settle through a PaymentIntent — it
   * settles through Stripe's own subscription invoice — so a cart holding one
   * alongside anything else would need two payments for one basket.
   *
   * Refused **here**, before stock is reserved or a payment opened, because this
   * is the last point where a refusal costs nobody anything. It throws a `409`
   * naming the product, so the shopper knows what to remove.
   */
  const recurring = await recurringMembershipInCart(
    site.id,
    priced.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
  );
  if (recurring) {
    /**
     * Sent to the subscription route rather than charged once here. A single
     * PaymentIntent for something sold as a subscription would give the shopper
     * one period and never renew it, while the storefront said otherwise — the
     * fabricated-success rule applied to a purchase.
     *
     * A `409` with the destination, not a redirect: the two routes return
     * different shapes (a client secret confirmed against the *merchant's*
     * account, not a PaymentIntent), so a client that followed a 3xx blindly
     * would read fields that are not there.
     */
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "useSubscriptionCheckout", { product: recurring.name }),
          details: {
            productId: recurring.productId,
            interval: recurring.interval,
            /** Where this cart actually checks out. */
            useEndpoint: `/_sites/${slug}/api/checkout/subscription`,
            resolution:
              `POST the same cartToken to /_sites/${slug}/api/checkout/subscription. It returns a ` +
              "client secret to confirm in Stripe Elements against the store's own account.",
          },
        },
      },
      { status: 409 },
    );
  }

  if (priced.issues.length > 0) {
    throw shopperConflict("cartHasIssues");
  }

  /** More than can be stored, and more than nearly any card would pay (D136). */
  if (priced.totalMinor > MAX_AMOUNT_MINOR || priced.subtotalMinor > MAX_AMOUNT_MINOR) throw shopperConflict("orderTooLarge");

  /** A guest's membership is held for their address (D89), so there has to be one. */
  const guestMembership = cart.customerId === null && priced.lines.some((l) => l.grantsMembership);
  if (guestMembership && !cart.email) throw shopperConflict("membershipNeedsEmail");

  /**
   * The honest refusal. `provisional` means a component of the total could not
   * be calculated, and charging a total that is missing tax or shipping bills
   * the shopper an amount nobody can stand behind.
   */
  if (priced.totalState !== "final") {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "shippingNotConfigured"),
          details: {
            missing: ["shipping"],
            note: priced.shipping.note,
            resolution:
              "Configure shipping zones and rates in the dashboard. Until then this store " +
              "cannot quote a total it can honour, and charging zero shipping would leave the " +
              "merchant paying the cost.",
          },
        },
      },
      { status: 409 },
    );
  }

  /**
   * A rate is quoted from as little as a country, so a total can be final with
   * nowhere to send the parcel (D88). Asked for before anything is charged.
   */
  if (priced.shippingState !== "not_required" && !canDeliverTo(cart.shippingAddress)) {
    throw shopperConflict("deliveryAddressNeeded");
  }

  /** Where the order goes, and what a "once per customer" code is held to for a guest. */
  if (free && !cart.email) throw shopperConflict("freeOrderNeedsEmail");
  if (!cart.email && cart.customerId === null && (await limitedPerCustomer(site.id, priced.discounts.map((d) => d.discountId)))) {
    throw shopperConflict("freeOrderNeedsEmail");
  }

  /**
   * A cart has one open checkout. Any earlier one is called off here — after
   * every refusal above, so a request that was never going to open a checkout
   * does not cost the shopper the one they have.
   */
  const replaced = await callOffEarlierCheckouts(site, cart);
  /** And so has a limited discount: this person's older checkouts with it, in any cart, make way (D99, D109). */
  const discountIds = priced.discounts.map((d) => d.discountId);
  const freed = await callOffOtherUses(site, cart, discountIds);

  /**
   * Minted before the payment starts, because on the card rail it *is* the
   * idempotency key: a retried session creation reuses the same PaymentIntent
   * rather than opening a second authorisation on the shopper's card.
   */
  const sessionId = randomUUID();

  /** Markii's fee on this sale (D59), out of what the merchant receives. Card only: nothing can take one from x402. */
  const lines = snapshotLines(priced);
  const salesFee =
    input.rail === "stripe" && !free
      ? await saleFeeFor(db, {
          orgId: site.orgId,
          currency: priced.currency,
          saleMinor: await splitSale(db, lines, priced.discount.amountMinor),
          production: site.status === "live",
        })
      : null;

  const payment = free
    ? null
    : await startPayment({
        rail: input.rail,
        orgId: site.orgId,
        siteWallet: site.walletAddress,
        charge: {
          amountMinor: priced.totalMinor,
          salesFeeMinor: totalFee(salesFee),
          currency: priced.currency,
          sessionId,
          siteId: site.id,
          email: cart.email,
        },
      });
  // Only Stripe knows the smallest payment this store can take, so it is asked and its answer is worded (D143).
  if (payment && !payment.ok && payment.code === "amount_too_small") {
    throw shopperConflict("totalTooSmall", {}, { reason: "amount_too_small" });
  }
  if (payment && !payment.ok) {
    // Refused before anything is reserved — a shopper who cannot pay must not
    // be holding the last unit of someone else's order.
    return NextResponse.json(
      { error: { code: "CONFLICT", message: payment.message, details: payment } },
      { status: 409 },
    );
  }

  /**
   * The PaymentIntent id, stored so the webhook can find this checkout when
   * Stripe reports the payment. `payment_reference` is uniquely indexed, which
   * is what stops one intent settling two sessions.
   *
   * If the reservation below fails, this intent is orphaned. It is never
   * confirmed, so no money moves and Stripe expires it on its own — preferable
   * to a cancellation call that can itself fail and leave a worse mess.
   */
  const paymentIntentId =
    typeof payment?.instructions.paymentIntentId === "string"
      ? payment.instructions.paymentIntentId
      : null;

  // Gives back what abandoned checkouts held, in the ledger. The counts above ignored it already.
  await sweepExpiredReservations();

  const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS);

  await db.transaction(async (tx) => {
    await tx.insert(checkoutSessions).values({
      id: sessionId,
      cartId: cart.id,
      siteId: site.id,
      customerId: cart.customerId,
      email: cart.email,
      provider: free ? "free" : input.rail,
      subtotalMinor: priced.subtotalMinor,
      discountMinor: priced.discount.amountMinor,
      taxMinor: priced.tax.amountMinor,
      shippingMinor: priced.shipping.amountMinor,
      totalMinor: priced.totalMinor,
      currency: priced.currency,
      shippingAddress: cart.shippingAddress ?? null,
      shippingMethod: priced.shippingMethod,
      appliedDiscounts: priced.discounts.map((d) => ({
        discountId: d.discountId,
        code: d.code,
        amountMinor: d.amountMinor,
      })),
      // Frozen with the quote, for the same reason the amounts are: these
      // become the order's lines, and lines that do not sum to the subtotal
      // charged are a refund that returns the wrong money (§18.7).
      lineSnapshot: lines,
      salesFee: salesFee && payment?.salesFeeTaken === false ? withoutFee(salesFee) : salesFee,
      /**
       * Frozen for the same reason the amounts are (§18.6). The cart's own
       * cached calculation moves the moment the shopper edits their basket, so
       * the merchant's Stripe Tax transaction has to be created from the
       * calculation that produced `taxMinor` here — not from whatever the cart
       * holds by the time the payment lands.
       */
      taxCalculationId: priced.taxCalculationId,
      paymentReference: paymentIntentId,
      stripeAccountId:
        typeof payment?.instructions.accountId === "string" ? payment.instructions.accountId : null,
      expiresAt,
    });
    /** Every row this changes is locked in one order, sessions then discounts then stock, as a free order does. */
    await lockReplaced(tx, [...replaced.closed, ...freed.closed]);
    await assertDiscountsFree(tx, cart, discountIds, freed);
    await releaseReplaced(tx, replaced);
    await releaseReplaced(tx, freed);
    await reserveForSession(tx, { id: sessionId, cartId: cart.id, expiresAt }, lines);
  });
  await recordShopEvent("checkout", cart);

  const [opened] = await db
    .select()
    .from(checkoutSessions)
    .where(eq(checkoutSessions.id, sessionId))
    .limit(1);

  let session = opened;
  let orderNumber: number | null = null;
  if (free) {
    try {
      const done = await completeCheckout({ session, paymentReference: null, userAgent: req.headers.get("user-agent") });
      session = { ...session, status: "completed", orderId: done.orderId };
      const [order] = await db.select({ number: orders.number }).from(orders).where(eq(orders.id, done.orderId)).limit(1);
      orderNumber = order.number;
    } catch (e) {
      // Nobody paid, so nothing is owed: give the stock back and say why.
      await failCheckout(sessionId, "a free order could not be placed");
      throw e;
    }
  }

  return NextResponse.json(
    {
      id: session.id,
      status: session.status,
      rail: session.provider,
      currency: session.currency,
      subtotalMinor: session.subtotalMinor,
      discountMinor: session.discountMinor,
      taxMinor: session.taxMinor,
      shippingMinor: session.shippingMinor,
      totalMinor: session.totalMinor,
      /** The frozen quote. These are the numbers the shopper agreed to. */
      amountsAreFinal: true,
      /** The address a guest's membership will wait for (D89). Null when signed in, or when there is none. */
      membershipHeldFor: guestMembership ? cart.email : null,
      payment: payment?.instructions ?? {},
      /** Set when nothing was due: the order is placed, and there is nothing to complete. */
      orderId: session.orderId,
      ...(session.orderId != null
        ? { orderNumber, delivery: await deliveryForOrder(db, session.orderId, tenantBaseUrl(slug)) }
        : {}),
      expiresAt: session.expiresAt.toISOString(),
    },
    { status: 201 },
  );
});
