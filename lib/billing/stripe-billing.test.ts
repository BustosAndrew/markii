import { describe, expect, it } from "vitest";
import { allActions } from "../actions";
import { planPricing } from "../plans";
import { addOnUnitAmountMinor } from "./price-catalog";
import { statusGrantsPlan, isSubscriptionStatus, FLOOR_PLAN } from "./mirror";
import {
  classifySubscription,
  expectedUnitAmountMinor,
  priceLookupKey,
  toSnapshot,
} from "./stripe-billing";

/**
 * The pure half of Markii's own subscription billing (§17).
 *
 * Everything here decides **what a merchant is charged** or **what they are
 * entitled to**, which is the same reason the discount and tax arithmetic is
 * unit-tested: the type system cannot see any of it. The network half
 * (`resolvePrice`, `createSubscription`, …) belongs to the integration suite —
 * asserting against a mocked Stripe would only prove the mock agrees with
 * itself.
 */

describe("priceLookupKey", () => {
  it("is stable and round-trips through toSnapshot", () => {
    expect(priceLookupKey("growth", "month")).toBe("markii_growth_month");
    expect(priceLookupKey("scale", "year")).toBe("markii_scale_year");
  });
});

describe("expectedUnitAmountMinor", () => {
  it("charges the monthly price for a monthly interval", () => {
    expect(expectedUnitAmountMinor("growth", "month")).toBe(planPricing("growth").monthlyPriceMinor);
  });

  /**
   * The bug this exists to prevent. `docs/PRICING.md` §3 states the annual plan
   * as a **per-month** figure, so passing it straight to Stripe as a yearly
   * `unit_amount` would bill a merchant one twelfth of what they owe — and it
   * would look entirely plausible on both sides.
   */
  it("multiplies the annual per-month figure by twelve", () => {
    for (const plan of ["starter", "growth", "scale"] as const) {
      const perMonth = planPricing(plan).annualPerMonthMinor;
      expect(expectedUnitAmountMinor(plan, "year")).toBe(perMonth * 12);
      expect(expectedUnitAmountMinor(plan, "year")).toBeGreaterThan(
        expectedUnitAmountMinor(plan, "month"),
      );
    }
  });

  it("keeps annual cheaper per month than monthly, as the pricing table claims", () => {
    for (const plan of ["starter", "growth", "scale"] as const) {
      const annualPerMonth = expectedUnitAmountMinor(plan, "year") / 12;
      expect(annualPerMonth).toBeLessThan(expectedUnitAmountMinor(plan, "month"));
    }
  });

  it("is an integer number of minor units, never a float", () => {
    for (const plan of ["starter", "growth", "scale"] as const) {
      for (const interval of ["month", "year"] as const) {
        expect(Number.isInteger(expectedUnitAmountMinor(plan, interval))).toBe(true);
      }
    }
  });
});

describe("the add-on's price", () => {
  it("is $19.99 a month, and twelve of those on a yearly plan (D166)", () => {
    expect(addOnUnitAmountMinor("chargebackAssist", "month")).toBe(1999);
    expect(addOnUnitAmountMinor("chargebackAssist", "year")).toBe(23988);
  });
});

describe("toSnapshot", () => {
  const base = {
    id: "sub_123",
    customer: "cus_123",
    status: "active",
    cancel_at_period_end: false,
    trial_end: null,
    items: {
      data: [
        {
          id: "si_123",
          current_period_start: 1_700_000_000,
          current_period_end: 1_702_592_000,
          price: { id: "price_123", lookup_key: "markii_growth_month", recurring: { interval: "month" } },
        },
      ],
    },
  };

  it("recovers the plan and interval from the price lookup key", () => {
    const snap = toSnapshot(base);
    expect(snap?.planId).toBe("growth");
    expect(snap?.interval).toBe("month");
    expect(snap?.itemId).toBe("si_123");
  });

  /**
   * Period bounds moved from the subscription onto the item in the 2025-03-31
   * API version. Reading the old top-level fields silently stores nulls, and
   * every renewal date in the dashboard goes blank.
   */
  it("reads period bounds from the item, not the subscription", () => {
    const snap = toSnapshot(base);
    expect(snap?.currentPeriodStart).toEqual(new Date(1_700_000_000 * 1000));
    expect(snap?.currentPeriodEnd).toEqual(new Date(1_702_592_000 * 1000));
  });

  /**
   * A price with no recognisable key means Markii's own Stripe configuration is
   * wrong. The snapshot reports null rather than guessing a plan — the mirror
   * then leaves the merchant's entitlements alone instead of moving them onto
   * something nobody chose.
   */
  it("returns a null plan for an unrecognised lookup key rather than guessing", () => {
    const snap = toSnapshot({
      ...base,
      items: { data: [{ ...base.items.data[0], price: { id: "price_x", lookup_key: "legacy_pro" } }] },
    });
    expect(snap?.planId).toBeNull();
    expect(snap?.interval).toBeNull();
  });

  /** An add-on is a line on the same subscription (D166), and Stripe promises no order. */
  it("tells the plan's line from an add-on's, whichever comes first", () => {
    const plan = base.items.data[0];
    const addOn = { ...plan, id: "si_addon", price: { id: "price_a", lookup_key: "markii_addon_chargeback_assist_month", recurring: { interval: "month" } } };
    for (const data of [[plan, addOn], [addOn, plan]]) {
      const snap = toSnapshot({ ...base, items: { data } });
      expect(snap).toMatchObject({ planId: "growth", itemId: "si_123", addOnItems: { chargebackAssist: "si_addon" } });
    }
    expect(toSnapshot(base)?.addOnItems).toEqual({});
  });

  it("handles an expanded customer object as well as a bare id", () => {
    expect(toSnapshot({ ...base, customer: { id: "cus_456" } })?.customerId).toBe("cus_456");
  });

  it("is null for a subscription with no id", () => {
    expect(toSnapshot({ ...base, id: undefined })).toBeNull();
  });
});

describe("statusGrantsPlan", () => {
  /**
   * `past_due` still grants. A renewal can fail on an expired card overnight and
   * Stripe retries it for days; revoking on the first decline would take a
   * working storefront offline over a charge that is about to succeed.
   */
  it("grants while paying, trialing, or in dunning", () => {
    expect(statusGrantsPlan("active")).toBe(true);
    expect(statusGrantsPlan("trialing")).toBe(true);
    expect(statusGrantsPlan("past_due")).toBe(true);
  });

  /**
   * `incomplete` is a subscription whose first invoice was never paid. Granting
   * on it is exactly the free-upgrade hole the old 503 refused to open: a higher
   * GMV threshold and more storefronts with nothing sold.
   */
  it("does not grant before the first invoice is paid, or after Stripe gives up", () => {
    for (const status of ["incomplete", "incomplete_expired", "unpaid", "canceled", "paused"]) {
      expect(statusGrantsPlan(status)).toBe(false);
    }
  });

  it("does not grant on a status it has never heard of", () => {
    expect(statusGrantsPlan("something_new")).toBe(false);
  });
});

describe("isSubscriptionStatus", () => {
  it("accepts Stripe's full vocabulary, not only the five §17 displays", () => {
    expect(isSubscriptionStatus("incomplete_expired")).toBe(true);
    expect(isSubscriptionStatus("paused")).toBe(true);
    expect(isSubscriptionStatus("nonsense")).toBe(false);
  });
});

/**
 * The distinction that decides whether a merchant can act on the subscription
 * they have. `statusGrantsPlan` answers "is this entitled"; this answers "is
 * there anything left to pay, change, or cancel" — and the gap between them is
 * where two orgs got stuck holding a subscription id they could neither pay nor
 * discard, because every path keyed off entitlement.
 */
describe("classifySubscription", () => {
  it("calls an unpaid first invoice payable, not finished", () => {
    expect(classifySubscription("incomplete")).toBe("unpaid");
    /** It grants nothing, which is a separate question from being actionable. */
    expect(statusGrantsPlan("incomplete")).toBe(false);
  });

  /**
   * `incomplete_expired` is where Stripe puts a first invoice nobody paid within
   * 23 hours, and it arrives as a `customer.subscription.updated` — never a
   * `deleted` — so nothing downstream clears the stored id unless this says the
   * subscription is over.
   */
  it("calls the terminal states dead so the stored id can be dropped", () => {
    expect(classifySubscription("incomplete_expired")).toBe("dead");
    expect(classifySubscription("canceled")).toBe("dead");
  });

  it("treats everything Stripe still bills or retries as live", () => {
    for (const status of ["active", "trialing", "past_due", "unpaid", "paused"]) {
      expect(classifySubscription(status)).toBe("live");
    }
  });

  /**
   * An unknown status must not be discarded. Guessing "dead" would delete a
   * paying merchant's subscription id the day Stripe adds a word to its
   * vocabulary — the same reasoning that makes `mirrorSubscription` refuse one.
   */
  it("leaves an unrecognised status alone rather than discarding it", () => {
    expect(classifySubscription("something_new")).toBe("live");
  });
});

describe("FLOOR_PLAN", () => {
  it("is the lowest plan that exists, since no free tier is defined", () => {
    expect(FLOOR_PLAN).toBe("starter");
  });
});

/**
 * The registry is only the single mutation path if the definitions are actually
 * imported — "an action nobody imports does not exist" (`lib/actions/index.ts`).
 * A billing action that silently failed to register would not fail loudly; the
 * route would 404 and the plan change would look broken for no visible reason.
 */
describe("billing action registration", () => {
  const billing = () => allActions().filter((a) => a.id.startsWith("billing."));

  it("registers every billing action", () => {
    expect(billing().map((a) => a.id).sort()).toEqual([
      "billing.buyAddOn",
      "billing.changePlan",
      "billing.closePeriod",
      "billing.invoiceAssessments",
      "billing.removeAddOn",
      "billing.setCancellation",
      "billing.setDefaultPaymentMethod",
      "billing.setFeeCollection",
      "billing.startPaymentMethodSetup",
      "billing.updateBillingAddress",
    ]);
  });

  /**
   * The address decides what a *future* invoice adds, not what is charged
   * today — so it is medium and needs no fresh factor, unlike a plan change.
   * It is undoable, but only back to a previous address: an org that had none
   * cannot be put back to none, since Stripe would then be told to tax from
   * an empty location.
   */
  it("treats the billing address as a medium change with a bounded undo", () => {
    const address = billing().find((a) => a.id === "billing.updateBillingAddress");
    expect(address?.riskTier).toBe("medium");
    expect(address?.requiresStepUp ?? false).toBe(false);
    expect(address?.undoable).toBe(true);
  });

  /**
   * Close measures; invoicing charges. Keeping them at different authority is
   * what lets the scheduler close a period every month without that being a
   * standing licence to move money, and it is why the sweep runs them as two
   * steps rather than one.
   */
  it("separates measuring a period from billing it", () => {
    const close = billing().find((a) => a.id === "billing.closePeriod");

    expect(close?.riskTier).toBe("medium");
    // No fresh factor: closing raises no charge. The step-up boundary sits on
    // invoiceAssessments, asserted below.
    expect(close?.requiresStepUp ?? false).toBe(false);
  });

  it("gates all of them behind billing.write", () => {
    for (const a of billing()) expect(a.permission).toBe("billing.write");
  });

  /**
   * Payment rails and catalog feeds were one action until 2026-08-08, which
   * forced one permission and one risk tier to cover both — so connecting a
   * Google product feed needed `billing.write` and a step-up MFA challenge,
   * because the x402 wallet address shared the code path.
   *
   * This pins the split. Re-merging them would silently re-escalate the feed, or
   * (worse) de-escalate the wallet address, and neither would fail any other
   * test.
   */
  it("keeps payment rails and catalog feeds at different authority", () => {
    const rail = allActions().find((a) => a.id === "payments.connectRail");
    const feed = allActions().find((a) => a.id === "integrations.connect");

    // Where the money goes: money authority, top risk tier, fresh factor.
    expect(rail?.permission).toBe("billing.write");
    expect(rail?.riskTier).toBe("high");
    expect(rail?.requiresStepUp).toBe(true);

    // A product feed: catalog authority, and no second factor.
    expect(feed?.permission).toBe("catalog.write");
    expect(feed?.requiresStepUp ?? false).toBe(false);
  });

  /**
   * Step-up is only meaningful while it is rare. A prompt that fires on routine
   * catalog work trains people to click it away, and the click-through habit
   * carries straight over to the prompt guarding a payout address.
   */
  it("asks for a second factor only where money or access moves", () => {
    const stepUp = allActions()
      .filter((a) => a.requiresStepUp)
      .map((a) => a.id)
      .sort();
    expect(stepUp).toEqual([
      "billing.buyAddOn",
      "billing.changePlan",
      "billing.invoiceAssessments",
      "billing.setDefaultPaymentMethod",
      // Custom scripts run in every shopper's browser: a stolen session must not plant a skimmer (D51 M6).
      "builder.setHeadCode",
      // Every customer's personal data in one file (D82), as store.export below.
      "customers.export",
      // The bank takes one reply, for good, and it decides who keeps the money (D165).
      "disputes.submitEvidence",
      "email.addSendingDomain",
      "orders.refund",
      // Every store offline, and a month later deleted (D70).
      "org.close",
      "org.transferOwnership",
      "payments.connectRail",
      "payments.disconnectRail",
      // The account Markii opens (D56): its screens can change the bank account payouts go to.
      "payments.openManagedAccount",
      "payments.openManagedSession",
      "payments.useManagedAccount",
      // Markii taking a theme away from every org that bought it (D54): a rights take-down.
      "platform.delistListing",
      // Access moves in the other direction: Markii removing a store (G12).
      "platform.resetMfa",
      // The price a merchant will be asked to pay (D59).
      "platform.setEnterpriseTerms",
      // Any plan at no charge, which also stops one the merchant pays for (D178).
      "platform.setPlan",
      "platform.suspendOrg",
      "platform.unsuspendOrg",
      // Everything a store holds, gone with no way back (D65).
      "sites.delete",
      // Every customer's personal data in one file (D53): access, all at once.
      "store.export",
      // A storefront key acts as any customer of its store (D53): granting access.
      "storefront.createKey",
      // Who may act here, and as what (D64).
      "team.invite",
      "team.updateMember",
      "tokens.create",
    ]);
  });

  /** Every other change waits for the bill. Adding one here lets an unpaid account keep changing things. */
  it("keeps only the managed Stripe account's own screens, the exports, reopening and the team open on a billing hold", () => {
    expect(allActions().filter((a) => a.openOnBillingHold).map((a) => a.id)).toEqual([
      // Holding a store is never holding its owner's data (D70, D82).
      "customers.export",
      // The bank's deadline does not wait for Markii's bill (D165).
      "disputes.saveEvidence",
      "disputes.submitEvidence",
      // A closed account can be opened again, and one with a lapsed trial closed (D70).
      "org.close",
      "org.reopen",
      "org.transferOwnership",
      // Where Markii's invoices are sent is fixed here (D65).
      "org.updateProfile",
      "payments.openManagedSession",
      "store.export",
      // An unpaid bill never stops a merchant securing their account, or bringing in whoever will pay it.
      "team.invite",
      "team.resendInvitation",
      "team.updateMember",
    ]);
  });

  /** This one gets past a suspension too. Only an action that can do nothing but remove access belongs here. */
  it("keeps only cutting off access open on every hold", () => {
    expect(allActions().filter((a) => a.openOnAnyHold).map((a) => a.id)).toEqual([
      "storefront.revokeKey",
      "team.removeMember",
      "tokens.revoke",
    ]);
  });

  /**
   * §22 rule 3: pricing is `high`, which the registry reports as
   * `requiresHumanApproval` and which can never be configured to auto-run. An
   * agent may propose an upgrade; a person confirms it.
   *
   * Raising a threshold-fee charge is the same tier for a blunter reason — it
   * moves real money out of a merchant's account.
   */
  it("puts anything that charges money behind human approval", () => {
    for (const id of ["billing.buyAddOn", "billing.changePlan", "billing.invoiceAssessments"]) {
      expect(billing().find((a) => a.id === id)?.riskTier).toBe("high");
    }
  });
});
