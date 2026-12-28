import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, shopperBadRequest, shopperConflict, shopperNotFound, parseJson } from "@/lib/api";
import { shopperWords } from "@/lib/i18n/error-language";
import { currentCustomerId } from "@/lib/auth/shopper";
import { feePercent, saleFeeFor, totalFee } from "@/lib/billing/sale-fee";
import { assertPurchasable, identifyShopper, loadCart, loadStore } from "@/lib/commerce/cart";
import {
  askForCard,
  createMembershipSubscription,
  discountsNote,
  endMembershipSubscription,
  ensureShopperCustomer,
  recurringPrice,
  savedCard,
  shopperSubscriptions,
  type MembershipBillingFailure,
} from "@/lib/commerce/membership-billing";
import { prepareSubscription } from "@/lib/commerce/membership-checkout";
import { recurringMembershipInCart } from "@/lib/commerce/memberships";
import { callOffOtherUses } from "@/lib/commerce/discount-holds";
import { recordMembershipRedemptions } from "@/lib/commerce/discounts";
import type { PricedCart } from "@/lib/commerce/pricing";
import { lockReplaced, releaseReplaced } from "@/lib/commerce/replaced-checkouts";
import { taxSettingsFor } from "@/lib/commerce/tax";
import { customers, db } from "@/lib/db";
import { getIntegration } from "@/lib/integrations";
import { matchedPublishableKey } from "@/lib/stripe-mode";

/**
 * `POST /_sites/{slug}/api/checkout/subscription` (§18.9) — buy a recurring
 * membership.
 *
 * **Separate from `/checkout/session` on purpose.** That route opens a
 * PaymentIntent for a fixed total and reserves stock; a subscription does
 * neither. It settles through Stripe's own recurring invoice, has no stock, and
 * its "total" repeats forever. Forking inside one route would mean two
 * incompatible payment shapes behind one contract, and the branch that did not
 * apply would still be reading the other's fields.
 *
 * **The subscription lives on the merchant's connected account** — shopper pays
 * merchant, less Markii's sales fee (D4, D59), same as a one-off card sale.
 *
 * **Nothing here grants the membership.** The subscription starts `incomplete`
 * until the shopper confirms payment in Elements, and the Connect `invoice.paid`
 * webhook is what creates and extends the membership. Granting on creation would
 * hand out access before the card was charged — the free-goods bug, in a
 * recurring costume that keeps giving.
 *
 * **When the first payment is free this is called twice** (D114). The first answer
 * has `saveCard: true` and a secret to save a card with, and nothing exists yet. The
 * second call names the saved card, everything is checked again, and only then is
 * the subscription made. Stripe reports its first invoice, for nothing, as paid,
 * so the membership is granted the same way as any other.
 *
 * That is also why no membership row is written here. There is no honest state
 * for "exists but not yet paid": `revoked` means the merchant took it away and
 * a far-future `startsAt` is a fiction. The subscription carries the customer
 * and product in its metadata, and the webhook resolves the tier from those.
 */

const bodySchema = z.object({
  cartToken: z.string().min(1).max(200),
  email: z.email().max(255).optional(),
  /** Sent the second time, when the first payment is free: the card has been saved with this. */
  setupIntentId: z.string().regex(/^seti_\w+$/).max(255).optional(),
});

/** Stripe's refusal, in the storefront's own error shape. */
/**
 * A billing failure as a response. Markii's own "no card payments" sentence is
 * said in the shopper's language (D55); anything Stripe wrote stays Stripe's.
 */
async function refuse(failure: MembershipBillingFailure, site: { defaultLanguage: string; languages: string[] | null }) {
  const message =
    failure.code === "configuration_required" ? await shopperWords(site, "cardPaymentsUnavailable") : failure.message;
  return NextResponse.json(
    {
      error: {
        code: failure.code === "configuration_required" ? "CONFIGURATION_REQUIRED" : "CONFLICT",
        message,
        ...(failure.resolution ? { details: { resolution: failure.resolution } } : {}),
      },
    },
    { status: failure.code === "configuration_required" ? 503 : 409 },
  );
}

/**
 * Markii's sales fee on the first payment (D59), as the share of the invoice
 * Stripe takes. Tax is in the invoice total and never in the fee's base, so the
 * share is worked out against the total the shopper was quoted. Renewals are set
 * exactly, one by one, when Stripe drafts them (`invoice.created`).
 */
async function firstInvoiceFeePercent(
  site: { orgId: string; status: string },
  priced: PricedCart,
  amountMinor: number,
): Promise<number> {
  const fee = await saleFeeFor(db, {
    orgId: site.orgId,
    currency: priced.currency,
    saleMinor: { physical: 0, digital: amountMinor },
    production: site.status === "live",
  });
  return feePercent(totalFee(fee), Math.max(priced.totalMinor, amountMinor + priced.tax.amountMinor));
}

export const POST = handler(async (req, { params }) => {
  const { site: slug } = await params;
  const site = await loadStore(slug);
  await assertPurchasable(site);

  const raw = await req.text();
  const input = bodySchema.parse(raw ? parseJson(raw) : {});

  let cart = await loadCart(site, input.cartToken);
  if (!cart) throw shopperNotFound("cartNotFound");

  /**
   * Claim the cart for the signed-in shopper before anything else, exactly as
   * the one-off route does — signing in *after* filling a basket is the ordinary
   * order of events, and a subscription with no customer attached has nobody to
   * give the membership to.
   */
  const known = await identifyShopper(site, cart);
  cart = known.cart;
  const priced = known.priced;
  if (priced.lines.length === 0) throw shopperBadRequest("cartEmpty");

  /**
   * The same guard the one-off route uses, so the two cannot disagree about what
   * a subscription cart may contain. It throws on a mixed basket or a quantity
   * above one; a `null` here means this cart belongs on the other route.
   */
  const recurring = await recurringMembershipInCart(
    site.id,
    priced.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
  );
  if (!recurring) {
    throw shopperBadRequest("noRecurringMembership");
  }

  /** As on the one-off route: a cart with no option chosen has no price to subscribe at (D90). */
  if (priced.issues.length > 0) throw shopperConflict("cartHasIssues");

  /**
   * **Stripe Tax on the subscription, or nothing taxes the renewals** (§18.6).
   *
   * A one-off checkout is taxed by `priceCart` at the moment of sale. A
   * subscription has no such moment after the first: Stripe invoices it months
   * later, and nothing in Markii runs on a clock to meet it. So the store's tax
   * provider has to be handed to Stripe once, at creation, and left there.
   *
   * **A `manual`-rate store cannot sell one.** Markii's own rates exist only
   * where Markii is in the request, and it never is for a renewal. Selling the
   * membership anyway would tax the first month and silently stop, which is the
   * shape of failure §18.6 refuses over: the merchant would owe tax they never
   * charged, and nothing would tell them.
   *
   * **One marked not taxable has no tax to lose** (D60), so it sells on any store
   * and its renewals are created without Stripe Tax.
   */
  const tax = await taxSettingsFor(site.id);
  if (tax.provider === "manual" && !priced.nothingTaxable) {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "renewalsNeedStripeTax"),
          details: {
            resolution:
              "Renewals are invoiced by Stripe months later, so they can only be taxed by Stripe " +
              "Tax. Switch this store's tax provider to Stripe Tax in Settings → Tax, mark this " +
              "membership not taxable if no tax is due on it, or sell it as a one-off product.",
          },
        },
      },
      { status: 409 },
    );
  }

  /**
   * **A subscription needs a shopper account**, and this is the one place that
   * is a hard requirement rather than a convenience. The membership hangs off a
   * `customers` row, and a renewal arriving months later has no browser session
   * to attach itself to — a guest subscription would be a recurring charge with
   * nobody to give the access to.
   *
   * The account is the shopper signed in here, or else the customer the cart
   * was claimed for as its lines were added — a member sent from an exported
   * storefront (D53), whose server named them with the store's key.
   */
  const customerId = (await currentCustomerId(site.id)) ?? cart.customerId;
  if (customerId === null) {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "signInForMembership"),
          details: {
            /** What a client acts on — the island offers the account page on it, never on the wording. */
            reason: "sign_in_required",
            resolution: `Sign in or create an account at /_sites/${slug}, then check out again.`,
          },
        },
      },
      { status: 409 },
    );
  }

  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!customer) throw shopperNotFound("customerNotFound");

  /**
   * The merchant's own Stripe account. Connected is not the same as able to take
   * money — `chargesEnabled` is the honest gate, the same one the card rail
   * uses.
   */
  const connection = await getIntegration(site.orgId, "stripe");
  if (connection?.status !== "connected" || !connection.config.accountId) {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "membershipsUnavailable"),
          details: { resolution: "The store owner needs to connect Stripe in Settings → Payments." },
        },
      },
      { status: 409 },
    );
  }
  if (connection.config.chargesEnabled !== "true") {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "paymentsNotReady"),
          details: { resolution: "Stripe has not finished verifying the store owner's account." },
        },
      },
      { status: 409 },
    );
  }
  const accountId = connection.config.accountId;

  const publishableKey = matchedPublishableKey();
  if (!publishableKey) {
    /**
     * Refused before a subscription exists. Elements cannot mount without a
     * key, or with one from the other Stripe mode, and opening a subscription
     * the shopper has no way to confirm leaves an `incomplete` subscription on
     * the merchant's account for a purchase that never happened.
     */
    return NextResponse.json(
      {
        error: {
          code: "CONFIGURATION_REQUIRED",
          message: await shopperWords(site, "cardNotConfigured"),
          details: {
            resolution:
              "Card payments need additional platform configuration. Contact the store owner.",
          },
        },
      },
      { status: 503 },
    );
  }

  /**
   * The line's own price, frozen by `priceCart`, rather than anything the client
   * sent. §18.4's non-negotiable rule: a client-supplied amount is never
   * trusted, and a subscription would repeat the mistake monthly.
   */
  const line = priced.lines.find((l) => l.productId === recurring.productId);
  if (!line) throw shopperConflict("membershipLineVanished");
  const amountMinor = Math.round(line.unitPriceMinor);
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
    throw shopperConflict("membershipUnpriced");
  }

  /**
   * Stripe Tax locates the shopper from the **customer**, not the cart — there
   * is no cart at renewal time. Without a location Stripe refuses the invoice
   * outright, so this is refused here, before a subscription exists, rather than
   * on invoice one with the shopper watching.
   */
  const taxAddress = cart.shippingAddress ?? null;
  /** The store's own choice, carried to the only party that can act on it. */
  const automaticTax = tax.provider === "stripe" && !priced.nothingTaxable;
  if (automaticTax && !taxAddress?.country) {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "addressNeeded"),
          details: {
            resolution:
              "This store calculates tax with Stripe Tax, which needs to know where you are — " +
              "add an address to your cart and check out again.",
          },
        },
      },
      { status: 409 },
    );
  }

  /** Only those that take something off, each for as long as the merchant chose (D94). */
  const discounts = priced.discounts
    .filter((d) => d.amountMinor > 0)
    .map((d) => ({
      discountId: d.discountId,
      name: d.code ?? d.title,
      amountMinor: d.amountMinor,
      every: d.renewingMemberships === "every",
    }));
  const firstPaymentMinor = amountMinor - priced.discount.amountMinor;
  const free = firstPaymentMinor === 0;

  const answer = {
    publishableKey,
    /** Direct on the merchant's account — Elements needs it to confirm there. */
    stripeAccount: accountId,
    tier: { id: recurring.tierId, productId: recurring.productId, name: recurring.name },
    interval: recurring.interval,
    /** The first payment, before any tax added to it. */
    amountMinor: firstPaymentMinor,
    /** Each payment after it, likewise. */
    renewalAmountMinor: priced.renewal?.amountMinor ?? amountMinor,
    currency: priced.currency,
    /**
     * Stated so no storefront can imply access has started. The membership is
     * granted by the `invoice.paid` webhook once the shopper confirms, not by
     * this response.
     */
    membershipGranted: false,
  };
  const started = (subscription: { id: string; status: string }) =>
    NextResponse.json(
      {
        subscriptionId: subscription.id,
        status: subscription.status,
        saveCard: false,
        clientSecret: null,
        ...answer,
        /** Whatever the cart would cost now: this membership started free. */
        amountMinor: 0,
        note: "The membership has started and nothing was charged. Access begins once Stripe reports it.",
      },
      { status: 201 },
    );

  if (input.setupIntentId) {
    /**
     * Asked again because the answer was lost on the way. It has started, whatever
     * the cart says now: its discount may read as used, by this very membership.
     */
    if (customer.stripeCustomerId) {
      const listed = await shopperSubscriptions(accountId, customer.stripeCustomerId);
      if (!listed.ok) return refuse(listed, site);
      const mine = listed.subscriptions.find((s) => s.setupIntentId === input.setupIntentId);
      if (mine && (mine.status === "active" || mine.status === "trialing")) return started(mine);
    }
    if (!free) throw shopperConflict("freeStartChanged", {}, { reason: "free_start_changed" });
  }

  /** Priced for what this cart shows now: this option, amount and tax setting. */
  const price = await recurringPrice(accountId, recurring.name, {
    productId: recurring.productId,
    amountMinor,
    currency: priced.currency,
    interval: recurring.interval,
    pricesIncludeTax: tax.pricesIncludeTax,
    /** Left out where Stripe Tax is off, so a mistyped code cannot refuse a sale it plays no part in. */
    taxCode: automaticTax ? (priced.lineTaxCodes[priced.lines.indexOf(line)] ?? tax.defaultTaxCode) : null,
  });
  if (!price.ok) return refuse(price, site);
  const { priceId } = price;

  const shopper = await ensureShopperCustomer({
    accountId,
    customerId: customer.id,
    existingStripeCustomerId: customer.stripeCustomerId,
    email: input.email ?? customer.email,
    name: [customer.firstName, customer.lastName].filter(Boolean).join(" ") || null,
    address: automaticTax ? taxAddress : null,
  });
  if (!shopper.ok) return refuse(shopper, site);

  /**
   * Persisted **before** the subscription is created, so a failure below still
   * leaves the id recorded and the retry reuses this customer. Losing it would
   * mint a second Stripe customer once the idempotency window passed, and the
   * shopper's saved card would sit on the one not being billed.
   */
  if (shopper.stripeCustomerId !== customer.stripeCustomerId) {
    await db
      .update(customers)
      .set({ stripeCustomerId: shopper.stripeCustomerId, updatedAt: new Date() })
      .where(eq(customers.id, customer.id));
  }

  /**
   * **One renewing subscription per tier.** Without this a member who bought
   * again was charged for both every period, and Markii kept only the newer id,
   * so neither they nor the merchant could stop the older one from here.
   */
  const prepared = await prepareSubscription({
    orgId: site.orgId,
    siteId: site.id,
    accountId,
    stripeCustomerId: shopper.stripeCustomerId,
    customerId: customer.id,
    tierId: recurring.tierId,
    priceId,
    automaticTax,
    discounts: discountsNote(discounts),
  });
  if (!prepared.ok) return refuse(prepared, site);
  if (prepared.refuse) {
    /** A client acts on `reason`, never on the wording. */
    throw shopperConflict("alreadySubscribed", { product: recurring.name }, { reason: "already_subscribed" });
  }

  /** This person's other open checkouts with a discount they have no uses left for make way for this one (D99). */
  const freed = await callOffOtherUses(site, cart, discounts.map((d) => d.discountId), prepared.reuse?.id);
  if (freed.release.length > 0) {
    await db.transaction(async (tx) => {
      await lockReplaced(tx, freed.closed);
      await releaseReplaced(tx, freed);
    });
  }

  if (free) {
    const terms = [priceId, automaticTax ? "tax" : "notax", discountsNote(discounts)].join(" ");
    if (!input.setupIntentId) {
      const asked = await askForCard({ accountId, stripeCustomerId: shopper.stripeCustomerId, terms });
      if (!asked.ok) return refuse(asked, site);
      return NextResponse.json(
        {
          subscriptionId: null,
          status: "card_needed",
          saveCard: true,
          clientSecret: asked.clientSecret,
          ...answer,
          note:
            "The first payment is free. Save a card with this secret, then send the same request again with " +
            "setupIntentId to start the membership. Nothing has started and nothing is charged until then.",
        },
        { status: 201 },
      );
    }

    const saved = await savedCard({
      accountId,
      stripeCustomerId: shopper.stripeCustomerId,
      setupIntentId: input.setupIntentId,
      terms,
    });
    if (!saved.ok) return refuse(saved, site);
    if (!saved.card) throw shopperConflict("cardNotSaved");
    if (!saved.sameTerms) throw shopperConflict("freeStartChanged", {}, { reason: "free_start_changed" });

    const made = await createMembershipSubscription({
      accountId,
      stripeCustomerId: shopper.stripeCustomerId,
      priceId,
      customerId: customer.id,
      productId: recurring.productId,
      automaticTax,
      after: prepared.after,
      salesFeePercent: 0,
      currency: priced.currency,
      discounts,
      card: saved.card,
    });
    if (!made.ok) return refuse(made, site);
    /**
     * Counted now, not when Stripe reports the invoice: nobody waits for a payment
     * here, so the next person would find the discount's last use still free. The
     * webhook records the same use, once between them.
     */
    await recordMembershipRedemptions(db, {
      siteId: site.id,
      customerId: customer.id,
      subscriptionId: made.subscription.subscriptionId,
      applied: discounts,
    }).catch((e) => console.error(`[membership] free start ${made.subscription.subscriptionId}: use not recorded yet`, e));
    return started({ id: made.subscription.subscriptionId, status: made.subscription.status });
  }

  const subscription = prepared.reuse
    ? { ok: true as const, subscription: { ...prepared.reuse, subscriptionId: prepared.reuse.id } }
    : await createMembershipSubscription({
        accountId,
        stripeCustomerId: shopper.stripeCustomerId,
        priceId,
        customerId: customer.id,
        productId: recurring.productId,
        automaticTax,
        after: prepared.after,
        salesFeePercent: await firstInvoiceFeePercent(site, priced, firstPaymentMinor),
        currency: priced.currency,
        discounts,
      });
  if (!subscription.ok) return refuse(subscription, site);

  if (!subscription.subscription.clientSecret) {
    /**
     * No secret means the shopper has no way to pay, so the subscription cannot
     * complete. Reported rather than returned as a success — a storefront that
     * showed "subscribed" here would be claiming a payment that never happened.
     *
     * Ended as well: below Stripe's smallest charge it starts at once and unpaid,
     * and would go on to bill a shopper who was told it had failed.
     */
    await endMembershipSubscription(accountId, subscription.subscription.subscriptionId);
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "noPaymentConfirmation"),
          details: { subscriptionId: subscription.subscription.subscriptionId },
        },
      },
      { status: 409 },
    );
  }

  return NextResponse.json(
    {
      subscriptionId: subscription.subscription.subscriptionId,
      status: subscription.subscription.status,
      saveCard: false,
      /** Confirmed in Stripe-hosted Elements. Card data never reaches Markii. */
      clientSecret: subscription.subscription.clientSecret,
      ...answer,
      note:
        "Confirm the payment to start the membership. Access begins once Stripe reports the " +
        "first invoice paid.",
    },
    { status: 201 },
  );
});
