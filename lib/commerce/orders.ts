import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { shopperConflict } from "../api";
import {
  cartLines,
  carts,
  checkoutSessions,
  db,
  discountRedemptions,
  discounts,
  inventoryReservations,
  orderEvents,
  orderLines,
  orders,
  organizations,
  sites,
  usageRecords,
  type CheckoutSession,
  type DbHandle,
} from "../db";
import { formatMinor } from "@markii/renderer/money";
import { collectsPerSale, describeSaleFee } from "../billing/sale-fee";
import { paymentAccount } from "../payments/accounts";
import { createTaxTransaction } from "../payments/stripe-tax";
import { ownOrAllocated } from "./allocation";
import { deliverableItems, issueDelivery } from "./delivery";
import { recordRedemptions } from "./discounts";
import { linesShip } from "./fulfillment";
import { grantMembershipsForOrder } from "./memberships";
import { netSalesByClass, type ProductClass } from "./product-class";
import { recordedAddOns, takeCountedStock } from "./add-ons";
import { consumeForSession, releaseForSession } from "./reservations";
import { sendNewOrderMail } from "../email/new-order";
import { sendCompletionMail } from "../email/receipts";

/**
 * The single order pipeline (§18.4).
 *
 * `docs/BACKEND.md` §4: the usage record is written on order completion "both
 * for card checkout *and* the existing x402 path, which must flow into the same
 * order pipeline." That is the whole reason this module exists rather than each
 * rail creating its own order. Payment rails are peers (`CLAUDE.md`); what they
 * are peers *at* is this function.
 *
 * Everything below the payment happens in one transaction — order row, stock
 * consumption, usage record, cart conversion. A sale that records an order but
 * not its metering event is a sale the threshold meter never sees, and §17 says
 * usage is "written at event time, never derived later", so there is no later
 * pass that could repair it.
 */

export type CompletionInput = {
  session: CheckoutSession;
  /** Stripe PaymentIntent id or the on-chain transaction hash. Null only when nothing was due (D96). */
  paymentReference: string | null;
  /** Wallet or card holder, when the rail exposes one. */
  payerReference?: string | null;
  userAgent?: string | null;
  agentName?: string | null;
};

/**
 * Whether a sale counts toward billing.
 *
 * Test never counts (§17), and the no-fabrication rule makes this stricter than
 * it looks: a store that is not `live` is not making production sales, and a
 * payment accepted with verification disabled is not a payment, and neither is
 * x402's test-network USDC. Any of them makes the record `test`, so demo traffic and the seed can never inflate a real
 * merchant's threshold meter.
 */
export function environmentFor(opts: {
  provider: CheckoutSession["provider"];
  siteStatus: string;
  paymentVerified: boolean;
}): "test" | "production" {
  // It settles on a test network, so nobody was paid (D86).
  if (opts.provider === "x402") return "test";
  if (opts.siteStatus !== "live") return "test";
  if (!opts.paymentVerified) return "test";
  return "production";
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The fee this checkout settled per class, or null when the merchant is billed monthly. */
async function settledFee(
  tx: Tx,
  orgId: string,
  session: CheckoutSession,
): Promise<Record<ProductClass, number> | null> {
  if (session.salesFee) {
    return { physical: session.salesFee.physical.feeMinor, digital: session.salesFee.digital.feeMinor };
  }
  if (session.provider !== "x402") return null;
  const [org] = await tx
    .select({ planId: organizations.planId, feeCollection: organizations.feeCollection })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  return org && collectsPerSale(org) ? { physical: 0, digital: 0 } : null;
}

/**
 * Writes the metering event for an order (§17).
 *
 * Converts to the org's billing currency only when no conversion is needed. No
 * FX provider is wired, so a differing currency stores `null` — a visible gap
 * the meter must report rather than an invented rate summed into a number that
 * decides what a merchant is charged.
 */
export async function recordUsage(
  tx: DbHandle,
  input: {
    orgId: string;
    siteId: number | null;
    /**
     * Null for revenue that has no order behind it — a **membership renewal**
     * (§18.9), which Stripe bills on the merchant's own subscription schedule
     * and which produces no checkout.
     *
     * It is still real revenue on the merchant's account, so it still meters:
     * excluding it would understate their threshold and undercharge Markii,
     * while inventing an order to hang it on would put a row in `orders` that no
     * shopper ever placed and that every order screen would then have to
     * explain.
     */
    orderId: number | null;
    type: "sale" | "refund" | "chargeback_lost";
    amountMinor: number;
    currency: string;
    /**
     * Which fee schedule this money bills under (`docs/PRICING.md` §3).
     * Physical and digital have different rates and separate thresholds, so a
     * mixed basket writes one record per class.
     */
    productClass: ProductClass;
    /** Markii's fee settled with this event (D59). Omit when it belongs on the monthly invoice. */
    feeMinor?: number | null;
    environment: "test" | "production";
    /**
     * What caused this event — `sale:{orderId}`, `refund:{refundId}`. Retrying
     * the same cause is a no-op; a second, genuinely different refund on the
     * same order is a second record, which is the distinction the old
     * `(orderId, type)` key could not make.
     */
    dedupeKey: string;
    occurredAt?: Date;
  },
): Promise<void> {
  const [org] = await tx
    .select({ currency: organizations.currency })
    .from(organizations)
    .where(eq(organizations.id, input.orgId))
    .limit(1);

  const sameCurrency = org?.currency === input.currency;

  await tx
    .insert(usageRecords)
    .values({
      id: randomUUID(),
      orgId: input.orgId,
      siteId: input.siteId,
      orderId: input.orderId,
      type: input.type,
      amountMinor: input.amountMinor,
      currency: input.currency,
      productClass: input.productClass,
      convertedMinor: sameCurrency ? input.amountMinor : null,
      fxRate: sameCurrency ? "1" : null,
      feeMinor: input.feeMinor ?? null,
      environment: input.environment,
      dedupeKey: input.dedupeKey,
      occurredAt: input.occurredAt ?? new Date(),
    })
    // The completion path is retried by Stripe webhooks and by agents.
    // Double-counting a sale overcharges a merchant at the threshold.
    .onConflictDoNothing({ target: usageRecords.dedupeKey });
}

/**
 * Writes the order's itemisation from the session's frozen line snapshot (§18.7).
 *
 * The snapshot is the source rather than the cart or the live catalog, because
 * these lines must sum to the amount that was charged. `priceCart` at this
 * moment could return different numbers — a price edited during the fifteen
 * minutes stock was held — and an order that charges one total while itemising
 * another is a refund waiting to return the wrong money.
 *
 * Each line's discount and tax are the ones it was priced with, and they sum back
 * exactly to the order's own totals. A snapshot without them has them allocated
 * by price (`ownOrAllocated`).
 */
async function writeOrderLines(tx: Tx, orderId: number, session: CheckoutSession, ships: boolean[]): Promise<void> {
  const snapshot = session.lineSnapshot;
  if (snapshot.length === 0) return;

  const weights = snapshot.map((l) => l.subtotalMinor);
  const lineDiscounts = ownOrAllocated(session.discountMinor, snapshot.map((l) => l.discountMinor), weights);
  const taxes = ownOrAllocated(session.taxMinor, snapshot.map((l) => l.taxMinor), weights);

  /**
   * Where each variant's stock actually left from, so a restock returns it to
   * the same place rather than to whichever location happens to be default
   * today. Variant-less products have no ledger and no location — their stock
   * is the legacy `products.stock` counter, and a restock adjusts that instead.
   */
  const held = await tx
    .select({
      variantId: inventoryReservations.variantId,
      locationId: inventoryReservations.locationId,
    })
    .from(inventoryReservations)
    .where(eq(inventoryReservations.checkoutSessionId, session.id));
  const locationByVariant = new Map(held.map((h) => [h.variantId, h.locationId]));

  await tx.insert(orderLines).values(
    snapshot.map((line, i) => ({
      orderId,
      productId: line.productId,
      variantId: line.variantId,
      title: line.title,
      variantTitle: line.variantTitle,
      sku: line.sku,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      subtotalMinor: line.subtotalMinor,
      discountMinor: lineDiscounts[i],
      taxMinor: taxes[i],
      totalMinor: line.subtotalMinor - lineDiscounts[i] + taxes[i],
      addOns: recordedAddOns(line.addOns, locationByVariant),
      locationId: line.variantId != null ? (locationByVariant.get(line.variantId) ?? null) : null,
      requiresShipping: ships[i],
    })),
  );
}

export type CompletionResult = {
  orderId: number;
  alreadyCompleted: boolean;
};

/**
 * Records the sale on the merchant's Stripe Tax reports (§18.6).
 *
 * **A calculation is a quote; a transaction is the filing record.** Without this
 * the shopper is charged the right tax and the merchant has nothing to file
 * with — Stripe Tax's reports would show none of it. It is the half of Stripe
 * Tax that is easy to skip and impossible to reconstruct later, because a
 * calculation expires.
 *
 * **After the commit, and it cannot throw.** The money has already moved and the
 * order exists; failing the completion over a reporting call would leave a paid
 * shopper with an error page and stock still held. The failure it can produce is
 * a merchant's tax report missing one order, which `taxTransactionId` records as
 * absent — a reconciliation problem someone can find, rather than a fabricated
 * one nobody can.
 *
 * Idempotent on the order id via Stripe's `reference`, so the webhook and the
 * browser redirect racing to complete cannot file the same sale twice.
 */
async function recordTaxTransaction(input: {
  orgId: string;
  stripeAccountId: string | null;
  orderId: number;
  calculationId: string | null;
}): Promise<void> {
  // Every other tax path — manual rates, `none`, and every order placed before
  // Stripe Tax existed — has nothing to record, and that is not a gap.
  if (!input.calculationId) return;

  try {
    const accountId = await paymentAccount(input.orgId, input.stripeAccountId);
    if (!accountId) return;

    const created = await createTaxTransaction({
      accountId,
      calculationId: input.calculationId,
      reference: `markii_order_${input.orderId}`,
    });
    if (!created.ok) {
      console.error(
        `[tax] order ${input.orderId} was not recorded in Stripe Tax: ${created.reason}`,
      );
      return;
    }
    await db
      .update(orders)
      .set({ taxTransactionId: created.transactionId })
      .where(eq(orders.id, input.orderId));
  } catch (e) {
    console.error(`[tax] order ${input.orderId} tax transaction failed`, e);
  }
}

/**
 * Completes a paid checkout: order, stock, metering, cart — atomically.
 *
 * Safe to call twice. A session already `completed` returns its existing order
 * rather than creating a second one, which matters because both a webhook and a
 * client redirect will race to call this.
 */
export async function completeCheckout(input: CompletionInput): Promise<CompletionResult> {
  const { session } = input;

  const result = await db.transaction(async (tx) => {
    /**
     * Re-read under a row lock. Without it, two concurrent completions both see
     * `requires_payment` and both create an order — the shopper is charged once
     * and the merchant ships twice.
     */
    const [current] = await tx
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, session.id))
      .limit(1)
      .for("update");
    if (!current) throw new Error(`Checkout session ${session.id} disappeared`);

    if (current.status === "completed" && current.orderId != null) {
      // Nothing to file: whichever caller completed this first already did.
      return {
        orderId: current.orderId,
        alreadyCompleted: true,
        orgId: null as string | null,
        taxCalculationId: null as string | null,
      };
    }

    const [site] = await tx
      .select({ id: sites.id, orgId: sites.orgId, status: sites.status })
      .from(sites)
      .where(eq(sites.id, current.siteId))
      .limit(1);
    if (!site) throw new Error(`Store ${current.siteId} disappeared mid-checkout`);

    if (current.provider === "free") await assertStillFree(tx, current);

    const lines = await tx.select().from(cartLines).where(eq(cartLines.cartId, current.cartId));
    /** The language the shopper used the cart in, so the order's mail goes out in it (D55). */
    const [cartRow] = await tx
      .select({ language: carts.language })
      .from(carts)
      .where(eq(carts.id, current.cartId))
      .limit(1);

    const ships = await linesShip(tx, current.lineSnapshot);

    /**
     * `orders` keeps its v1 shape — `productId`, `quantity`, `amountCents` — so
     * every §1–8 route and serializer that reads it goes on working. What §18.7
     * added beside it is the itemisation (`order_lines`) and the money split,
     * because a total alone cannot answer "refund two of the three mugs", and
     * net sales cannot be recomputed from it after the fact (D36).
     */
    const [order] = await tx
      .insert(orders)
      .values({
        siteId: current.siteId,
        productId: lines[0]?.productId ?? null,
        customerId: current.customerId,
        quantity: lines.reduce((s, l) => s + l.quantity, 0) || 1,
        status: "success" as const,
        amountCents: current.totalMinor,
        currency: current.currency,
        provider: current.provider,
        txHash: current.provider === "x402" ? input.paymentReference : null,
        /**
         * Written for **both** rails, unlike `txHash`. A card refund has to name
         * the PaymentIntent it reverses, and `orders.refund` starts from the
         * order — leaving the reference only on the checkout session would make
         * the merchant's financial record unable to say what was charged.
         */
        paymentReference: input.paymentReference,
        stripeAccountId: current.stripeAccountId,
        agentUserAgent: input.userAgent ?? "",
        agentName: input.agentName ?? "Other",
        agentWalletAddress: input.payerReference ?? null,
        subtotalMinor: current.subtotalMinor,
        discountMinor: current.discountMinor,
        taxMinor: current.taxMinor,
        shippingMinor: current.shippingMinor,
        shippingAddress: current.shippingAddress,
        shippingMethod: current.shippingMethod,
        email: current.email,
        language: cartRow?.language ?? null,
        financialStatus: "paid" as const,
        /** `not_required` only when every line says so. With no lines there is nothing to say it. */
        fulfillmentStatus: ships.some((s) => s) || ships.length === 0 ? ("unfulfilled" as const) : ("not_required" as const),
      })
      .returning();

    await writeOrderLines(tx, order.id, current, ships);

    // Variant-backed stock leaves here; variant-less products and add-ons still
    // decrement their own counter until the catalog finishes migrating to variants.
    await consumeForSession(tx, current.id);
    // From the frozen snapshot, not the cart: it is what was paid for, and a cart line holds only the
    // add-ons a shopper chose, not the required ones.
    await takeCountedStock(tx, current.lineSnapshot.length > 0 ? current.lineSnapshot : lines);

    /**
     * **Net sales, not the order total** (`docs/PRICING.md` §4.1):
     *
     *     net_sales = line item totals − discounts − refunds − chargebacks lost
     *     excludes: taxes, shipping charges, gift-card purchases, tips
     *
     * The order is charged `totalMinor`; the *meter* sees subtotal minus
     * discounts. Metering the total would bill a merchant against tax they
     * merely collected on a government's behalf and postage they passed
     * through — inflating their threshold with money that was never revenue,
     * and doing it worst to whoever ships the most.
     *
     * **Gift cards are deferred (D33), and this line is why it matters.** The
     * exclusion above is asserted, not implemented — there is no gift-card term
     * here, and both obvious implementations are wrong in opposite directions:
     * sold as a product line the price lands in `subtotalMinor` and is metered
     * at purchase *and* again at redemption (the merchant is billed twice on one
     * pound); redeemed as a discount it reduces `discountMinor` and is metered
     * at neither. A gift card is a **tender**, not a line and not a discount, so
     * it needs its own term here rather than reusing either.
     */
    const netSalesMinor = current.subtotalMinor - current.discountMinor;

    /**
     * Burn the discounts this quote was built on (§18.5). Recorded here rather
     * than at session creation because a checkout that is never paid must not
     * consume someone's single-use code.
     *
     * **Known limit, stated rather than papered over:** two checkouts of a
     * last-remaining use can both complete, exceeding `usageLimit` by one. The
     * unique key stops one order counting twice, not two orders racing. Refusing
     * at completion is worse — on the x402 rail the shopper has already settled
     * on-chain, so it would take their money and give nothing. Closing it
     * properly needs a reservation like inventory's, which is the right fix if
     * this ever matters more than the money it would strand.
     */
    await recordRedemptions(tx, {
      orderId: order.id,
      customerId: current.customerId,
      applied: current.appliedDiscounts,
    });

    /**
     * Metered **per fee class**, because physical and digital bill at different
     * rates against separate thresholds (`docs/PRICING.md` §3).
     *
     * The split comes from `order_lines`, whose `discountMinor` is each line's own
     * and sums back exactly to the order's discount — so the two
     * classes sum to `netSalesMinor` and no money falls between the thresholds.
     * A class with nothing in it writes no record rather than a zero, which
     * keeps "sold no digital" distinguishable from "sold digital worth nothing".
     */
    const meteredLines = await tx
      .select({
        productId: orderLines.productId,
        subtotalMinor: orderLines.subtotalMinor,
        discountMinor: orderLines.discountMinor,
        quantity: orderLines.quantity,
        addOns: orderLines.addOns,
      })
      .from(orderLines)
      .where(eq(orderLines.orderId, order.id));

    const split = await netSalesByClass(tx, meteredLines);

    /**
     * Un-itemised orders — the direct x402 one-shot writes no lines — have
     * nothing to split, so they meter whole as `physical`. That is the cheaper
     * rate on every plan, and inventing a class for money whose composition is
     * unknown would move it onto a threshold on a guess.
     */
    if (meteredLines.length === 0) {
      split.physical = netSalesMinor;
      split.digital = 0;
    }

    /**
     * What each class's sale settled of Markii's fee (D59). The quote's own fee is
     * what Stripe was told to take, so it is recorded and never recomputed; if a
     * product changed class since, the whole fee still lands on this order.
     *
     * An x402 payment cannot carry one. For a per-sale merchant that sale is
     * settled at zero, not left over for an invoice they were told not to expect.
     */
    const metered = (["physical", "digital"] as const).filter((cls) => split[cls] !== 0);
    const settled = await settledFee(tx, site.orgId, current);
    const feeOf = (cls: ProductClass) =>
      settled === null
        ? null
        : metered.length === 1
          ? settled.physical + settled.digital
          : settled[cls];

    const environment = environmentFor({ provider: current.provider, siteStatus: site.status, paymentVerified: true });
    for (const cls of metered) {
      await recordUsage(tx, {
        orgId: site.orgId,
        siteId: site.id,
        orderId: order.id,
        type: "sale",
        amountMinor: split[cls],
        currency: current.currency,
        productClass: cls,
        feeMinor: feeOf(cls),
        environment,
        // Keyed by class as well as order: two classes on one order are two
        // genuine metering events, and one key would swallow the second.
        dedupeKey: `sale:${order.id}:${cls}`,
      });
    }

    // The timeline starts here, so nothing that happens to this order later
    // sits above an unexplained beginning (§18.7).
    await tx.insert(orderEvents).values({
      orderId: order.id,
      type: "placed",
      message:
        current.provider === "free"
          ? "Order placed. There was nothing to pay."
          : `Order placed and paid via ${current.provider}.`,
      data: {
        rail: current.provider,
        totalMinor: current.totalMinor,
        currency: current.currency,
        paymentReference: input.paymentReference,
      },
      visibility: "customer",
      actorType: "system",
    });

    const feeNote =
      current.salesFee &&
      describeSaleFee(current.salesFee, (minor) => formatMinor(minor, current.currency));
    if (feeNote) {
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: "note",
        message: feeNote,
        data: { salesFee: current.salesFee },
        visibility: "internal",
        actorType: "system",
      });
    }

    /**
     * Digital delivery (§18.8), inside the same transaction as the order.
     *
     * A paid order must never exist without the access it was sold. Issuing
     * afterwards means a crash in between leaves a buyer charged for a file
     * they cannot reach, with nothing in the system aware it is missing.
     */
    const items = await deliverableItems(tx, order.id);
    const delivery = await issueDelivery(tx, {
      orderId: order.id,
      orgId: site.orgId,
      customerId: current.customerId,
      email: current.email,
      items,
    });

    /**
     * Memberships conferred by this order (§18.9), in the same transaction and
     * for the same reason as digital delivery: a paid order must never exist
     * without the access it was sold. Granting afterwards means a crash in
     * between leaves a buyer charged for a membership they do not hold.
     *
     * A guest's waits for the account that confirms their address (D89). The
     * order keeps no `customerId`: it is still a guest's order.
     */
    const memberships = await grantMembershipsForOrder(tx, {
      orderId: order.id,
      siteId: site.id,
      customerId: current.customerId,
      email: current.email,
      lines: items,
    });

    if (memberships.granted.length > 0) {
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: "placed",
        message: `Granted membership: ${memberships.granted.map((g) => g.tierName).join(", ")}.`,
        /** Read back by a refund to take back exactly this (`./membership-grants`). */
        data: { tiers: memberships.granted },
        visibility: "customer",
        actorType: "system",
      });
    }

    if (memberships.heldFor) {
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: "note",
        message:
          `Bought without signing in. The membership belongs to ${memberships.heldFor} and can be used ` +
          "once someone signs in to the store with that address. Its time runs from the purchase.",
        data: { membershipHeldFor: memberships.heldFor },
        visibility: "internal",
        actorType: "system",
      });
    }

    if (memberships.unclaimed.length > 0) {
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: "placed",
        message:
          `This order includes ${memberships.unclaimed.length} membership(s) that could not be ` +
          "granted because the buyer gave no email address and was not signed in. Grant them " +
          "manually once they create an account.",
        data: { tiers: memberships.unclaimed },
        visibility: "internal",
        actorType: "system",
      });
    }

    if (delivery.grants.length > 0 || delivery.licenceKeys.length > 0) {
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: "placed",
        message:
          `Issued ${delivery.grants.length} download(s) and ` +
          `${delivery.licenceKeys.length} licence key(s).`,
        data: {
          downloads: delivery.grants.length,
          licenceKeys: delivery.licenceKeys.length,
        },
        visibility: "internal",
        actorType: "system",
      });
    }

    /**
     * An empty key pool is the merchant's problem to fix, not the shopper's to
     * absorb — and never a reason to fail a settled payment. It is recorded
     * loudly rather than swallowed, because the buyer is owed something the
     * store currently cannot hand over.
     */
    if (delivery.exhaustedProductIds.length > 0) {
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: "note",
        message:
          "Licence keys ran out — this order is owed keys that could not be issued. " +
          `Add more keys for product(s) ${delivery.exhaustedProductIds.join(", ")}, ` +
          "then re-issue from the order.",
        data: { exhaustedProductIds: delivery.exhaustedProductIds },
        visibility: "internal",
        actorType: "system",
      });
    }

    await tx
      .update(checkoutSessions)
      .set({
        status: "completed",
        orderId: order.id,
        paymentReference: input.paymentReference,
        completedAt: new Date(),
      })
      .where(eq(checkoutSessions.id, current.id));

    await tx
      .update(carts)
      .set({ status: "converted", updatedAt: new Date() })
      .where(eq(carts.id, current.cartId));

    return {
      orderId: order.id,
      alreadyCompleted: false,
      orgId: site.orgId as string | null,
      taxCalculationId: current.taxCalculationId,
    };
  });

  /**
   * **Outside the transaction, and deliberately.** Stripe cannot be rolled back,
   * so filing the sale inside the commit would leave a transaction on the
   * merchant's tax report for an order that never existed if anything below it
   * failed. Running after means the opposite residual risk — an order missing
   * from the report — which is the survivable direction and is visible in
   * `orders.tax_transaction_id`.
   */
  if (!result.alreadyCompleted && result.orgId) {
    await recordTaxTransaction({
      orgId: result.orgId,
      stripeAccountId: input.session.stripeAccountId,
      orderId: result.orderId,
      calculationId: result.taxCalculationId,
    });
  }

  /**
   * The receipt, the download links for digital goods, and the merchant's own
   * "you have a new order" (§24) — sent here so
   * it is sent **once, by whichever caller won the completion**, whatever rail
   * or route that was. Awaited, because a serverless function that returns
   * kills its pending work; neither can throw.
   */
  if (!result.alreadyCompleted) {
    await Promise.all([sendCompletionMail(result.orderId), sendNewOrderMail(result.orderId)]);
  }

  return { orderId: result.orderId, alreadyCompleted: result.alreadyCompleted };
}

/**
 * Checked again under a lock, because no payment stands between a free order and
 * a second one (D96). The cart makes one order however often its button is
 * pressed, and a code's limits hold when several people use its last one at once.
 * A paid order is never refused here: its money has already moved.
 *
 * `no key update`, not `update`: a second press inserts a checkout that refers to
 * the cart, and the stronger lock would leave the two waiting on each other.
 *
 * Someone who is not signed in is recognised by the email address on their orders.
 */
async function assertStillFree(tx: Tx, session: CheckoutSession): Promise<void> {
  const [cart] = await tx.select({ status: carts.status }).from(carts).where(eq(carts.id, session.cartId)).limit(1).for("no key update");
  if (cart?.status === "converted") throw shopperConflict("cartCheckedOut");

  const ids = session.appliedDiscounts.map((d) => d.discountId);
  if (ids.length === 0) return;
  const limits = await tx
    .select({ id: discounts.id, total: discounts.usageLimit, each: discounts.usageLimitPerCustomer })
    .from(discounts)
    .where(inArray(discounts.id, ids))
    .orderBy(discounts.id)
    .for("no key update");
  for (const d of limits) {
    if (d.total === null && d.each === null) continue;
    const [used] = await tx
      .select({
        total: sql<number>`count(*)::int`,
        theirs: sql<number>`(count(*) filter (where ${discountRedemptions.customerId} = ${session.customerId}
          or lower(${orders.email}) = lower(${session.email})))::int`,
      })
      .from(discountRedemptions)
      .leftJoin(orders, eq(orders.id, discountRedemptions.orderId))
      .where(eq(discountRedemptions.discountId, d.id));
    if (d.total !== null && used.total >= d.total) throw shopperConflict("discountUsageLimit");
    if (d.each !== null && used.theirs >= d.each) throw shopperConflict("discountCustomerLimit");
  }
}

/** Marks a checkout failed and gives its held stock back. */
export async function failCheckout(sessionId: string, reason: string): Promise<void> {
  await db.transaction(async (tx) => {
    await releaseForSession(tx, sessionId, reason);
    await tx
      .update(checkoutSessions)
      .set({ status: "failed", failureReason: reason })
      .where(
        and(
          eq(checkoutSessions.id, sessionId),
          // A completed checkout is never walked back by a late failure signal.
          sql`${checkoutSessions.status} in ('requires_payment', 'processing')`,
        ),
      );
  });
}
