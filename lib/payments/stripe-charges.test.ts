import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelPaymentIntent } from "./stripe-charges";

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
