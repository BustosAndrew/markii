import { describe, expect, it } from "vitest";
import type { Category, Collection } from "@/lib/db";
import type { StorefrontProduct as Product } from "@/lib/commerce/live-stock";
import type { SiteData } from "@/lib/storefront";
import type { ThemePackage } from "@markii/renderer/theme-package";
import { pageParams, PRODUCT_PAGE_MAX, productFilter, productJson, READ_API_HEADERS, storeJson } from "./read-api";

const product = (over: Partial<Product>): Product =>
  ({
    id: 1, slug: "tea", name: "Green tea", enabled: true, priceCents: 1500, currency: "JPY", stock: 3,
    categoryId: 7, suggestedProductIds: [], images: ["https://cdn.test/t.jpg"], description: "<p>Loose <b>leaf</b></p>",
    sku: "T-1", requiresTierId: null, costMinor: 400, continueSelling: false, ...over,
  }) as unknown as Product;

const prods = [product({ suggestedProductIds: [2] }), product({ id: 2, slug: "mug" }), product({ id: 3, slug: "old", enabled: false })];

const data = {
  site: { name: "Leaf", slug: "leaf", themeId: "atlas", agentDiscovery: true, purchasesEnabled: true, paymentProviders: { stripe: true, x402: false } },
  baseUrl: "https://leaf.test",
  rootUrl: "https://leaf.test",
  lang: "en",
  defaultLanguage: "en",
  languages: ["en"],
  productCount: 2,
  cats: [{ id: 7, parentId: null, name: "Teas", slug: "teas", description: null, enabled: true }, { id: 8, name: "Hidden", slug: "h", enabled: false }] as Category[],
  colls: [{ id: 4, handle: "new", title: "New", description: null, imageUrl: null }] as Collection[],
} as unknown as SiteData;

describe("the storefront read API's shapes (D53)", () => {
  it("a product is what its page already shows — minor units, no cost", () => {
    const json = productJson(data, prods[0]);
    expect(json).toMatchObject({ priceMinor: 1500, currency: "JPY", url: "https://leaf.test/p/tea", summary: "Loose leaf", inStock: true, membersOnly: false });
    expect(json.suggestedProductIds).toEqual([2]);
    expect(Object.keys(json)).not.toContain("costMinor");
    expect(Object.keys(json)).not.toContain("priceCents");
  });

  it("a product sold past zero is in stock at zero, and says why", () => {
    expect(productJson(data, product({ stock: 0 }))).toMatchObject({ stock: 0, inStock: false, continueSelling: false });
    expect(productJson(data, product({ stock: 0, continueSelling: true }))).toMatchObject({ stock: 0, inStock: true, continueSelling: true });
  });

  it("says a gated product is members-only", () => {
    expect(productJson(data, product({ requiresTierId: 9 })).membersOnly).toBe(true);
  });

  it("the store lists enabled categories and the design without saved blocks", () => {
    const design = { format: "markii.theme", version: 1, theme: { themeId: "atlas", tokens: {}, customCss: "" }, documents: [], savedBlocks: [{ name: "x", node: { type: "text" } }] } as unknown as ThemePackage;
    const json = storeJson(data, design);
    expect(json.store).toEqual({
      name: "Leaf", slug: "leaf", url: "https://leaf.test", themeId: "atlas", agentDiscovery: true, purchasesEnabled: true, productCount: 2,
      rails: { stripe: true, x402: false },
      language: "en", defaultLanguage: "en", languages: [{ code: "en", nativeName: "English", url: "https://leaf.test" }],
    });
    expect(json.categories.map((c) => c.slug)).toEqual(["teas"]);
    expect(json.collections[0].url).toBe("https://leaf.test/collections/new");
    expect(json.design?.savedBlocks).toEqual([]);
    // Head code is not part of a theme package at all, so it cannot leak here.
    expect(JSON.stringify(json)).not.toContain("headHtml");
    expect(storeJson(data, null).design).toBeNull();
  });

  it("answers under a language prefix in that language, every url staying in it (D55)", () => {
    const fr = { ...data, lang: "fr", languages: ["en", "fr"], baseUrl: "https://leaf.test/fr" } as SiteData;
    const json = storeJson(fr, null);
    expect(json.store).toMatchObject({ url: "https://leaf.test/fr", language: "fr", defaultLanguage: "en" });
    expect(json.store.languages).toEqual([
      { code: "en", nativeName: "English", url: "https://leaf.test" },
      { code: "fr", nativeName: "Français", url: "https://leaf.test/fr" },
    ]);
    expect(json.collections[0].url).toBe("https://leaf.test/fr/collections/new");
    expect(productJson(fr, prods[0]).url).toBe("https://leaf.test/fr/p/tea");
  });

  it("clamps paging rather than refusing it", () => {
    expect(pageParams(new URLSearchParams("limit=9999&offset=-4"))).toEqual({ limit: PRODUCT_PAGE_MAX, offset: 0 });
    expect(pageParams(new URLSearchParams("limit=abc"))).toEqual({ limit: 50, offset: 0 });
  });

  it("takes the default page size a route gives, and an offset Postgres can hold", () => {
    expect(pageParams(new URLSearchParams(""), PRODUCT_PAGE_MAX).limit).toBe(PRODUCT_PAGE_MAX);
    expect(pageParams(new URLSearchParams("offset=99999999999999")).offset).toBe(2_147_483_647);
  });

  it("reads the product filters, and a filter naming nothing usable matches nothing rather than everything", () => {
    const filter = (q: string) => productFilter(new URLSearchParams(q));
    expect(filter("limit=5")).toEqual({ ids: undefined, categoryIds: undefined, slug: undefined });
    expect(filter("ids=3,1&categoryIds=7&slug=tea")).toEqual({ ids: [3, 1], categoryIds: [7], slug: "tea" });
    expect(filter("ids=")).toMatchObject({ ids: [] });
    expect(filter("ids=x,-1,0,1.5,2147483648,4")).toMatchObject({ ids: [4] });
  });

  it("any origin may read and none may send credentials", () => {
    expect(READ_API_HEADERS["access-control-allow-origin"]).toBe("*");
    expect(Object.keys(READ_API_HEADERS)).not.toContain("access-control-allow-credentials");
  });
});
