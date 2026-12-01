import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canSubmit, canWithdraw, priceSchema, slugFromName, visibleToBuyers } from "./rules";
import { checkoutSessionBody, createThemeCheckout, retrieveThemeCheckout, versionPath } from "./store";

/**
 * The theme marketplace (D53, D54). Two things here carry money: a paid theme
 * is charged **on the designer's own account** with **no Markii fee**, and a
 * price a designer can save is one a buyer can pay. The rest is who sees what.
 */

describe("listing rules", () => {
  it("prices a theme free or at a chargeable amount", () => {
    expect(priceSchema.safeParse(0).success).toBe(true);
    expect(priceSchema.safeParse(100).success).toBe(true);
    expect(priceSchema.safeParse(99).success).toBe(false);
    expect(priceSchema.safeParse(1.5).success).toBe(false);
    expect(priceSchema.safeParse(-1).success).toBe(false);
    expect(priceSchema.safeParse(1_000_001).success).toBe(false);
  });

  it("shows buyers an approved version only, and keeps it on sale while a new one is reviewed", () => {
    expect(visibleToBuyers({ status: "listed", listedVersion: 2 })).toBe(true);
    expect(visibleToBuyers({ status: "pending", listedVersion: 2 })).toBe(true);
    expect(visibleToBuyers({ status: "pending", listedVersion: null })).toBe(false);
    expect(visibleToBuyers({ status: "draft", listedVersion: null })).toBe(false);
    expect(visibleToBuyers({ status: "delisted", listedVersion: 2 })).toBe(false);
    expect(visibleToBuyers({ status: "rejected", listedVersion: null })).toBe(false);
  });

  it("lets a designer resubmit anything but a submission already in review, and withdraw only what is out", () => {
    expect(canSubmit("pending")).toBe(false);
    for (const s of ["draft", "listed", "rejected", "delisted"] as const) expect(canSubmit(s)).toBe(true);
    expect(canWithdraw("listed")).toBe(true);
    expect(canWithdraw("pending")).toBe(true);
    expect(canWithdraw("draft")).toBe(false);
    expect(canWithdraw("delisted")).toBe(false);
  });

  it("makes an address from a name", () => {
    expect(slugFromName("Quiet Shop — Édition 2")).toBe("quiet-shop-edition-2");
    expect(slugFromName("!!!")).toBe("theme");
  });

  it("keeps each version's file under the designer's own org", () => {
    expect(versionPath("org_1", 7, 3)).toBe("org_1/marketplace/7/v3.json");
  });
});

describe("buying a paid theme", () => {
  const input = {
    purchaseId: 41,
    listingId: 7,
    buyerOrgId: "org_buyer",
    name: "Quiet Shop",
    priceMinor: 4900,
    currency: "JPY",
    successUrl: "https://markii.test/dashboard/marketplace/quiet-shop?purchase=41",
    cancelUrl: "https://markii.test/dashboard/marketplace/quiet-shop",
  };

  it("asks for the price unscaled, and never for a Markii fee", () => {
    const body = checkoutSessionBody(input);
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("4900");
    expect(body.get("line_items[0][price_data][currency]")).toBe("jpy");
    expect(body.get("mode")).toBe("payment");
    expect(body.get("client_reference_id")).toBe("41");
    for (const key of body.keys()) expect(key).not.toMatch(/application_fee|transfer_data|on_behalf_of/);
  });

  let calls: { url: string; headers: Record<string, string> }[];
  beforeEach(() => {
    calls = [];
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, headers: init.headers as Record<string, string> });
        return new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.test/c", payment_status: "unpaid", status: "open", payment_intent: null, client_reference_id: "41" }));
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("opens the checkout on the designer's account, once per purchase", async () => {
    const out = await createThemeCheckout("acct_designer", input);
    expect(out.ok).toBe(true);
    expect(calls[0].url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(calls[0].headers["Stripe-Account"]).toBe("acct_designer");
    expect(calls[0].headers["Idempotency-Key"]).toBe("markii_theme_purchase_41");
  });

  it("checks payment on the same account", async () => {
    await retrieveThemeCheckout("acct_designer", "cs_test_1");
    expect(calls[0].url).toBe("https://api.stripe.com/v1/checkout/sessions/cs_test_1");
    expect(calls[0].headers["Stripe-Account"]).toBe("acct_designer");
  });

  it("refuses without platform credentials rather than calling Stripe", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const out = await createThemeCheckout("acct_designer", input);
    expect(out.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
