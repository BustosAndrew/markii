import { describe, expect, it } from "vitest";
import type { ExistingSubscription } from "./membership-billing";
import { planSubscription } from "./membership-checkout";

const want = { priceId: "price_now", automaticTax: false, discounts: "" };
const sub = (over: Partial<ExistingSubscription>): ExistingSubscription => ({
  id: "sub_1",
  status: "active",
  productId: 1,
  priceId: "price_now",
  automaticTax: false,
  ending: false,
  createdAt: new Date(0),
  currentPeriodEnd: null,
  clientSecret: null,
  discounts: "",
  setupIntentId: null,
  ...over,
});

describe("buying a membership you may already have", () => {
  it("refuses a second one while the first renews", () => {
    expect(planSubscription([sub({})], want)).toEqual({ refuse: true });
    // A different plan for the same tier would double-charge just the same.
    expect(planSubscription([sub({ status: "trialing", priceId: "price_year" })], want)).toEqual({ refuse: true });
  });

  it("sells another once the first is set to stop, and leaves the paid time alone", () => {
    expect(planSubscription([sub({ ending: true })], want)).toEqual({ refuse: false, reuse: null, end: [] });
  });

  it("lets a lapsed member back in", () => {
    const over = [sub({ status: "canceled" }), sub({ status: "incomplete_expired" })];
    expect(planSubscription(over, want)).toEqual({ refuse: false, reuse: null, end: [] });
  });

  it("returns to the checkout already open", () => {
    const open = sub({ status: "incomplete", clientSecret: "pi_secret" });
    expect(planSubscription([open], want)).toEqual({ refuse: false, reuse: open, end: [] });
  });

  it("ends an unpaid checkout at another price or tax setting, which an old tab could still pay", () => {
    const secret = { status: "incomplete", clientSecret: "pi_secret" };
    expect(
      planSubscription(
        [
          sub({ ...secret, id: "sub_old_price", priceId: "price_old" }),
          sub({ ...secret, id: "sub_taxed", automaticTax: true }),
          sub({ ...secret, id: "sub_cheaper", discounts: "7:200:first" }),
        ],
        want,
      ),
    ).toEqual({ refuse: false, reuse: null, end: ["sub_old_price", "sub_taxed", "sub_cheaper"] });
  });

  it("ends one whose card keeps failing, so the retry and the new purchase cannot both charge", () => {
    expect(planSubscription([sub({ status: "past_due" })], want)).toMatchObject({ end: ["sub_1"] });
    // Even one the member already asked to stop: Stripe still retries the open invoice.
    expect(planSubscription([sub({ status: "past_due", ending: true })], want)).toMatchObject({ end: ["sub_1"] });
  });
});
