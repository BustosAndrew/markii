import { load } from "cheerio";
import { describe, expect, it } from "vitest";
import type { OfferProduct } from "../google-merchant/offers";
import { feedByFile, feedFrame, feedItem, feedSkipReason, NO_BRAND } from "./feeds";

const store = { name: "Tea & Co", url: "https://tea.example", country: "US" };
const product = (over: Partial<OfferProduct> = {}): OfferProduct => ({
  id: 7,
  name: "Green <tea>",
  slug: "green-tea",
  description: "<p>Fresh &amp; loose</p>",
  priceCents: 1999,
  currency: "usd",
  images: ["https://files.example/a.jpg", "/uploads/old.jpg", "https://files.example/b.jpg"],
  stock: 3,
  trackStock: true,
  requiresTierId: null,
  grantsRenewalInterval: "none",
  brand: "Tea & Co",
  gtin: "4006381333931",
  condition: "new",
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
    const $ = load(start + line + feedItem("microsoft", product({ id: 8, name: "Bell\u0007" }), store) + end, { xml: true });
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
    expect(field(feedItem("meta", product({ priceCents: 1500, currency: "JPY" }), store)!, "g:price")).toBe("1500 JPY");
  });

  it("says there is no barcode instead of leaving it to be found missing", () => {
    expect(field(feedItem("meta", product({ gtin: null }), store)!, "g:identifier_exists")).toBe("no");
  });

  it("does not list what is sold out as in stock, or what is not counted as sold out", () => {
    expect(field(feedItem("meta", product({ stock: 0 }), store)!, "g:availability")).toBe("out of stock");
    expect(field(feedItem("meta", product({ stock: 0, trackStock: false }), store)!, "g:availability")).toBe("in stock");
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

it("leaves out what no shopping site can list, and knows only its own file names", () => {
  for (const over of [{ images: [] }, { priceCents: 0 }, { requiresTierId: 1 }, { grantsRenewalInterval: "month" }]) {
    expect(feedItem("microsoft", product(over), store)).toBeNull();
  }
  expect(feedByFile("meta.xml")).toBe("meta");
  expect(feedByFile("constructor")).toBeNull();
});
