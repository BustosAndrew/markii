import { load } from "cheerio";
import { describe, expect, it } from "vitest";
import type { ListedItem, ListedProduct } from "./listing";
import { feedByFile, feedFrame, feedItem, feedSkipReason, NO_BRAND } from "./feeds";

const store = { name: "Tea & Co", url: "https://tea.example", country: "US" };
const item = (over: Partial<ListedItem> = {}): ListedItem => ({
  id: "markii-7",
  variantId: null,
  title: "Green <tea>",
  options: [],
  priceMinor: 1999,
  regularMinor: null,
  inStock: true,
  gtin: "4006381333931",
  ...over,
});
const product = (over: Partial<ListedProduct> = {}): ListedProduct => ({
  id: 7,
  name: "Green <tea>",
  slug: "green-tea",
  description: "<p>Fresh &amp; loose</p>",
  currency: "usd",
  images: ["https://files.example/a.jpg", "/uploads/old.jpg", "https://files.example/b.jpg"],
  requiresTierId: null,
  grantsRenewalInterval: "none",
  brand: "Tea & Co",
  condition: "new",
  items: [item()],
  ...over,
});
const field = (line: string, name: string) => {
  const $ = load(line, { xml: true });
  return $(name.replace(":", "\\:")).text();
};

describe("the file Microsoft and Meta download", () => {
  const line = feedItem("microsoft", product(), store)!;

  it("is one readable file, whatever is in a product's name", () => {
    const { start, end } = feedFrame("microsoft", store);
    const $ = load(start + line + feedItem("microsoft", product({ items: [item({ title: "Bell\u0007" })] }), store) + end, { xml: true });
    expect($("item title").map((_, e) => $(e).text()).get()).toEqual(["Green <tea>", "Bell"]);
    expect($("channel > title").text()).toBe("Tea & Co");
  });

  it("says each fact the way they write it", () => {
    expect(field(line, "description")).toBe("Fresh & loose");
    expect(field(line, "link")).toBe("https://tea.example/p/green-tea?utm_source=microsoft_shopping");
    expect(field(line, "g:price")).toBe("19.99 USD");
    expect(field(line, "g:availability")).toBe("in stock");
    expect(field(line, "g:brand")).toBe("Tea & Co");
    expect(field(line, "g:additional_image_link")).toBe("https://files.example/b.jpg");
    expect(line).not.toContain("identifier_exists");
    expect(field(feedItem("meta", product({ items: [item({ priceMinor: 1500 })], currency: "JPY" }), store)!, "g:price")).toBe("1500 JPY");
  });

  it("says there is no barcode instead of leaving it to be found missing", () => {
    expect(field(feedItem("meta", product({ items: [item({ gtin: null })] }), store)!, "g:identifier_exists")).toBe("no");
  });

  it("does not list what is sold out as in stock", () => {
    expect(field(feedItem("meta", product({ items: [item({ inStock: false })] }), store)!, "g:availability")).toBe("out of stock");
  });

  it("gives the regular price as the price, and the lower one as the sale", () => {
    const sale = feedItem("microsoft", product({ items: [item({ regularMinor: 2500 })] }), store)!;
    expect([field(sale, "g:price"), field(sale, "g:sale_price")]).toEqual(["25.00 USD", "19.99 USD"]);
    expect(line).not.toContain("sale_price");
  });
});

describe("the file ChatGPT takes", () => {
  it("has every field OpenAI requires, one product to a line", () => {
    const line = feedItem("chatgpt", product(), store)!;
    expect(line.trimEnd()).not.toContain("\n");
    expect(JSON.parse(line)).toEqual({
      item_id: "markii-7",
      title: "Green <tea>",
      description: "Fresh & loose",
      url: "https://tea.example/p/green-tea?utm_source=chatgpt.com",
      brand: "Tea & Co",
      seller_name: "Tea & Co",
      image_url: "https://files.example/a.jpg",
      availability: "in_stock",
      price: "19.99 USD",
      target_countries: ["US"],
      gtin: "4006381333931",
    });
  });

  it("leaves out a product with no brand, which the others take", () => {
    expect(feedSkipReason("chatgpt", product({ brand: null }))).toBe(NO_BRAND);
    expect(feedItem("chatgpt", product({ brand: null }), store)).toBeNull();
    expect(feedItem("meta", product({ brand: null }), store)).not.toBeNull();
  });
});

describe("a product sold in several options", () => {
  const several = product({
    items: [
      item({ id: "markii-7-1", variantId: 1, title: "Tea - S / Mint", options: [{ name: "Size", value: "S" }, { name: "Scent", value: "Mint: cool, fresh" }] }),
      item({ id: "markii-7-2", variantId: 2, title: "Tea - L / Mint", options: [{ name: "Size", value: "L" }, { name: "Scent", value: "Mint" }], priceMinor: 2999, regularMinor: 3999, gtin: null }),
      item({ id: "markii-7-3", variantId: 3, title: "Tea - Sample", priceMinor: 0 }),
    ],
  });

  it("is an entry for each in one group, with a link that opens on it. A free one is left out", () => {
    const $ = load(`<x>${feedItem("meta", several, store)}</x>`, { xml: true });
    const all = (name: string) => $(name.replace(":", "\\:")).map((_, e) => $(e).text()).get();
    expect(all("g:id")).toEqual(["markii-7-1", "markii-7-2"]);
    expect(all("g:item_group_id")).toEqual(["markii-7", "markii-7"]);
    expect(all("g:size")).toEqual(["S", "L"]);
    expect(all("g:additional_variant_attribute")).toEqual(["Scent:Mint  cool  fresh", "Scent:Mint"]);
    expect(all("link")).toEqual([
      "https://tea.example/p/green-tea?variant=1&utm_source=meta",
      "https://tea.example/p/green-tea?variant=2&utm_source=meta",
    ]);
    expect(feedItem("microsoft", several, store)).not.toContain("additional_variant_attribute");
  });

  it("tells ChatGPT the same in its own words", () => {
    const lines = feedItem("chatgpt", several, store)!.trimEnd().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      item_id: "markii-7-2",
      group_id: "markii-7",
      listing_has_variations: true,
      variant_dict: { Size: "L", Scent: "Mint" },
      size: "L",
      price: "39.99 USD",
      sale_price: "29.99 USD",
      url: "https://tea.example/p/green-tea?variant=2&utm_source=chatgpt.com",
    });
    expect(lines[1]).not.toHaveProperty("gtin");
    expect(JSON.parse(feedItem("chatgpt", product(), store)!)).not.toHaveProperty("group_id");
  });
});

it("leaves out what no shopping site can list, and knows only its own file names", () => {
  for (const over of [{ images: [] }, { items: [item({ priceMinor: 0 })] }, { requiresTierId: 1 }, { grantsRenewalInterval: "month" }]) {
    expect(feedItem("microsoft", product(over), store)).toBeNull();
  }
  expect(feedByFile("meta.xml")).toBe("meta");
  expect(feedByFile("constructor")).toBeNull();
});
