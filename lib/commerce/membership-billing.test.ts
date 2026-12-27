import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMembershipSubscription,
  endMembershipSubscription,
  markTrialOver,
  membershipSubscriptionOwner,
  noSuchSubscription,
  recurringPrice,
  trialOverInJapanese,
  trialOverLine,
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

/** Visa's wording on the first charge after a free or cheaper start (D118). */
describe("the card statement line for a first full charge", () => {
  const account = (prefix: string | null, name: string | null) => ({
    status: 200,
    body: { settings: { card_payments: { statement_descriptor_prefix: prefix }, payments: { statement_descriptor: name } } },
  });

  it("keeps the store's name in front, and fits Stripe's 22 characters", () => {
    expect(trialOverLine("HARBOR")).toBe("HARBOR* TRIAL OVER");
    expect(trialOverLine("HARBOR GOODS LTD")).toBe("HARBOR GOO* TRIAL OVER");
    expect(trialOverLine("HARBOR GOODS LTD")).toHaveLength(22);
    expect(trialOverLine("THE GREAT STORE")).toBe("THE GREAT* TRIAL OVER");
    for (const none of [null, undefined, "", "A"]) expect(trialOverLine(none)).toBeNull();
  });

  it("uses the short name for cards, or the full one, on the merchant's account", async () => {
    const calls = stripeAnswers(account("HARBOR", "HARBOR GOODS LTD"), { status: 200, body: {} });
    expect(await markTrialOver("acct_1", "in_1")).toEqual({ ok: true, line: "HARBOR* TRIAL OVER" });
    expect(calls.map((c) => c.account)).toEqual(["acct_1", "acct_1"]);
    expect(sent[1].url.pathname).toBe("/v1/invoices/in_1");
    expect(sent[1].body.get("statement_descriptor")).toBe("HARBOR* TRIAL OVER");

    stripeAnswers(account(null, "HARBOR GOODS LTD"), { status: 200, body: {} });
    expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ line: "HARBOR GOO* TRIAL OVER" });
  });

  it("never sends the words without a name, and tells a refusal from no answer", async () => {
    stripeAnswers(account(null, null));
    expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: false, gone: true });
    expect(sent).toHaveLength(1);
    stripeAnswers(account("HARBOR", null), { status: 400, body: { error: { message: "This invoice is final." } } });
    expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: false, gone: true });
    stripeAnswers({ status: 503, body: {} });
    expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: false, gone: false });
  });

  describe("for a Japanese business", () => {
    const japan = (cards: object, payments: object = {}) => ({
      status: 200,
      body: { country: "JP", settings: { card_payments: { statement_descriptor_prefix: "HARBOR", ...cards }, payments } },
    });
    const named = japan({ statement_descriptor_prefix_kanji: "港商店", statement_descriptor_prefix_kana: "ミナト" });
    const paidBy = { payments: { data: [{ payment: { payment_intent: "pi_1" } }] } };
    const draft = { status: 200, body: { status: "draft", auto_advance: true } };
    const open = { status: 200, body: { status: "open", ...paidBy } };
    const done = { status: 200, body: {} };
    const option = (script: string) => `payment_method_options[card][statement_descriptor_suffix_${script}]`;

    it("always fits after the longest name Stripe allows", () => {
      const words = trialOverInJapanese(named.body)!;
      expect(words[option("kanji")].length).toBeLessThanOrEqual(17 - 10 - 2);
      expect(words[option("kana")].length).toBeLessThanOrEqual(22 - 10 - 2);
      expect(words[option("kana")]).toMatch(/^[ァ-ヶ]+$/);
    });

    it("is said only in a script the store has a name in, and to nobody else", () => {
      expect(Object.keys(trialOverInJapanese(japan({}, { statement_descriptor_kanji: "港商店" }).body)!)).toEqual([option("kanji")]);
      expect(trialOverInJapanese(japan({}).body)).toBeNull();
      expect(trialOverInJapanese({ ...named.body, country: "US" })).toBeNull();
    });

    it("finalizes the invoice so its payment can carry the words, and leaves Stripe to collect", async () => {
      stripeAnswers(named, draft, done, open, done);
      expect(await markTrialOver("acct_1", "in_1")).toEqual({ ok: true, line: "HARBOR* TRIAL OVER", japanese: "set" });
      expect(sent.map((r) => r.url.pathname)).toEqual([
        "/v1/account", "/v1/invoices/in_1", "/v1/invoices/in_1", "/v1/invoices/in_1/finalize", "/v1/payment_intents/pi_1",
      ]);
      expect(sent[2].body.get("statement_descriptor")).toBe("HARBOR* TRIAL OVER");
      expect(sent[3].body.get("auto_advance")).toBe("true");
      expect(sent[4].body.get(option("kanji"))).toBe("お試し終了");
      expect(sent[4].body.get(option("kana"))).toBe("オタメシシュウリョウ");
    });

    it("carries on from a finalized invoice when the event comes again", async () => {
      stripeAnswers(named, draft, done, open, { status: 503, body: {} });
      expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: false, gone: false });
      stripeAnswers(named, open, done);
      expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: true, japanese: "set" });
      expect(sent).toHaveLength(3);
    });

    it("keeps the Latin line when the Japanese one is refused, and never finalizes one the merchant holds", async () => {
      stripeAnswers(named, draft, done, open, { status: 400, body: { error: { message: "No." } } });
      expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: true, japanese: "refused" });
      stripeAnswers(named, { status: 200, body: { status: "draft", auto_advance: false } }, done);
      expect(await markTrialOver("acct_1", "in_1")).toMatchObject({ ok: true, japanese: "refused" });
      expect(sent).toHaveLength(3);
    });
  });
});

describe("whether a paid subscription can be given up on (D130)", () => {
  const ask = async (status: number, error: unknown) => {
    stripeAnswers({ status, body: { error } });
    const owner = await membershipSubscriptionOwner("acct_1", "sub_1");
    if (owner.ok) throw new Error("expected a refusal");
    return noSuchSubscription(owner);
  };

  it("only when Stripe says there is no such subscription, or no such account to ask", async () => {
    expect(await ask(404, { code: "resource_missing", message: "No such subscription" })).toBe(true);
    expect(await ask(403, { code: "account_invalid", message: "No access" })).toBe(true);
  });

  it("not when Stripe is down, busy, or refuses the key", async () => {
    expect(await ask(500, undefined)).toBe(false);
    expect(await ask(429, { code: "rate_limit", message: "Slow down" })).toBe(false);
    expect(await ask(401, { message: "Invalid API Key" })).toBe(false);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const owner = await membershipSubscriptionOwner("acct_1", "sub_1");
    expect(!owner.ok && noSuchSubscription(owner)).toBe(false);
  });
});
