import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMembershipSubscription,
  endMembershipSubscription,
  membershipSubscriptionOwner,
  recurringPrice,
  type RecurringPriceTerms,
} from "./membership-billing";

/** Every request in full, for the tests that care what was asked. */
let sent: { url: URL; body: URLSearchParams; key?: string }[] = [];

/** Answers each request in turn, and records how it was asked. */
function stripeAnswers(...answers: { status: number; body: unknown }[]) {
  const calls: { method?: string; account?: string }[] = [];
  sent = [];
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_platform");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({
        url: new URL(url),
        body: new URLSearchParams(String(init.body ?? "")),
        key: (init.headers as Record<string, string>)["Idempotency-Key"],
      });
      calls.push({
        method: init.method,
        account: (init.headers as Record<string, string>)["Stripe-Account"],
      });
      const next = answers.shift();
      if (!next) throw new Error("unexpected request");
      return new Response(JSON.stringify(next.body), { status: next.status });
    }),
  );
  return calls;
}

const club: RecurringPriceTerms = {
  productId: 1,
  amountMinor: 900,
  currency: "USD",
  interval: "month",
  pricesIncludeTax: true,
  taxCode: null,
};
const none = { status: 200, body: { data: [] } };
const missing = { status: 404, body: { error: { message: "No such subscription: 'sub_1'" } } };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a double click at checkout", () => {
  it("waits for the first request instead of failing the second", async () => {
    const calls = stripeAnswers(
      none,
      { status: 409, body: { error: { code: "idempotency_key_in_use", message: "in progress" } } },
      { status: 200, body: { id: "price_1" } },
    );
    expect(await recurringPrice("acct_shop", "Club", club)).toEqual({ ok: true, priceId: "price_1" });
    expect(calls).toHaveLength(3);
  });
});

describe("the price a new member pays", () => {
  const held = {
    id: "price_held",
    active: true,
    unit_amount: 900,
    currency: "usd",
    recurring: { interval: "month", interval_count: 1 },
    product: { active: true },
  };
  const made = { status: 200, body: { id: "price_new" } };

  it("uses the one Stripe already has for these terms", async () => {
    const calls = stripeAnswers({ status: 200, body: { data: [held] } });
    expect(await recurringPrice("acct_shop", "Club", club)).toEqual({ ok: true, priceId: "price_held" });
    expect(calls).toEqual([{ method: "GET", account: "acct_shop" }]);
  });

  it("asks for a different one when anything it charges is different", async () => {
    const changes: Partial<RecurringPriceTerms>[] = [
      {},
      { amountMinor: 1200 },
      { currency: "EUR" },
      { interval: "year" },
      { pricesIncludeTax: false },
      { taxCode: "txcd_10000000" },
      { productId: 2 },
    ];
    const keys = new Set<string | null>();
    for (const change of changes) {
      stripeAnswers(none, made);
      await recurringPrice("acct_shop", "Club", { ...club, ...change });
      expect(sent[1].body.get("lookup_key")).toBe(sent[0].url.searchParams.get("lookup_keys[]"));
      keys.add(sent[1].body.get("lookup_key"));
    }
    expect(keys.size).toBe(changes.length);
  });

  it("tells Stripe whether the tax is already inside the price", async () => {
    stripeAnswers(none, made);
    await recurringPrice("acct_shop", "Club", club);
    expect(sent[1].body.get("tax_behavior")).toBe("inclusive");
    expect(sent[1].body.has("product_data[tax_code]")).toBe(false);
    stripeAnswers(none, made);
    await recurringPrice("acct_shop", "Club", { ...club, pricesIncludeTax: false, taxCode: "txcd_1" });
    expect(sent[1].body.get("tax_behavior")).toBe("exclusive");
    expect(sent[1].body.get("product_data[tax_code]")).toBe("txcd_1");
  });

  it.each([
    ["archived", { active: false }],
    ["on an archived product", { product: { active: false } }],
    ["for another amount", { unit_amount: 500 }],
    ["for another currency", { currency: "eur" }],
    ["billed every three months", { recurring: { interval: "month", interval_count: 3 } }],
  ])("replaces one that is %s", async (_why, change) => {
    stripeAnswers({ status: 200, body: { data: [{ ...held, ...change }] } }, made);
    expect(await recurringPrice("acct_shop", "Club", club)).toEqual({ ok: true, priceId: "price_new" });
    expect(sent[1].body.get("transfer_lookup_key")).toBe("true");
    /** Or Stripe would replay the request that made the one being replaced. */
    expect(sent[1].key).toMatch(/_price_held$/);
  });

  it("sells nothing when Stripe cannot be asked", async () => {
    const calls = stripeAnswers({ status: 500, body: { error: { message: "Stripe is down" } } });
    expect(await recurringPrice("acct_shop", "Club", club)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(1);
  });
});

describe("a discount on a renewing membership", () => {
  const start = {
    accountId: "acct_shop",
    stripeCustomerId: "cus_1",
    priceId: "price_1",
    customerId: 4,
    productId: 1,
    automaticTax: false,
    after: null,
    salesFeePercent: 0,
    currency: "USD",
    discounts: [
      { discountId: 7, name: "WELCOME", amountMinor: 200, every: false },
      { discountId: 8, name: "LOYAL", amountMinor: 90, every: true },
    ],
  };
  const taken = { status: 400, body: { error: { code: "resource_already_exists", message: "Coupon already exists." } } };
  const opened = { status: 200, body: { id: "sub_1", status: "incomplete" } };

  it("takes off exactly what the cart showed, for as long as the merchant chose", async () => {
    stripeAnswers({ status: 200, body: {} }, taken, opened);
    expect(await createMembershipSubscription(start)).toMatchObject({ ok: true });
    expect(sent[0].body.toString()).toBe("id=markii_7_once_usd_200&duration=once&amount_off=200&currency=usd&name=WELCOME");
    expect(sent[1].body.get("duration")).toBe("forever");
    expect(sent[2].body.get("discounts[0][coupon]")).toBe("markii_7_once_usd_200");
    expect(sent[2].body.get("discounts[1][coupon]")).toBe("markii_8_forever_usd_90");
  });

  it("does not open a full-price subscription when Stripe refuses the coupon", async () => {
    const calls = stripeAnswers({ status: 500, body: {} }, { status: 200, body: {} });
    expect(await createMembershipSubscription(start)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(2);
  });

  it("reads back which discounts were used, and ignores a note it did not write", async () => {
    const owner = (note?: string) => {
      stripeAnswers({ status: 200, body: { metadata: { markii_customer_id: "4", markii_product_id: "1", markii_discounts: note } } });
      return membershipSubscriptionOwner("acct_shop", "sub_1");
    };
    expect(await owner("7:200:first,8:90:every")).toMatchObject({
      discounts: [{ discountId: 7, amountMinor: 200 }, { discountId: 8, amountMinor: 90 }],
    });
    expect(await owner("nonsense")).toMatchObject({ discounts: [] });
    expect(await owner()).toMatchObject({ discounts: [] });
  });
});

describe("ending a member's subscription", () => {
  it("cancels it on the merchant's own account", async () => {
    const calls = stripeAnswers({ status: 200, body: { status: "canceled" } });
    expect(await endMembershipSubscription("acct_shop", "sub_1")).toEqual({ ok: true });
    expect(calls).toEqual([{ method: "DELETE", account: "acct_shop" }]);
  });

  it("accepts one that was already cancelled, so a retry can finish", async () => {
    stripeAnswers(missing, { status: 200, body: { status: "canceled" } });
    expect(await endMembershipSubscription("acct_shop", "sub_1")).toEqual({ ok: true });
  });

  it("does not take 'not found' as stopped", async () => {
    stripeAnswers(missing, missing);
    expect(await endMembershipSubscription("acct_shop", "sub_1")).toMatchObject({ ok: false });
  });

  it("reports a refusal while the subscription is still billing", async () => {
    stripeAnswers(
      { status: 500, body: { error: { message: "Stripe is down" } } },
      { status: 200, body: { status: "active" } },
    );
    expect(await endMembershipSubscription("acct_shop", "sub_1")).toMatchObject({
      ok: false,
      message: "Stripe is down",
    });
  });
});
