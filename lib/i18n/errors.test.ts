import { describe, expect, it } from "vitest";
import { LANGUAGE_CODES } from "@markii/renderer/languages";
import { errorResponse, shopperConflict, shopperError, shopperNotFound } from "@/lib/api";
import { rateLimited, shopperRateLimited, type AuthLimitRefusal } from "@/lib/auth/rate-limits";
import { ERROR_CATALOGUES, shopperErrorText, type ShopperErrorId } from "./errors";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("shopper error catalogues (D55)", () => {
  it("has a catalogue for every storefront language", () => {
    expect(Object.keys(ERROR_CATALOGUES).sort()).toEqual([...LANGUAGE_CODES].sort());
  });

  for (const [lang, strings] of Object.entries(ERROR_CATALOGUES)) {
    it(`${lang}: every refusal is worded and keeps English's placeholders`, () => {
      expect(Object.keys(strings).sort()).toEqual(Object.keys(ERROR_CATALOGUES.en).sort());
      for (const [id, en] of Object.entries(ERROR_CATALOGUES.en)) {
        const text = strings[id as ShopperErrorId];
        expect(text.trim(), `${lang}.${id}`).not.toBe("");
        expect(placeholders(text), `${lang}.${id}`).toEqual(placeholders(en));
      }
    });
  }

  it("falls back to English for no language or an unknown one", () => {
    expect(shopperErrorText("cartEmpty", {}, null)).toBe("Cart is empty");
    expect(shopperErrorText("cartEmpty", {}, "xx")).toBe("Cart is empty");
    expect(shopperErrorText("cartEmpty", {}, "fr")).toBe("Le panier est vide");
  });

  it("fills placeholders and leaves an unknown one visible", () => {
    expect(shopperErrorText("productNotForSale", { product: "Mug" }, "de")).toBe("„Mug“ ist nicht erhältlich");
    expect(shopperErrorText("productNotForSale", {}, "en")).toBe('"{product}" is not for sale');
  });
});

/**
 * Agents, MCP and the dashboard receive the English, and they received it
 * before any of this existed. These are the sentences the throw sites used to
 * build by hand, so a catalogue edit that changes one fails here.
 */
describe("the English is the message every caller already had", () => {
  it.each([
    [shopperNotFound("storeNotFound"), "Store not found"],
    [shopperNotFound("cartNotFound"), "Cart not found"],
    [shopperNotFound("checkoutNotFound"), "Checkout session not found"],
    [shopperConflict("productNotForSale", { product: "Mug" }), '"Mug" is not for sale'],
    [
      shopperConflict("onlyLeft", { available: 2, product: "Mug", requested: 5 }),
      'Only 2 left of "Mug" — 5 requested',
    ],
    [
      shopperConflict("membershipInactiveMany", { products: '"A", "B"' }),
      '"A", "B" are available to members only, and your membership is not active. Remove them or renew before checking out.',
    ],
    [
      shopperConflict("membersOnlyTier", { tier: "Gold" }),
      "This product is available to Gold members. Sign in with a membership, or buy one first.",
    ],
    [
      shopperError("VALIDATION_ERROR", 400, "currencyMismatch", { cartCurrency: "EUR", product: "Mug", productCurrency: "USD" }),
      'This cart is in EUR; "Mug" is priced in USD. Start a separate cart — Markii will not convert between currencies at checkout.',
    ],
  ])("%#", (error, english) => {
    expect(error.message).toBe(english);
    expect(error.wording?.id).toBeTruthy();
  });

  it("keeps code, status and details, whatever the wording", async () => {
    const error = shopperConflict("cartHasIssues", {}, { issues: 1 });
    const res = errorResponse(error);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: {
        code: "CONFLICT",
        message: "This cart cannot be checked out yet — some items are unavailable or out of stock.",
        details: { issues: 1 },
      },
    });
  });

  it("words the rate-limit refusal exactly as retryCopy does", () => {
    for (const retryAfterSeconds of [10, 60, 61, 900]) {
      const refusal = {
        allowed: false,
        dimension: "ip",
        decision: { allowed: false, retryAfterSeconds, limit: 5, remaining: 0, resetSeconds: retryAfterSeconds },
        policy: { limit: 5, windowSeconds: 900 },
      } as unknown as AuthLimitRefusal;
      const worded = shopperRateLimited(refusal);
      expect(worded.message).toBe(rateLimited(refusal).message);
      expect(shopperErrorText(worded.wording!.id, worded.wording!.vars, "en")).toBe(worded.message);
    }
  });

  it("is never French by accident — the translation is only ever asked for", () => {
    const error = shopperConflict("cartExpired");
    expect(error.message).toBe("This cart has expired");
    expect(shopperErrorText(error.wording!.id, error.wording!.vars, "fr")).toBe("Ce panier a expiré");
  });
});
