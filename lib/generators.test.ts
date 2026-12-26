import { describe, expect, it } from "vitest";
import { formatPrice, formatPriceRange, generateAgentMd, generateLlmsTxt, productJsonLd, type Bundle } from "./generators";

/**
 * What a shopper reads and what an agent parses must be what checkout charges.
 * `priceCents` is the currency's own minor unit (D49); until 2026-10-29 these
 * divided by 100 for every currency, so a ¥1,500 product published as ¥15.
 */
const bundle = (currency: string, priceCents: number): Bundle => ({
  site: { name: "Tea House", slug: "tea" },
  categories: [],
  products: [{ name: "Sencha", slug: "sencha", priceCents, currency, stock: 3, images: [] }],
});

describe("formatPrice", () => {
  it("keeps the dollar form for USD and USDC", () => {
    expect(formatPrice(1999, "USD")).toBe("$19.99");
    expect(formatPrice(1999, "USDC")).toBe("$19.99");
  });

  it("uses the currency's own decimals", () => {
    expect(formatPrice(1500, "JPY")).toBe("1500 JPY");
    expect(formatPrice(1250, "EUR")).toBe("12.50 EUR");
    expect(formatPrice(5125, "KWD")).toBe("5.125 KWD");
  });

  // Every storefront page passes its language's locale (D55); the cart prints
  // amounts the same way, so a product page and its cart agree.
  it("formats in the page's language when given its locale", () => {
    expect(formatPrice(1999, "USD", "en-US")).toBe("$19.99");
    expect(formatPrice(1999, "EUR", "fr")).toMatch(/^19,99\s€$/u);
    expect(formatPrice(1999, "EUR", "de")).toMatch(/^19,99\s€$/u);
    expect(formatPrice(1500, "JPY", "ja")).toMatch(/1,500/);
    expect(formatPrice(1999, "EUR", "en-US")).toBe("€19.99");
  });
});

describe("productJsonLd", () => {
  it("publishes offers.price in the currency's own decimals", () => {
    const yen = bundle("JPY", 1500);
    expect(productJsonLd(yen, yen.products[0], "https://tea.test").offers).toMatchObject({
      price: "1500",
      priceCurrency: "JPY",
    });
    const usd = bundle("USD", 1999);
    expect(productJsonLd(usd, usd.products[0], "https://tea.test").offers).toMatchObject({
      price: "19.99",
      priceCurrency: "USD",
    });
  });
});

describe("agent documents", () => {
  it("list a yen price as charged", () => {
    expect(generateLlmsTxt(bundle("JPY", 1500), "https://tea.test")).toContain("1500 JPY");
  });

  it("say nothing of x402 to an agent when the store does not take it", () => {
    expect(generateAgentMd(bundle("USD", 1999), "https://tea.test", { rails: { x402: false, stripe: true } })).not.toMatch(/x402|USDC/i);
  });

  it("tell an agent that x402 takes USD prices only", () => {
    const md = generateAgentMd(bundle("USD", 1999), "https://tea.test", { rails: { x402: true } });
    expect(md).toContain("USD prices only");
    expect(md).not.toContain("Purchase by card");
  });

  it("tell an agent how to buy by card, on a card-only store in any currency", () => {
    const opts = { rails: { stripe: true } };
    const md = generateAgentMd(bundle("EUR", 1999), "https://tea.test", opts);
    expect(md).toContain("`POST https://tea.test/api/cart`");
    expect(md).toContain("`https://tea.test/cart?recover={token}`");
    expect(md).toContain("complete the checkout page in a browser on their behalf");
    expect(md).not.toContain("not enabled");
    expect(md).not.toContain("x402 / USDC");
    expect(generateLlmsTxt(bundle("EUR", 1999), "https://tea.test", opts)).toContain("- Pay by card:");
  });

  it("ask agents to leave payment to the customer when the merchant refuses agent checkout", () => {
    const md = generateAgentMd(bundle("USD", 1999), "https://tea.test", { rails: { stripe: true, agentCheckout: false } });
    expect(md).toContain("asks agents not to");
    expect(md).not.toContain("on their behalf");
    expect(md).toContain("/cart?recover={token}");
  });

  it("offer no way to buy while purchases are off", () => {
    const opts = { rails: { stripe: true, x402: true }, purchasesEnabled: false };
    const md = generateAgentMd(bundle("USD", 1999), "https://tea.test", opts);
    expect(md).toContain("Agent checkout is not enabled");
    expect(md).not.toContain("Purchase by card");
    expect(generateLlmsTxt(bundle("USD", 1999), "https://tea.test", opts)).not.toContain("Pay by card");
  });
});

describe("variant price ranges", () => {
  // A variant product's storefront price is its cheapest variant's, with the dearest beside it
  // (`lib/commerce/live-stock.ts`) — never the product's own price, which checkout does not charge.
  const ranged: Bundle = {
    site: { name: "Tea House", slug: "tea" },
    categories: [],
    products: [{ name: "Tee", slug: "tee", priceCents: 1600, priceMaxCents: 1800, currency: "USD", stock: 3, images: [] }],
  };

  it("formats a range only when the prices differ", () => {
    expect(formatPriceRange(1600, 1800, "USD")).toBe("$16.00 – $18.00");
    expect(formatPriceRange(1600, 1600, "USD")).toBe("$16.00");
    expect(formatPriceRange(1600, null, "USD")).toBe("$16.00");
    expect(formatPriceRange(1500, 1800, "JPY")).toBe("1500 JPY – 1800 JPY");
  });

  it("lists a variant product as its range in llms.txt and agent.md", () => {
    expect(generateLlmsTxt(ranged, "https://tea.test")).toContain("— $16.00 – $18.00");
    expect(generateAgentMd(ranged, "https://tea.test")).toContain("— Tee — $16.00 – $18.00 —");
  });
});
