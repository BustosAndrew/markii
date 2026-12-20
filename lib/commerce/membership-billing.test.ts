import { afterEach, describe, expect, it, vi } from "vitest";
import { endMembershipSubscription } from "./membership-billing";

/** Answers each request in turn, and records how it was asked. */
function stripeAnswers(...answers: { status: number; body: unknown }[]) {
  const calls: { method?: string; account?: string }[] = [];
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_platform");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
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

const missing = { status: 404, body: { error: { message: "No such subscription: 'sub_1'" } } };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
