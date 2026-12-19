import { afterEach, describe, expect, it, vi } from "vitest";
import { createManagedAccount, managedAccountBody, managedSessionBody } from "./managed";

const input = { orgId: "org_1", country: "US", email: "a@example.com", businessName: "Shop" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the account Markii opens (D56)", () => {
  it("leaves Stripe carrying the losses and the merchant paying Stripe's own fee", () => {
    const body = managedAccountBody(input);
    expect(body.get("controller[losses][payments]")).toBe("stripe");
    expect(body.get("controller[fees][payer]")).toBe("account");
    expect(body.get("controller[requirement_collection]")).toBe("stripe");
    expect(body.get("controller[stripe_dashboard][type]")).toBe("express");
    // `type` is the legacy way of asking, and Stripe's "express" there makes the platform liable.
    expect(body.has("type")).toBe(false);
  });

  it("is created once per org and country, however often it is retried", async () => {
    const calls: RequestInit[] = [];
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_platform");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(init);
      return new Response(JSON.stringify({ id: "acct_new", country: "US" }));
    }));
    const made = await createManagedAccount(input);
    expect(made).toMatchObject({ ok: true, account: { accountId: "acct_new", chargesEnabled: false } });
    const headers = calls[0].headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("markii_managed_org_1_US");
    expect(headers["Stripe-Account"]).toBeUndefined();
  });

  it("reports Stripe's own reason when it refuses", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_platform");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Unsupported country" } }), { status: 400 })));
    expect(await createManagedAccount(input)).toEqual({ ok: false, reason: "Unsupported country" });
  });
});

it("Stripe's embedded screens cannot refund behind Markii's back, and include the three Stripe requires", () => {
  const body = managedSessionBody("acct_1");
  expect(body.get("components[payments][features][refund_management]")).toBe("false");
  for (const required of ["account_onboarding", "account_management", "notification_banner"]) {
    expect(body.get(`components[${required}][enabled]`)).toBe("true");
  }
});
