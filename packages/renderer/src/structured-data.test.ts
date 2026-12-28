import { describe, expect, it } from "vitest";
import { productStructuredData, type OfferVariant } from "./structured-data";

const base = {
  name: "Tee",
  slug: "tee",
  images: [],
  sku: "TEE",
  priceCents: 1400,
  currency: "USD",
  stock: 3,
  continueSelling: false,
};
const variant = (id: number, title: string, priceMinor: number, extra: Partial<OfferVariant> = {}): OfferVariant => ({
  id,
  title,
  priceMinor,
  available: 1,
  continueSelling: false,
  ...extra,
});

describe("productStructuredData offers", () => {
  it("offers a product without variants at its own price", () => {
    const { offers } = productStructuredData(base, "Shop", "https://s.test");
    expect(offers).toMatchObject({ "@type": "Offer", price: "14.00", availability: "https://schema.org/InStock" });
  });

  it("offers a one-variant product at the variant's price — what checkout charges — not the product's", () => {
    const { offers } = productStructuredData({ ...base, variants: [variant(7, "Default", 1600)] }, "Shop", "https://s.test");
    expect(offers).toMatchObject({ "@type": "Offer", price: "16.00", identifier: "7", sku: "TEE" });
    expect(offers).not.toHaveProperty("name", "Default");
  });

  it("offers several variants as an AggregateOffer with one Offer per variant, each naming its id", () => {
    const { offers } = productStructuredData(
      {
        ...base,
        variants: [
          variant(1, "Navy / S", 1600, { sku: "TEE-NS" }),
          variant(2, "Navy / L", 1800, { available: -2 }),
          variant(3, "Red / L", 1500, { available: 0, continueSelling: true }),
        ],
      },
      "Shop",
      "https://s.test",
    );
    expect(offers).toMatchObject({ "@type": "AggregateOffer", lowPrice: "15.00", highPrice: "18.00", offerCount: 3 });
    const each = (offers as { offers: Record<string, unknown>[] }).offers;
    expect(each.map((o) => [o.identifier, o.name, o.price, o.availability])).toEqual([
      ["1", "Navy / S", "16.00", "https://schema.org/InStock"],
      // Oversold reads as out of stock, never as a negative count.
      ["2", "Navy / L", "18.00", "https://schema.org/OutOfStock"],
      ["3", "Red / L", "15.00", "https://schema.org/BackOrder"],
    ]);
    expect(each[0].sku).toBe("TEE-NS");
  });

  it("offers only the variant a link asked for, so a listing of one size reads that size's price", () => {
    const variants = [variant(1, "S", 1600, { gtin: "4006381333931" }), variant(2, "L", 1800)];
    const page = productStructuredData({ ...base, gtin: "036000291452", chosenVariantId: 1, variants }, "Shop", "https://s.test");
    expect(page).toMatchObject({ url: "https://s.test/p/tee?variant=1", gtin: "4006381333931" });
    expect(page.offers).toMatchObject({ "@type": "Offer", price: "16.00", url: "https://s.test/p/tee?variant=1" });
    // With no such variant, or none asked for, it is the whole product, each option at an address of its own.
    const whole = productStructuredData({ ...base, gtin: "036000291452", chosenVariantId: 9, variants }, "Shop", "https://s.test");
    expect(whole.gtin).toBeUndefined();
    expect(whole.offers).toMatchObject({ "@type": "AggregateOffer", offers: [{ gtin: "4006381333931" }, { url: "https://s.test/p/tee?variant=2" }] });
  });

  it("keeps a zero-decimal currency's prices whole", () => {
    const { offers } = productStructuredData(
      { ...base, currency: "JPY", variants: [variant(1, "S", 1500), variant(2, "L", 1800)] },
      "Shop",
      "https://s.test",
    );
    expect(offers).toMatchObject({ lowPrice: "1500", highPrice: "1800", priceCurrency: "JPY" });
  });
});

describe("productStructuredData required add-ons", () => {
  const giftBox = { name: "Gift box", priceMinor: 1900 };

  it("prices them into the offer, as the cart charges them, and names the parts", () => {
    const { offers } = productStructuredData({ ...base, requiredAddOns: [giftBox] }, "Shop", "https://s.test");
    expect(offers).toMatchObject({
      "@type": "Offer",
      price: "33.00",
      priceSpecification: {
        "@type": "CompoundPriceSpecification",
        price: "33.00",
        priceCurrency: "USD",
        priceComponent: [
          { "@type": "UnitPriceSpecification", name: "Tee", price: "14.00" },
          { "@type": "UnitPriceSpecification", name: "Gift box", price: "19.00" },
        ],
      },
    });
  });

  it("adds them to every variant's offer and to the range", () => {
    const { offers } = productStructuredData(
      { ...base, variants: [variant(1, "S", 1600), variant(2, "L", 1800)], requiredAddOns: [giftBox] },
      "Shop",
      "https://s.test",
    );
    expect(offers).toMatchObject({ lowPrice: "35.00", highPrice: "37.00" });
    const each = (offers as { offers: { price: string; priceSpecification: { priceComponent: { name: string }[] } }[] }).offers;
    expect(each.map((o) => o.price)).toEqual(["35.00", "37.00"]);
    expect(each[1].priceSpecification.priceComponent[0].name).toBe("Tee — L");
  });

  it("lists optional add-ons as addOn offers with the id checkout takes, and leaves them out of the price", () => {
    const { offers } = productStructuredData(
      { ...base, optionalAddOns: [{ productId: 42, name: "Gift wrap", priceMinor: 500 }] },
      "Shop",
      "https://s.test",
    );
    expect(offers).toMatchObject({
      price: "14.00",
      addOn: [{ "@type": "Offer", name: "Gift wrap", price: "5.00", priceCurrency: "USD", itemOffered: { productID: "42" } }],
    });
  });

  it("lists each option of an optional add-on with the id checkout takes", () => {
    const variants = [
      { id: 7, title: "S", priceMinor: 500, sellable: true },
      { id: 8, title: "L", priceMinor: 900, sellable: false },
    ];
    const { offers } = productStructuredData(
      { ...base, optionalAddOns: [{ productId: 42, name: "Mug", priceMinor: 500, variants }] },
      "Shop",
      "https://s.test",
    );
    expect((offers as unknown as { addOn: unknown[] }).addOn).toMatchObject([
      { name: "Mug — S", identifier: "7", price: "5.00", itemOffered: { productID: "42" } },
      { name: "Mug — L", identifier: "8", price: "9.00", availability: expect.stringContaining("OutOfStock") },
    ]);
  });

  it("states the range when a required add-on's options differ in price", () => {
    const { offers } = productStructuredData(
      { ...base, requiredAddOns: [{ name: "Mug", priceMinor: 500, priceMaxMinor: 900 }] },
      "Shop",
      "https://s.test",
    );
    expect(offers).toMatchObject({ price: "19.00", priceSpecification: { minPrice: "19.00", maxPrice: "23.00" } });
  });

  it("carries no price specification without them", () => {
    const { offers } = productStructuredData(base, "Shop", "https://s.test");
    expect(JSON.parse(JSON.stringify(offers))).not.toHaveProperty("priceSpecification");
  });
});
