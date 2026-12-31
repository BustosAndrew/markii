import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { badRequest, conflict, notFound, ApiError } from "../../api";
import { FEE_COLLECTIONS, feeAssessments, organizations, PLAN_IDS, type FeeCollection } from "../../db";
import { formatMinor } from "@markii/renderer/money";
import {
  assessmentBillable,
  createFeeInvoiceItem,
  feeLineDescription,
  unattemptedAfterStop,
  type BillableAssessment,
} from "../../billing/fee-invoice";
import { statusGrantsPlan } from "../../billing/mirror";
import { describePlatformTax, resolvePlatformTax } from "../../billing/platform-tax";
import { closePeriod } from "../../billing/close";
import { BILLING_CURRENCY } from "../../billing/usd";
import { periodStartingAt, previousPeriod } from "../../billing/meter";
import { planIncludes, SOLD_ADD_ONS } from "../../plans";
import {
  addSubscriptionAddOn,
  billingConfigured,
  cancelAtPeriodEnd,
  cancelSubscriptionNow,
  changeSubscriptionPrice,
  classifySubscription,
  createSetupIntent,
  createSubscription,
  ensureCustomer,
  matchedPublishableKey,
  previewAddOn,
  previewFirstSubscription,
  previewPlanChange,
  removeSubscriptionAddOn,
  resolveAddOnPrice,
  resolveEnterprisePrice,
  resolvePrice,
  retrievePayableSubscription,
  setDefaultPaymentMethod,
  setSubscriptionAutomaticTax,
  syncCustomerBillingDetails,
  type AddOnChange,
  type StripeFailure,
  type SubscriptionSnapshot,
} from "../../billing/stripe-billing";
import { mirrorCancellation, mirrorSubscription } from "../../billing/mirror";
import { defineAction } from "../registry";

/**
 * Markii's own subscription billing (§17) — the half that charges *the
 * merchant*.
 *
 * These are actions rather than route-handler logic because §22 admits no
 * exceptions: a plan change is a mutation, so it is defined once and serves the
 * dashboard, the HTTP API, and any agent identically. It is also the mutation
 * where a privileged side path would be most expensive — moving
 * `organizations.plan_id` without a subscription behind it grants a higher GMV
 * threshold and more storefronts with nothing sold.
 *
 * **Stripe is called inside `run`, not through `ctx.effect`, and that is
 * deliberate.** Effects flush *after* the transaction commits, which is right
 * for an email but wrong here: what Stripe returns is an *input* to the database
 * write, not a consequence of it. The plan recorded is the one on the price
 * Stripe actually put on the subscription.
 *
 * The trade that buys is a window where Stripe has changed and the transaction
 * then rolls back, leaving the mirror behind. That window is why the
 * `customer.subscription.*` webhook handlers exist and why both paths write
 * through `lib/billing/mirror.ts` — Stripe redelivers, and the reconciliation
 * lands on the same derivation the action would have made.
 */

const planIdSchema = z.enum(PLAN_IDS);
const intervalSchema = z.enum(["month", "year"]);

/** Turns a Stripe refusal into the API's own error shape, reason intact. */
function refuse(failure: StripeFailure): never {
  const configuration = failure.code === "configuration_required";
  throw new ApiError(
    configuration ? "CONFIGURATION_REQUIRED" : "UPSTREAM_ERROR",
    /**
     * 503 for our own missing configuration, 502 for Stripe failing or refusing.
     * The split is what tells an operator whether to go set a variable or go
     * look at Stripe's status page.
     */
    configuration ? 503 : 502,
    failure.message,
    failure.resolution ? { resolution: failure.resolution } : undefined,
  );
}

async function loadOrg(db: Parameters<typeof mirrorSubscription>[0], orgId: string) {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) throw notFound("Organization");
  return org;
}

/**
 * Change plan, or start the first subscription.
 *
 * **Two-step by contract** (§17: "Returns proration preview before commit").
 * Without `confirm`, this computes what the change would cost and writes
 * nothing; with `confirm`, it applies the change the merchant just saw. The
 * preview is Stripe's own arithmetic rather than a local recomputation — a
 * number that is usually right and occasionally differs is worse than no number,
 * because it is the one the merchant will hold us to.
 */
export const changePlan = defineAction({
  id: "billing.changePlan",
  orgWide: true,
  description:
    "Move the organization onto a plan and billing interval, or start its first subscription. " +
    "Call without `confirm` to get the proration preview and the exact amount due; call again " +
    "with `confirm: true` to apply it. Nothing is charged and no entitlement moves until the " +
    "subscription is actually active.",
  input: z
    .object({
      planId: planIdSchema,
      interval: intervalSchema.default("month"),
      /** Without this the action previews only. The default is the safe one. */
      confirm: z.boolean().default(false),
    })
    .strict(),
  permission: "billing.write",
  /**
   * High: §22 rule 3 puts pricing behind human approval and forbids auto-run
   * whoever asks. An agent may propose an upgrade; a person confirms it.
   */
  riskTier: "high",
  /** D40 step-up: moves money or grants access. */
  requiresStepUp: true,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    if (!billingConfigured()) {
      throw new ApiError(
        "CONFIGURATION_REQUIRED",
        503,
        "Stripe Billing is not connected on this deployment.",
        {
          resolution:
            "This deployment needs additional platform configuration. Contact your Markii admin.",
        },
      );
    }
    const orgId = ctx.actor.orgId;
    const org = await loadOrg(ctx.db, orgId);

    /**
     * Resolve the price first. It refuses when Stripe's amount disagrees with
     * the plan table, and doing that before anything else means a
     * misconfigured price costs a rejected request rather than a customer, a
     * subscription, and a charge the merchant was never shown.
     *
     * Enterprise has a price only once an operator has recorded the terms agreed
     * with this merchant (D59), and that price is monthly.
     */
    if (org.closedAt) {
      throw conflict("This account is closed. Its owner can reopen it in Settings → Account, and then choose a plan.");
    }
    /** Paying for what is free would be a mistake, and Stripe's answer would not move the plan (D178). */
    if (org.planGivenAt) throw conflict(GIVEN_PLAN);
    if (input.planId === "enterprise" && !org.enterpriseTerms) {
      throw conflict("Enterprise terms are agreed with Markii first. Contact us to set them up.");
    }
    if (input.planId === "enterprise" && input.interval !== "month") {
      throw badRequest("Enterprise is billed monthly.");
    }
    const priced =
      input.planId === "enterprise"
        ? await resolveEnterprisePrice(orgId, org.enterpriseTerms!.monthlyPriceMinor)
        : await resolvePrice(input.planId, input.interval);
    if (!priced.ok) refuse(priced);
    const price = priced.price;

    /**
     * Whether Stripe Tax applies to this merchant's invoice (G3), decided once
     * and carried into every branch below — the preview, the create and the
     * change must agree, or the merchant approves one number and is billed
     * another. A subscription without an address is created **untaxed and
     * says so** rather than refused: refusing would take plan purchase away
     * from every merchant until the address form ships, and the response
     * carries the reason so nothing about it is silent.
     */
    const platformTax = await resolvePlatformTax(org.billingAddress);
    const tax = {
      applied: platformTax.application.applies,
      reason: platformTax.application.reason,
      message: describePlatformTax(platformTax.application),
      ...(platformTax.settingsError ? { settingsError: platformTax.settingsError } : {}),
    };
    const automaticTax = platformTax.application.applies;

    /**
     * **A stored subscription id is not the same as a usable subscription**, and
     * gating the first-subscription path on the id alone is what stranded orgs
     * holding one Stripe had already expired: every later attempt fell into the
     * change-an-existing-subscription branch and failed against a dead object,
     * while cancelling refused because the subscription granted nothing. Find
     * out what the id actually points at before choosing a path.
     */
    const existing = await resolveExistingSubscription(
      ctx.db,
      orgId,
      org.stripeSubscriptionId,
      { persist: !ctx.dryRun },
    );

    /**
     * Only a **live** subscription can already be on the plan. An unpaid one
     * leaves `organizations.plan_id` at the floor, so this guard used to refuse
     * the merchant's attempt to pay for the very plan they had just chosen.
     */
    if (
      existing.kind === "live" &&
      org.planId === input.planId &&
      org.subscriptionInterval === input.interval &&
      !org.cancelAtPeriodEnd
    ) {
      throw badRequest(`Already on ${input.planId}, billed ${input.interval}ly.`);
    }

    /** Set when a dead-on-arrival subscription is discarded to make room for this one. */
    let replacing: string | null = null;

    // --- An unpaid subscription: reopen its invoice, or replace it ------------
    if (existing.kind === "unpaid") {
      const samePrice =
        existing.snapshot.planId === input.planId &&
        existing.snapshot.interval === input.interval &&
        /** New terms since the unpaid invoice was raised: reopening it would charge the old price. */
        (input.planId !== "enterprise" || existing.snapshot.priceId === price.id);

      if (!input.confirm || ctx.dryRun) {
        return {
          preview: startPreview(input.planId, input.interval, price),
          tax,
          confirmed: false,
          charging: false,
          note: samePrice
            ? "This subscription was created but never paid. Confirming reopens its existing " +
              "invoice — it does not create a second subscription or a second charge."
            : "This subscription was created but never paid. Confirming discards it and starts " +
              "one on the plan you picked.",
        };
      }

      if (samePrice && existing.clientSecret) {
        /**
         * Reopen rather than recreate. The open invoice is already finalized at
         * this price, so a second subscription would be two invoices for one
         * decision — and Stripe would go on trying to collect both.
         */
        const mirrored = await mirrorSubscription(ctx.db, orgId, existing.snapshot);
        if ("stale" in mirrored) throw badRequest(mirrored.reason);
        return {
          confirmed: true,
          subscriptionId: existing.snapshot.subscriptionId,
          status: mirrored.status,
          planId: mirrored.planId,
          clientSecret: existing.clientSecret,
          publishableKey: matchedPublishableKey(),
          charging: true,
          tax,
          /** Distinguishes "paying the one you already have" from "a new one". */
          resumed: true,
          note:
            "Reopened the unpaid invoice on the existing subscription. It grants nothing until " +
            "the payment succeeds.",
        };
      }

      /**
       * A different plan, or an invoice Stripe will no longer hand a secret back
       * for. A finalized invoice cannot be re-priced, so the honest move is to
       * end this subscription and start the chosen one — in that order, so a
       * failure leaves one dead subscription rather than two live ones.
       */
      const discarded = await cancelSubscriptionNow(existing.snapshot.subscriptionId);
      if (!discarded.ok) refuse(discarded);
      const cleared = await mirrorCancellation(ctx.db, orgId, existing.snapshot.subscriptionId);
      if ("stale" in cleared) throw badRequest(cleared.reason);
      replacing = existing.snapshot.subscriptionId;
    }

    // --- First subscription ---------------------------------------------------
    if (existing.kind !== "live") {
      if (!input.confirm || ctx.dryRun) {
        /**
         * No proration exists for a first subscription — there is no partial
         * period to credit — so untaxed the amount due is simply the price,
         * computed locally: previewing would need a Stripe Customer, and
         * creating one during a preview leaves an object behind for a change
         * the merchant may never confirm.
         *
         * **Taxed, the price is no longer the amount**, and Markii must not
         * bill what it does not display — so that case is previewed by Stripe
         * against the merchant's address without creating a Customer
         * (`customer_details`), and the tax line comes back stated on its own.
         */
        if (automaticTax && org.billingAddress) {
          const taxed = await previewFirstSubscription({
            priceId: price.id,
            address: org.billingAddress,
          });
          if (!taxed.ok) refuse(taxed);
          return {
            preview: { kind: "first_subscription" as const, ...taxed.preview },
            tax,
            confirmed: false,
            charging: false,
            note: "Nothing has been charged. Call again with confirm: true to subscribe.",
          };
        }
        return {
          preview: startPreview(input.planId, input.interval, price),
          tax,
          confirmed: false,
          charging: false,
          note: "Nothing has been charged. Call again with confirm: true to subscribe.",
        };
      }

      const customer = await ensureCustomer({
        orgId,
        existingCustomerId: org.stripeCustomerId,
        name: org.name,
        email: org.billingEmail,
        address: org.billingAddress,
      });
      if (!customer.ok) refuse(customer);

      /**
       * A customer that already existed may predate the address. Tax reads the
       * Customer's location, so it is written there before the subscription is
       * created — otherwise `automatic_tax` would be enabled against a customer
       * Stripe cannot place, and the create would be refused.
       */
      if (!customer.created && automaticTax) {
        const synced = await syncCustomerBillingDetails({
          customerId: customer.customerId,
          name: org.name,
          email: org.billingEmail,
          address: org.billingAddress,
        });
        if (!synced.ok) refuse(synced);
      }

      /**
       * Persist the customer **before** creating the subscription. If the
       * subscription call then fails, the id is still recorded and the retry
       * reuses this customer — without this the id is lost with the exception,
       * and the next attempt creates a second customer once Stripe's 24-hour
       * idempotency window has passed. Two customers means the card the merchant
       * saved sits on the one that is not being billed.
       */
      if (customer.customerId !== org.stripeCustomerId) {
        await ctx.db
          .update(organizations)
          .set({ stripeCustomerId: customer.customerId, updatedAt: new Date() })
          .where(eq(organizations.id, orgId));
      }

      const created = await createSubscription({
        customerId: customer.customerId,
        priceId: price.id,
        orgId,
        replacing,
        automaticTax,
      });
      if (!created.ok) refuse(created);

      const mirrored = await mirrorSubscription(ctx.db, orgId, created.snapshot);
      if ("stale" in mirrored) throw badRequest(mirrored.reason);

      ctx.recordDiff({
        entity: "organization",
        entityId: orgId,
        path: "planId",
        before: org.planId,
        after: mirrored.planId,
      });

      return {
        confirmed: true,
        subscriptionId: created.snapshot.subscriptionId,
        status: mirrored.status,
        planId: mirrored.planId,
        /**
         * The subscription starts `incomplete` until the first invoice is paid,
         * so the plan has *not* moved yet and the response must not imply it
         * has. The client confirms this secret in Stripe Elements; the
         * `customer.subscription.updated` webhook is what finally grants the
         * plan.
         */
        clientSecret: created.clientSecret,
        /** Null when unset **or** in the other mode — see `matchedPublishableKey`. */
        publishableKey: matchedPublishableKey(),
        charging: true,
        tax,
        /** The dead subscription this one replaced, when there was one. */
        replaced: replacing,
        note:
          mirrored.planId === input.planId
            ? "Subscription active."
            : "Subscription created but not yet paid — entitlements stay on the current plan " +
              "until the first invoice succeeds.",
      };
    }

    // --- Changing a live subscription -----------------------------------------
    if (!org.stripeCustomerId) {
      // A subscription with no customer id stored is a mirror that lost half of
      // itself. Refuse rather than create a second customer alongside the one
      // Stripe already has for this subscription.
      throw badRequest(
        "This organization has a subscription but no stored Stripe customer. Reconnect billing.",
      );
    }

    /**
     * Stripe needs the item id to *replace* a line; without it the update
     * appends a second one and the merchant is billed for both plans. It comes
     * from the snapshot already read above rather than from a second retrieve.
     */
    const itemId = existing.snapshot.itemId;
    if (!itemId) throw badRequest("Subscription has no line item to change.");

    /** Included in the new plan, it stops being charged for. Otherwise it is billed as often as the plan (D166). */
    let addOn: AddOnChange | null = null;
    const addOnItem = existing.snapshot.addOnItems.chargebackAssist;
    if (addOnItem) {
      if (planIncludes(input.planId, "chargebackAssist")) {
        addOn = { itemId: addOnItem, priceId: null };
      } else if (existing.snapshot.interval !== input.interval) {
        const addOnPrice = await resolveAddOnPrice("chargebackAssist", input.interval);
        if (!addOnPrice.ok) refuse(addOnPrice);
        addOn = { itemId: addOnItem, priceId: addOnPrice.price.id };
      }
    }

    if (!input.confirm || ctx.dryRun) {
      const preview = await previewPlanChange({
        customerId: org.stripeCustomerId,
        subscriptionId: existing.snapshot.subscriptionId,
        itemId,
        priceId: price.id,
        automaticTax,
        addOn,
      });
      if (!preview.ok) refuse(preview);
      return {
        preview: { kind: "plan_change" as const, ...preview.preview },
        tax,
        confirmed: false,
        charging: false,
        note: "Nothing has been charged. Call again with confirm: true to apply this change.",
      };
    }

    const changed = await changeSubscriptionPrice({
      subscriptionId: existing.snapshot.subscriptionId,
      itemId,
      priceId: price.id,
      automaticTax,
      addOn,
    });
    if (!changed.ok) refuse(changed);

    const mirrored = await mirrorSubscription(ctx.db, orgId, changed.snapshot);
    if ("stale" in mirrored) throw badRequest(mirrored.reason);

    ctx.recordDiff({
      entity: "organization",
      entityId: orgId,
      path: "planId",
      before: org.planId,
      after: mirrored.planId,
    });

    return {
      confirmed: true,
      subscriptionId: changed.snapshot.subscriptionId,
      status: mirrored.status,
      planId: mirrored.planId,
      charging: true,
      tax,
      note: "Plan changed. Any proration appears on the next invoice.",
    };
  },
});

/** What a merchant whose plan Markii gave is told when they try to pay for one (D178). */
const GIVEN_PLAN =
  "Markii gives you your plan at no charge, so there is nothing to pay for here. Contact us if you need a different plan.";

const ADD_ON_NAMES = { chargebackAssist: "Chargeback Assist" } as const;
const addOnSchema = z.enum(SOLD_ADD_ONS);

/**
 * The org and its live subscription. **The row is locked**, so a second click waits and
 * then finds the add-on already there rather than buying it twice.
 */
async function loadForAddOn(db: Parameters<typeof mirrorSubscription>[0], orgId: string | null, opts: { persist: boolean }) {
  if (!orgId) throw notFound("Organization");
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1).for("update");
  if (!org) throw notFound("Organization");
  const existing = await resolveExistingSubscription(db, orgId, org.stripeSubscriptionId, opts);
  return { org, orgId, live: existing.kind === "live" ? existing.snapshot : null };
}

/**
 * Buy an add-on (D166). A second line on the plan's subscription: one invoice, one card,
 * one set of reminders when it fails. Two steps, as `billing.changePlan` is.
 */
export const buyAddOn = defineAction({
  id: "billing.buyAddOn",
  orgWide: true,
  description:
    "Add a paid add-on to the organization's plan. Call without `confirm` to see what is charged today and after that; " +
    "call again with `confirm: true` to buy it. The card on file is charged at once, and if it is refused nothing changes. " +
    "chargebackAssist emails the merchant before each dispute's deadline and shows how often they win and why.",
  input: z.object({ addOn: addOnSchema, confirm: z.boolean().default(false) }).strict(),
  permission: "billing.write",
  riskTier: "high",
  requiresStepUp: true,
  async run({ addOn, confirm }, ctx) {
    const { org, orgId, live } = await loadForAddOn(ctx.db, ctx.actor.orgId, { persist: !ctx.dryRun });
    const name = ADD_ON_NAMES[addOn];
    if (planIncludes(org.planId, addOn)) throw conflict(`${name} is already part of your plan.`, { reason: "included" });
    if (org.planGivenAt) throw conflict(GIVEN_PLAN, { reason: "plan_given" });
    if (!live || !org.stripeCustomerId || !live.interval) {
      throw conflict(`${name} is added to a paid plan. Choose a plan first.`, { reason: "plan_needed" });
    }
    if (live.addOnItems[addOn]) {
      /** Bought by a request whose answer was lost. Nothing is charged; what Stripe has is written down. */
      if (!ctx.dryRun) await mirrorSubscription(ctx.db, orgId, live);
      return { addOn, confirmed: true, charging: false, note: `You already have ${name}.` };
    }
    if (live.status !== "active") {
      throw conflict("Your last plan payment has not gone through. Pay it first, and then add this.", { reason: "payment_due" });
    }
    if (live.cancelAtPeriodEnd) {
      throw conflict("Your plan is set to end. Keep it first, and then add this.", { reason: "plan_ending" });
    }
    const priced = await resolveAddOnPrice(addOn, live.interval);
    if (!priced.ok) refuse(priced);

    if (!confirm || ctx.dryRun) {
      const preview = await previewAddOn({ customerId: org.stripeCustomerId, subscriptionId: live.subscriptionId, priceId: priced.price.id });
      if (!preview.ok) refuse(preview);
      return {
        addOn,
        confirmed: false,
        charging: false,
        preview: preview.preview,
        /** Each renewal, before tax, on the same invoice as the plan. */
        renewal: { amountMinor: priced.price.unitAmountMinor, currency: priced.price.currency, interval: live.interval, at: live.currentPeriodEnd?.toISOString() ?? null },
        note: "Nothing has been charged. Call again with confirm: true to buy it.",
      };
    }

    const added = await addSubscriptionAddOn({ subscriptionId: live.subscriptionId, priceId: priced.price.id });
    if (!added.ok) {
      if (added.status === 402) throw conflict(`Your card was not charged and nothing changed. ${added.message}`, { reason: "card_refused" });
      refuse(added);
    }
    const mirrored = await mirrorSubscription(ctx.db, orgId, added.snapshot);
    if ("stale" in mirrored) throw badRequest(mirrored.reason);
    ctx.recordDiff({ entity: "organization", entityId: orgId, path: `addOns.${addOn}`, before: false, after: true });
    return { addOn, confirmed: true, charging: true, note: `${name} is on.` };
  },
});

export const removeAddOn = defineAction({
  id: "billing.removeAddOn",
  orgWide: true,
  description:
    "Take a paid add-on off the organization's plan. It stops working at once, and the unused days come off the next invoice.",
  input: z.object({ addOn: addOnSchema }).strict(),
  permission: "billing.write",
  riskTier: "medium",
  /** Buying it again is a new charge, which nobody asked an undo for. */
  undoable: false,
  async run({ addOn }, ctx) {
    const { orgId, live } = await loadForAddOn(ctx.db, ctx.actor.orgId, { persist: !ctx.dryRun });
    const itemId = live?.addOnItems[addOn];
    if (!live || !itemId) throw conflict(`${ADD_ON_NAMES[addOn]} is not bought on this account.`, { reason: "not_bought" });
    ctx.recordDiff({ entity: "organization", entityId: orgId, path: `addOns.${addOn}`, before: true, after: false });
    if (ctx.dryRun) return { addOn, removed: false };

    const removed = await removeSubscriptionAddOn({ subscriptionId: live.subscriptionId, itemId });
    if (!removed.ok) refuse(removed);
    const mirrored = await mirrorSubscription(ctx.db, orgId, removed.snapshot);
    if ("stale" in mirrored) throw badRequest(mirrored.reason);
    return { addOn, removed: true };
  },
});

/**
 * The merchant's billing address — where Markii invoices them (G3).
 *
 * Country and postal code are what Stripe needs to place a customer; the rest
 * is required only where a postal code does not pin a location on its own.
 * Uppercased ISO country so the same address never counts as two.
 */
export const billingAddressSchema = z
  .object({
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).nullish(),
    city: z.string().trim().max(120).nullish(),
    state: z.string().trim().max(120).nullish(),
    postalCode: z.string().trim().min(1).max(20),
    country: z
      .string()
      .trim()
      .length(2)
      .regex(/^[A-Za-z]{2}$/)
      .transform((c) => c.toUpperCase()),
  })
  .strict()
  .superRefine((a, ctx) => {
    // US and CA rates are decided by state/province; Stripe cannot infer one from every postal code.
    if ((a.country === "US" || a.country === "CA") && !a.state) {
      ctx.addIssue({ code: "custom", path: ["state"], message: `state is required for ${a.country}` });
    }
  });

/**
 * Set, or replace, the org's billing address.
 *
 * **Stripe is written inside `run`, like every other billing mutation.** The
 * address only taxes anything once it is on the Customer, so a row that says
 * "address on file" while Stripe has none would tell the merchant they are
 * being taxed when they are not. If Stripe refuses, the transaction rolls back
 * and the merchant sees the refusal rather than a saved address that does
 * nothing.
 *
 * With a live subscription, `automatic_tax` is switched on from the next
 * invoice — the repair path for a merchant who subscribed before supplying an
 * address. Nothing already invoiced is re-taxed.
 */
export const updateBillingAddress = defineAction({
  id: "billing.updateBillingAddress",
  orgWide: true,
  description:
    "Set the organization's billing address — where Markii invoices it, and what Stripe Tax " +
    "calculates sales tax on the subscription from. Takes effect from the next invoice.",
  input: z.object({ address: billingAddressSchema }).strict(),
  permission: "billing.write",
  /** Medium: it changes what a future invoice adds, not what is charged today. */
  riskTier: "medium",
  undoable: true,
  /**
   * Not `patchInverse`: the org is the actor's, not an input field, so there
   * is no id to carry. An org that had **no** address before cannot be put back
   * to none — the schema requires one — so that undo is refused rather than
   * faked with an empty address Stripe would then be told to tax from.
   */
  inverse: (recorded) => {
    const entry = recorded.diff.find((d) => d.path === "billingAddress");
    if (!entry || !entry.before) return null;
    return { actionId: "billing.updateBillingAddress", input: { address: entry.before } };
  },
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;
    const org = await loadOrg(ctx.db, orgId);

    const address = {
      line1: input.address.line1,
      line2: input.address.line2 ?? null,
      city: input.address.city ?? null,
      state: input.address.state ?? null,
      postalCode: input.address.postalCode,
      country: input.address.country,
    };

    if (!ctx.dryRun) {
      await ctx.db
        .update(organizations)
        .set({ billingAddress: address, updatedAt: new Date() })
        .where(eq(organizations.id, orgId));

      if (org.stripeCustomerId && billingConfigured()) {
        const synced = await syncCustomerBillingDetails({
          customerId: org.stripeCustomerId,
          name: org.name,
          email: org.billingEmail,
          address,
        });
        if (!synced.ok) refuse(synced);

        if (org.stripeSubscriptionId && statusGrantsPlan(org.subscriptionStatus ?? "")) {
          const platformTax = await resolvePlatformTax(address);
          if (platformTax.application.applies) {
            const enabled = await setSubscriptionAutomaticTax(org.stripeSubscriptionId, true);
            if (!enabled.ok) refuse(enabled);
          }
        }
      }
    }

    ctx.recordDiff({
      entity: "organization",
      entityId: orgId,
      path: "billingAddress",
      before: org.billingAddress ?? null,
      after: address,
    });

    const platformTax = await resolvePlatformTax(address);
    return {
      address,
      tax: {
        applied: platformTax.application.applies,
        reason: platformTax.application.reason,
        message: describePlatformTax(platformTax.application),
      },
      note: org.stripeSubscriptionId
        ? "Saved. Tax applies from the next invoice; nothing already invoiced changes."
        : "Saved. It will be used when you subscribe.",
    };
  },
});

/**
 * The amount due to *start* a subscription.
 *
 * Not a proration — there is no partial period to credit — so it is simply the
 * price. Shared by the fresh-start and the reopen-an-unpaid-one paths, so the
 * two cannot quote a merchant different numbers for the same decision.
 */
function startPreview(
  planId: string,
  interval: string,
  price: { unitAmountMinor: number; currency: string },
) {
  return {
    kind: "first_subscription" as const,
    amountDueMinor: price.unitAmountMinor,
    currency: price.currency,
    lines: [
      { description: `Markii ${planId} (${interval}ly)`, amountMinor: price.unitAmountMinor },
    ],
    nextChargeAt: null,
  };
}

/** What the org's stored subscription id turned out to point at. */
type ExistingSubscription =
  | { kind: "none" }
  | { kind: "unpaid"; snapshot: SubscriptionSnapshot; clientSecret: string | null }
  | { kind: "live"; snapshot: SubscriptionSnapshot };

/**
 * Resolves the stored subscription id against Stripe, correcting the mirror when
 * it points at nothing.
 *
 * **A 404 and a Stripe outage are treated as opposites**, which is exactly what
 * the `status` field on `StripeFailure` exists for: "gone" is safe to replace,
 * "did not answer" never is — recreating on an outage would leave the merchant
 * with two subscriptions and two invoices.
 *
 * `persist` is false on a dry run, where the classification is still needed but
 * no write may happen. The correction is otherwise applied even on a preview:
 * it drops a pointer to an object that no longer exists, which is a repair
 * rather than a change to anything the merchant decided.
 */
async function resolveExistingSubscription(
  db: Parameters<typeof mirrorSubscription>[0],
  orgId: string,
  subscriptionId: string | null,
  opts: { persist: boolean },
): Promise<ExistingSubscription> {
  if (!subscriptionId) return { kind: "none" };

  const res = await retrievePayableSubscription(subscriptionId);
  if (!res.ok) {
    /**
     * Stripe does not have it — created against other credentials, or deleted
     * in the dashboard. Nothing can be paid or cancelled through it again, so
     * the id is dropped and the merchant gets a working "Subscribe" back
     * instead of a permanent error.
     */
    if (res.status === 404) {
      if (opts.persist) await mirrorCancellation(db, orgId, subscriptionId);
      return { kind: "none" };
    }
    refuse(res);
  }

  const kind = classifySubscription(res.snapshot.status);
  if (kind === "dead") {
    if (opts.persist) await mirrorCancellation(db, orgId, subscriptionId);
    return { kind: "none" };
  }
  if (kind === "unpaid") {
    return { kind: "unpaid", snapshot: res.snapshot, clientSecret: res.clientSecret };
  }
  return { kind: "live", snapshot: res.snapshot };
}

/**
 * Cancel at period end, or withdraw a pending cancellation (§17 `DELETE`).
 *
 * Never cancels immediately **when there is paid access to protect**. The
 * merchant paid through the end of the period, and taking their storefronts
 * offline the moment they click would delete access they already bought.
 *
 * The exception is a subscription that granted nothing: an `incomplete` one
 * whose first invoice was never paid, or one Stripe no longer has. There is no
 * paid period to run out, and scheduling a cancellation against a boundary that
 * may not exist is how an org ends up pointing at a row it can neither pay nor
 * clear — **the state where the plan picker offered no cancel button at all**,
 * because `entitlesPlan` was false. Those are discarded outright.
 */
export const setCancellation = defineAction({
  id: "billing.setCancellation",
  orgWide: true,
  description:
    "Schedule the subscription to end when the current period does, or withdraw a scheduled " +
    "cancellation. Access and entitlements continue until the period actually ends — this never " +
    "cancels paid access immediately. An unpaid subscription grants nothing and is discarded " +
    "outright instead, which is what frees the organization to subscribe again.",
  input: z.object({ cancelAtPeriodEnd: z.boolean() }).strict(),
  permission: "billing.write",
  /** Reversible right up to the period boundary, which is what `undoable` means here. */
  riskTier: "medium",
  undoable: true,
  /**
   * The same action with the flag it had before. Withdrawing a cancellation is
   * this action too, so undo needs no separate capability.
   *
   * **The discard path is deliberately not undoable.** It records a
   * `stripeSubscriptionId` diff rather than a `cancelAtPeriodEnd` one, so this
   * returns null and undo refuses — which is correct: the subscription is gone
   * at Stripe, and "restoring" it would mean creating a different one.
   */
  inverse: (recorded) => {
    const entry = recorded.diff.find((d) => d.path === "cancelAtPeriodEnd");
    if (!entry || typeof entry.before !== "boolean") return null;
    return {
      actionId: "billing.setCancellation",
      input: { cancelAtPeriodEnd: entry.before },
      /**
       * Stripe holds the truth, and this action's dry run answers without
       * calling it — so a strict check would compare against nothing. Stripe
       * itself refuses the change if the subscription has since ended.
       */
      conflictCheck: "none" as const,
    };
  },
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;
    const org = await loadOrg(ctx.db, orgId);

    if (!org.stripeSubscriptionId) {
      throw badRequest("There is no active subscription to cancel.");
    }
    if (org.closedAt && !input.cancelAtPeriodEnd) {
      throw conflict("This account is closed. Its owner can reopen it in Settings → Account, and then keep the plan.");
    }
    if (org.planGivenAt && !input.cancelAtPeriodEnd) throw conflict(GIVEN_PLAN);
    if (ctx.dryRun) {
      return {
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        endsAt: org.currentPeriodEnd?.toISOString() ?? null,
        applied: false,
      };
    }

    const existing = await resolveExistingSubscription(
      ctx.db,
      orgId,
      org.stripeSubscriptionId,
      { persist: true },
    );

    /**
     * Stripe has nothing under that id, or only a terminal husk of one.
     * `resolveExistingSubscription` has already cleared the mirror; all that is
     * left is to say so, so the merchant sees "not subscribed" rather than an
     * error against an object nobody can act on.
     */
    if (existing.kind === "none") {
      ctx.recordDiff({
        entity: "organization",
        entityId: orgId,
        path: "stripeSubscriptionId",
        before: org.stripeSubscriptionId,
        after: null,
      });
      return {
        cancelAtPeriodEnd: false,
        endsAt: null,
        discarded: true,
        applied: true,
        note:
          "That subscription no longer exists at Stripe. The organization has been cleared and " +
          "can subscribe again.",
      };
    }

    /**
     * An unpaid subscription is discarded, not scheduled. Nothing was ever
     * charged for it and it grants nothing, so there is no period to preserve —
     * and leaving it in place is what blocked both subscribing and cancelling.
     */
    if (existing.kind === "unpaid") {
      if (!input.cancelAtPeriodEnd) {
        throw badRequest(
          "This subscription was never paid, so there is no scheduled cancellation to withdraw.",
        );
      }
      const ended = await cancelSubscriptionNow(existing.snapshot.subscriptionId);
      if (!ended.ok) refuse(ended);
      const cleared = await mirrorCancellation(ctx.db, orgId, existing.snapshot.subscriptionId);
      if ("stale" in cleared) throw badRequest(cleared.reason);

      ctx.recordDiff({
        entity: "organization",
        entityId: orgId,
        path: "stripeSubscriptionId",
        before: existing.snapshot.subscriptionId,
        after: null,
      });

      return {
        cancelAtPeriodEnd: false,
        endsAt: null,
        discarded: true,
        status: "canceled" as const,
        planId: cleared.planId,
        applied: true,
        note: "Discarded the unpaid subscription. Nothing was charged for it.",
      };
    }

    const res = await cancelAtPeriodEnd(existing.snapshot.subscriptionId, input.cancelAtPeriodEnd);
    if (!res.ok) refuse(res);

    const mirrored = await mirrorSubscription(ctx.db, orgId, res.snapshot);
    if ("stale" in mirrored) throw badRequest(mirrored.reason);

    ctx.recordDiff({
      entity: "organization",
      entityId: orgId,
      path: "cancelAtPeriodEnd",
      before: org.cancelAtPeriodEnd,
      after: res.snapshot.cancelAtPeriodEnd,
    });

    return {
      cancelAtPeriodEnd: res.snapshot.cancelAtPeriodEnd,
      /** Stated so no screen has to guess when access actually stops. */
      endsAt: res.snapshot.currentPeriodEnd?.toISOString() ?? null,
      status: mirrored.status,
      planId: mirrored.planId,
      applied: true,
    };
  },
});

/**
 * Opens a SetupIntent so the merchant can store a card (§17).
 *
 * Card data goes only to Stripe-hosted Elements and never touches Markii
 * (PCI SAQ-A). This creates the platform Customer if one does not exist yet,
 * which is why it is a mutation rather than a read.
 */
export const startPaymentMethodSetup = defineAction({
  id: "billing.startPaymentMethodSetup",
  orgWide: true,
  description:
    "Return a Stripe SetupIntent client secret so a card can be collected in Stripe Elements. " +
    "Card details never reach Markii. Follow with billing.setDefaultPaymentMethod once Elements " +
    "confirms, or the stored card will not be the one invoices are charged to.",
  input: z.object({}).strict(),
  permission: "billing.write",
  riskTier: "low",
  async run(_input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    if (!billingConfigured()) {
      throw new ApiError(
        "CONFIGURATION_REQUIRED",
        503,
        "Card details cannot be collected — Stripe Billing is not connected.",
        {
          resolution:
            "This deployment needs additional platform configuration. Contact your Markii admin.",
        },
      );
    }
    const orgId = ctx.actor.orgId;
    const org = await loadOrg(ctx.db, orgId);

    if (ctx.dryRun) {
      // A dry run must not create a Stripe object; a rolled-back transaction
      // cannot un-create one.
      return { clientSecret: null, dryRun: true, customerExists: Boolean(org.stripeCustomerId) };
    }

    const customer = await ensureCustomer({
      orgId,
      existingCustomerId: org.stripeCustomerId,
      name: org.name,
      email: org.billingEmail,
    });
    if (!customer.ok) refuse(customer);

    if (customer.customerId !== org.stripeCustomerId) {
      await ctx.db
        .update(organizations)
        .set({ stripeCustomerId: customer.customerId, updatedAt: new Date() })
        .where(eq(organizations.id, orgId));
    }

    const intent = await createSetupIntent(customer.customerId);
    if (!intent.ok) refuse(intent);
    if (!intent.publishableKey) {
      throw new ApiError(
        "CONFIGURATION_REQUIRED",
        503,
        "Card details cannot be collected — Stripe Elements cannot load.",
        {
          resolution:
            "Card collection needs additional platform configuration. Contact your Markii admin.",
        },
      );
    }

    return {
      clientSecret: intent.clientSecret,
      publishableKey: intent.publishableKey,
      customerId: customer.customerId,
    };
  },
});

/**
 * Freezes a finished period into `fee_assessments` (`docs/PRICING.md` §4.5).
 *
 * **Period close had no caller at all before this** — `closePeriod()` was
 * written, tested, and reachable from nothing, which meant the live meter was
 * the only number a merchant ever saw and no period was ever settled. An engine
 * with no entry point is indistinguishable from an engine that does not work.
 *
 * It is an action rather than a bare function call from the scheduler because
 * §22 rule 1 admits no exceptions: closing writes the row that decides what a
 * merchant is billed, so it gets the same validation, the same permission check,
 * and — the reason that matters here — the same audit record whether a human, an
 * agent, or the cron ran it. When a merchant disputes a fee, "who closed this
 * period, when, and what did it write" has an answer.
 *
 * **No step-up.** Closing raises no charge; it records what already happened.
 * The step-up boundary sits on `billing.invoiceAssessments`, which is where the
 * measurement becomes money (D40).
 */
export const closeBillingPeriod = defineAction({
  id: "billing.closePeriod",
  orgWide: true,
  description:
    "Freeze a finished billing period into a threshold-fee assessment. Measures only — it bills " +
    "nothing; billing.invoiceAssessments does that. Idempotent: re-closing a period returns the " +
    "existing assessment rather than assessing twice. Defaults to the period that just ended.",
  permission: "billing.write",
  /**
   * Not `high`. It moves no money and cannot overwrite a settled number — the
   * unique key on `(orgId, periodStart)` makes a second close a read. The
   * irreversibility that would argue for `high` is the same property that makes
   * it safe to re-run.
   */
  riskTier: "medium",
  input: z
    .object({
      /**
       * The period's first instant, ISO-8601. Optional: the scheduler passes it
       * explicitly so every org in one sweep closes the *same* window even if
       * the run straddles midnight, and a human omits it to close the month
       * that just ended.
       */
      periodStart: z.string().datetime().optional(),
    })
    .strict(),
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");

    const period = input.periodStart
      ? periodStartingAt(new Date(input.periodStart))
      : previousPeriod();

    /**
     * **The one refusal that protects the number.** Closing a period that can
     * still receive sales freezes a partial month, and because close is
     * idempotent the remainder is then never assessed — the merchant is
     * undercharged and every surface still reads as settled. A caller passing a
     * future or current period is asking for that, so it is refused rather than
     * clamped: silently closing a different period than the one requested is its
     * own billing surprise.
     */
    if (period.end.getTime() > Date.now()) {
      throw badRequest(
        `Period ${period.start.toISOString().slice(0, 10)} has not ended yet (it runs to ` +
          `${period.end.toISOString().slice(0, 10)}). A period is closed after it ends, never during.`,
      );
    }

    const result = await closePeriod({
      orgId: ctx.actor.orgId,
      periodStart: period.start,
      periodEnd: period.end,
      handle: ctx.db,
    });

    if (!result.alreadyClosed && result.assessmentId) {
      ctx.recordDiff({
        entity: "feeAssessment",
        entityId: result.assessmentId,
        path: "closed",
        before: null,
        after: result.feeMinor,
      });
    }

    return {
      ...result,
      /**
       * Stated rather than left to be inferred from `invoiced: false`. Close and
       * bill are separate steps on purpose, and a caller who reads a fee here
       * has not yet charged anybody.
       */
      note: result.alreadyClosed
        ? "Already closed; the existing assessment was returned unchanged."
        : "Measured and frozen. Nothing is billed until billing.invoiceAssessments runs.",
    };
  },
});

/**
 * Bills closed threshold-fee assessments (§17, `docs/PRICING.md` §4).
 *
 * **This is the action that turns a measurement into a charge**, and it is the
 * only one. Everything else about the threshold fee — the ledger, the marginal
 * engine, the meter, period close — deliberately stopped short of money;
 * `fee_assessments.invoiced` was hardcoded `false` and every surface said so.
 *
 * It adds an invoice **item** per assessment, which rides onto the merchant's
 * next Markii subscription invoice as a named line showing its own arithmetic.
 * Nothing is finalised or captured here: Stripe bills it with the plan on the
 * normal cycle, so a merchant gets one invoice for one relationship.
 *
 * **This is scheduled now** (§25). `GET /api/cron/billing` runs it monthly after
 * `billing.closePeriod`, so crossing a threshold results in a charge without
 * anyone remembering to press anything. It stays fully invocable by hand — the
 * sweep is a caller, not a second implementation.
 *
 * The scheduler reaches it as a `system` actor, which waives the step-up below.
 * That waiver rests entirely on `CRON_SECRET` (`lib/cron/auth.ts`, D41); nothing
 * else may mint a system actor from a request.
 */
export const invoiceAssessments = defineAction({
  id: "billing.invoiceAssessments",
  orgWide: true,
  description:
    "Bill closed threshold-fee assessments by adding them to the organization's next Markii " +
    "invoice. Each assessment bills exactly once. Call with dryRun to see what would be charged " +
    "and why, without raising anything.",
  input: z
    .object({
      /**
       * Explicit ids, or every unbilled assessment. Defaulting to "all closed
       * and unbilled" is safe only because each one refuses individually and
       * bills at most once.
       */
      assessmentIds: z.array(z.string().min(1).max(64)).max(100).optional(),
    })
    .strict(),
  permission: "billing.write",
  /** Charging a merchant real money. §22 rule 3: never auto-runs, whoever asks. */
  riskTier: "high",
  /** D40 step-up: moves money or grants access. */
  requiresStepUp: true,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;
    const org = await loadOrg(ctx.db, orgId);

    const rows = await ctx.db
      .select()
      .from(feeAssessments)
      .where(and(eq(feeAssessments.orgId, orgId), eq(feeAssessments.invoiced, false)))
      .orderBy(asc(feeAssessments.periodStart));

    const wanted = input.assessmentIds
      ? rows.filter((r) => input.assessmentIds?.includes(r.id))
      : rows;

    /**
     * **Requested ids that this run will not touch, accounted for by name.**
     *
     * `rows` is filtered to `invoiced = false`, so an id that is already billed
     * — or belongs to another org, or does not exist — simply vanished from
     * `wanted` and the caller got back empty `billed` *and* empty `skipped`.
     * That is the silent no-op `lib/billing/fee-invoice.ts` is explicitly
     * written against: "a silent no-op is indistinguishable from a success",
     * and a caller naming an id deserves to know which of those happened.
     *
     * Only for an explicit list. The default run means "everything outstanding",
     * where an already-billed period is not an unanswered request.
     */
    const unaccounted: { id: string; reason: string }[] = [];
    if (input.assessmentIds?.length) {
      const found = new Set(rows.map((r) => r.id));
      const missing = input.assessmentIds.filter((id) => !found.has(id));
      if (missing.length > 0) {
        /**
         * Scoped to this org, so an id belonging to another merchant reads as
         * "no such assessment" rather than confirming it exists elsewhere —
         * the same reason `/api/billing/invoices/:id` answers 404 over 403.
         */
        const known = await ctx.db
          .select({ id: feeAssessments.id, invoicedAt: feeAssessments.invoicedAt })
          .from(feeAssessments)
          .where(and(eq(feeAssessments.orgId, orgId), inArray(feeAssessments.id, missing)));
        const byId = new Map(known.map((k) => [k.id, k]));

        for (const id of missing) {
          const row = byId.get(id);
          unaccounted.push({
            id,
            reason: row
              ? `Already invoiced${row.invoicedAt ? ` on ${row.invoicedAt.toISOString().slice(0, 10)}` : ""}. A closed period bills once.`
              : "No such assessment for this organization.",
          });
        }
      }
    }

    /**
     * Read once, from the org's own mirror. A subscription that does not grant
     * a plan does not get billed a usage fee either — an `incomplete` signup has
     * no invoice for the item to ride on, which is the failure mode
     * `assessmentBillable` exists to refuse.
     */
    const context = {
      customerId: org.stripeCustomerId,
      subscriptionActive: statusGrantsPlan(org.subscriptionStatus ?? ""),
      /** Markii bills everyone in dollars, whatever the account's own currency is. */
      billingCurrency: BILLING_CURRENCY,
    };

    const billed: { id: string; feeMinor: number; invoiceItemId: string | null }[] = [];
    /** Seeded with requested ids this run cannot act on, so none goes unanswered. */
    const skipped: { id: string; reason: string }[] = [...unaccounted];

    for (const row of wanted) {
      const assessment: BillableAssessment = {
        id: row.id,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        planId: row.planId,
        productClass: row.productClass,
        currency: row.currency,
        feeMinor: row.feeMinor,
        takenAtSaleMinor: row.takenAtSaleMinor,
        billableMinor: row.billableMinor,
        thresholdMinor: row.thresholdMinor,
        overageRateBps: row.overageRateBps,
        invoiced: row.invoiced,
      };

      const verdict = assessmentBillable(assessment, context);
      if (!verdict.ok) {
        /**
         * A zero fee is *settled*, not skipped: the merchant was under their
         * threshold and owes nothing, so the period closes rather than staying
         * pending forever and being re-examined every run.
         */
        if (row.feeMinor <= 0 && !ctx.dryRun) {
          await ctx.db
            .update(feeAssessments)
            .set({ invoiced: true, invoicedAt: new Date() })
            .where(eq(feeAssessments.id, row.id));
          /**
           * **Audited like any other settle.** This path writes `invoiced` the
           * same as the charged one, and recording a diff only when money moved
           * would leave the audit log showing an invocation that changed rows
           * without saying which — the log is read to answer "what did this
           * touch", and a settled period is part of that answer even at zero.
           */
          ctx.recordDiff({
            entity: "feeAssessment",
            entityId: row.id,
            path: "invoiced",
            before: false,
            after: true,
          });
          billed.push({ id: row.id, feeMinor: 0, invoiceItemId: null });
          continue;
        }
        skipped.push({ id: row.id, reason: verdict.message });
        continue;
      }

      if (ctx.dryRun) {
        billed.push({ id: row.id, feeMinor: row.feeMinor, invoiceItemId: null });
        continue;
      }

      const item = await createFeeInvoiceItem({
        customerId: context.customerId as string,
        assessment,
        description: feeLineDescription(assessment, (m) => formatMinor(m, assessment.currency)),
      });
      if (!item.ok) {
        /**
         * Stop rather than continue. If Stripe is refusing or unreachable, the
         * next assessment will fail the same way, and a partial run that
         * reported "3 billed, 7 failed" invites a re-run that has to reason
         * about which is which. Each item is already durable and idempotent, so
         * stopping loses nothing.
         *
         * **The remainder is named rather than dropped.** Stopping used to end
         * the loop with the untried assessments in neither `billed` nor
         * `skipped`, so a caller reading "3 billed, 1 skipped" against ten
         * outstanding periods could not see that six were never attempted — the
         * same silent no-op the `unaccounted` block above exists to prevent on
         * the input side. Nothing more is attempted; only the report changes.
         */
        skipped.push({ id: row.id, reason: item.message });
        skipped.push(...unattemptedAfterStop(wanted.slice(wanted.indexOf(row) + 1), row.id));
        break;
      }

      await ctx.db
        .update(feeAssessments)
        .set({ invoiced: true, invoicedAt: new Date(), stripeInvoiceItemId: item.invoiceItemId })
        .where(eq(feeAssessments.id, row.id));

      ctx.recordDiff({
        entity: "feeAssessment",
        entityId: row.id,
        path: "invoiced",
        before: false,
        after: true,
      });
      billed.push({ id: row.id, feeMinor: row.feeMinor, invoiceItemId: item.invoiceItemId });
    }

    const chargedMinor = billed.reduce((sum, b) => sum + b.feeMinor, 0);
    return {
      billed,
      skipped,
      chargedMinor,
      currency: BILLING_CURRENCY,
      /**
       * True only when something was actually raised. A run that settled nothing
       * but zero-fee periods moved no money, and saying otherwise would be the
       * §4.4 framing problem in reverse.
       */
      charging: !ctx.dryRun && billed.some((b) => b.invoiceItemId !== null),
      dryRun: ctx.dryRun,
      note: ctx.dryRun
        ? "Nothing was raised. These are the assessments that would be billed."
        : "Raised as invoice items — they appear on the next Markii subscription invoice, " +
          "not as a separate charge.",
    };
  },
});

/**
 * Promotes a card collected via Elements to the customer's default.
 *
 * Attaching a payment method does not make it the one invoices are charged to.
 * Without this step a merchant adds a card, sees it saved, and the next renewal
 * still fails against nothing.
 */
export const setDefaultCard = defineAction({
  id: "billing.setDefaultPaymentMethod",
  orgWide: true,
  description:
    "Make a payment method the default for this organization's Markii invoices. Called with the " +
    "id Stripe Elements returns after a SetupIntent is confirmed.",
  input: z.object({ paymentMethodId: z.string().min(1).max(255) }).strict(),
  permission: "billing.write",
  riskTier: "medium",
  /** D40 step-up: moves money or grants access. */
  requiresStepUp: true,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const org = await loadOrg(ctx.db, ctx.actor.orgId);
    if (!org.stripeCustomerId) {
      throw badRequest("No Stripe customer exists for this organization yet.");
    }
    if (ctx.dryRun) return { applied: false, dryRun: true };

    const res = await setDefaultPaymentMethod(org.stripeCustomerId, input.paymentMethodId);
    if (!res.ok) refuse(res);
    return { applied: true };
  },
});

/**
 * Chooses how Markii's sales fee is collected (D59): out of each card sale, or on
 * the monthly invoice. The second is an Enterprise option.
 *
 * It decides only how sales **from now on** are settled. What was already taken
 * stays taken, and the month's invoice carries only what was not, so changing
 * part-way through a month charges no sale twice (`lib/billing/close.ts`).
 */
export const setFeeCollection = defineAction({
  id: "billing.setFeeCollection",
  orgWide: true,
  description:
    "Choose how Markii's sales fee above the threshold is collected: `per_sale` takes it out of " +
    "each card payment, `invoice` adds it to the monthly Markii invoice. `invoice` is available " +
    "on the Enterprise plan only. Applies to sales from now on.",
  input: z.object({ collection: z.enum(FEE_COLLECTIONS) }).strict(),
  permission: "billing.write",
  /** Medium: it moves when the same fee is paid, not how much of it there is. */
  riskTier: "medium",
  undoable: true,
  inverse: (recorded) => {
    const entry = recorded.diff.find((d) => d.path === "feeCollection");
    if (!entry) return null;
    return { actionId: "billing.setFeeCollection", input: { collection: entry.before as FeeCollection } };
  },
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const org = await loadOrg(ctx.db, ctx.actor.orgId);
    if (input.collection === "invoice" && org.planId !== "enterprise") {
      throw conflict(
        "Paying the sales fee monthly is part of the Enterprise plan. On every other plan it comes " +
          "out of each card sale above your threshold.",
      );
    }
    if (input.collection === "invoice" && org.planGivenAt) throw conflict(GIVEN_PLAN);
    if (org.feeCollection !== input.collection) {
      if (!ctx.dryRun) {
        await ctx.db
          .update(organizations)
          .set({ feeCollection: input.collection, updatedAt: new Date() })
          .where(eq(organizations.id, org.id));
      }
      ctx.recordDiff({
        entity: "organization",
        entityId: org.id,
        path: "feeCollection",
        before: org.feeCollection,
        after: input.collection,
      });
    }
    return {
      collection: input.collection,
      note:
        input.collection === "invoice"
          ? "Sales from now on carry no fee at checkout; it goes on your monthly Markii invoice."
          : "Sales from now on settle their own fee, out of the payout.",
    };
  },
});
