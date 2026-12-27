import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelPaymentIntent, createPaymentIntent } from "./stripe-charges";

/**
 * Calling off the payment of a checkout the shopper replaced (§18.4). The
 * answer decides whether a second payment may open for the same cart, so the
 * cases that matter are the ones where Stripe says no.
 */
describe("cancelPaymentIntent", () => {
  const fetchMock = vi.fn();
  const answer = (status: number, body: unknown) =>
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  const refuseCancel = () => answer(400, { error: { code: "payment_intent_unexpected_state" } });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("cancels on the merchant's account", async () => {
    answer(200, { status: "canceled" });
    expect(await cancelPaymentIntent("acct_1", "pi_1")).toBe("canceled");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.stripe.com/v1/payment_intents/pi_1/cancel");
    expect(init.method).toBe("POST");
    expect(init.headers["Stripe-Account"]).toBe("acct_1");
  });

  it.each([
    ["succeeded", "paid"],
    ["processing", "in_flight"],
    ["requires_capture", "in_flight"],
    ["canceled", "canceled"],
    ["requires_payment_method", "unknown"],
  ])("reads a refused cancel of a %s intent as %s", async (status, outcome) => {
    refuseCancel();
    answer(200, { status, amount: 1000, currency: "usd" });
    expect(await cancelPaymentIntent("acct_1", "pi_1")).toBe(outcome);
  });

  it("never calls a payment cancelled when Stripe could not be asked", async () => {
    fetchMock.mockRejectedValue(new Error("network"));
    expect(await cancelPaymentIntent("acct_1", "pi_1")).toBe("unknown");
  });
});

/** Markii's sales fee (D59) comes out of the payment, and must never cost the merchant one. */
describe("createPaymentIntent", () => {
  const charge = {
    accountId: "acct_1",
    amountMinor: 19_000,
    salesFeeMinor: 210,
    currency: "USD",
    sessionId: "s1",
    siteId: 1,
    email: null,
  };
  const calls: { key: string; body: URLSearchParams }[] = [];
  const reply = (...answers: [number, unknown][]) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({
          key: (init.headers as Record<string, string>)["Idempotency-Key"],
          body: new URLSearchParams(String(init.body)),
        });
        const [status, body] = answers[calls.length - 1];
        return new Response(JSON.stringify(body), { status });
      }),
    );

  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends the fee beside an unchanged price, and nothing when none is due", async () => {
    reply([200, { id: "pi_1", client_secret: "s" }], [200, { id: "pi_2", client_secret: "s" }]);
    expect(await createPaymentIntent(charge)).toMatchObject({ ok: true, salesFeeTaken: true });
    expect(calls[0].body.get("amount")).toBe("19000");
    expect(calls[0].body.get("application_fee_amount")).toBe("210");
    await createPaymentIntent({ ...charge, salesFeeMinor: 0 });
    expect(calls[1].body.has("application_fee_amount")).toBe(false);
  });

  it("still takes the payment when Stripe refuses the fee, and says it was not taken", async () => {
    reply(
      [400, { error: { message: "Not supported in this country.", param: "application_fee_amount" } }],
      [200, { id: "pi_1", client_secret: "s" }],
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await createPaymentIntent(charge)).toMatchObject({ ok: true, salesFeeTaken: false });
    expect(calls[1].body.has("application_fee_amount")).toBe(false);
    /** Stripe refuses one key sent with two bodies. */
    expect(calls[1].key).not.toBe(calls[0].key);
  });

  it("tells a payment that is too small apart from any other refusal (D143)", async () => {
    reply(
      [400, { error: { code: "amount_too_small", message: "Amount must be at least $0.50 usd" } }],
      [400, { error: { code: "account_invalid", message: "No such account" } }],
    );
    expect(await createPaymentIntent({ ...charge, amountMinor: 20, salesFeeMinor: 0 })).toMatchObject({ ok: false, tooSmall: true });
    expect(await createPaymentIntent({ ...charge, salesFeeMinor: 0 })).toMatchObject({ ok: false, tooSmall: false });
  });
});
