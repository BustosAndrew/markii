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

  it("keeps a zero-decimal currency's prices whole", () => {
    const { offers } = productStructuredData(
      { ...base, currency: "JPY", variants: [variant(1, "S", 1500), variant(2, "L", 1800)] },
      "Shop",
      "https://s.test",
    );
    expect(offers).toMatchObject({ lowPrice: "1500", highPrice: "1800", priceCurrency: "JPY" });
  });
});
