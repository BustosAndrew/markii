import { describe, expect, it } from "vitest";
import { groupId, itemTitle, listedProduct, traitsOf, type ListedVariantRow } from "./listing";

/** What each size and colour is told to a shopping site as (D163). */
const EAN = "4006381333931";
const row = (over: object = {}) => ({
  id: 7, name: "Tee", slug: "tee", description: null, currency: "USD", images: ["https://files.example/a.jpg"], requiresTierId: null,
  grantsRenewalInterval: "none", brand: "Knit & Co", condition: "new" as const, priceCents: 1500, compareAtMinor: null, stock: 3, trackStock: true, gtin: EAN, ...over,
});
const variant = (id: number, size: string, over: Partial<ListedVariantRow> = {}): ListedVariantRow => ({
  id, title: `${size} / Red`, optionValues: { Red: "x", Size: size, Colour: "Red" }, priceMinor: 2000, compareAtMinor: null, barcode: null, available: 2, ...over,
});
const none = { minor: 0, blocked: false };
const list = (over: object, variants: ListedVariantRow[], addOns = none) => listedProduct(row(over), variants, ["Size", "Colour"], addOns);

describe("a product sold in one option", () => {
  it("is one item under the id it has always had, with no group", () => {
    const p = list({ compareAtMinor: 2000 }, []);
    expect(p.items).toEqual([
      { id: "markii-7", variantId: null, title: "Tee", options: [], priceMinor: 1500, regularMinor: 2000, inStock: true, gtin: EAN },
    ]);
    expect(groupId(p)).toBeNull();
  });

  it("takes its price and stock from its only variant, and needs no choice in the link", () => {
    const p = list({}, [variant(4, "M", { available: 0 })]);
    expect(p.items).toMatchObject([{ id: "markii-7-4", variantId: null, title: "Tee", priceMinor: 2000, inStock: false, gtin: EAN }]);
    expect(groupId(p)).toBeNull();
  });
});

describe("a product sold in several", () => {
  const p = list({}, [variant(4, "S", { barcode: "036000-291452" }), variant(5, "M", { available: -1, priceMinor: 2500, compareAtMinor: 2500, barcode: "SHELF-4" })]);

  it("is an item for each, with its own price, stock and barcode", () => {
    expect(groupId(p)).toBe("markii-7");
    expect(p.items).toEqual([
      {
        id: "markii-7-4", variantId: 4, title: "Tee - S / Red", priceMinor: 2000, regularMinor: null, inStock: true, gtin: "036000291452",
        options: [{ name: "Size", value: "S" }, { name: "Colour", value: "Red" }],
      },
      // The product's own barcode is one item's, and nobody knows which. A regular price equal to the price is no sale.
      expect.objectContaining({ id: "markii-7-5", priceMinor: 2500, regularMinor: null, inStock: false, gtin: null }),
    ]);
  });

  it("costs what a shopper is charged, before the sale and during it", () => {
    const on = list({}, [variant(4, "S", { compareAtMinor: 3000 }), variant(5, "M")], { minor: 500, blocked: false });
    expect(on.items.map((i) => [i.priceMinor, i.regularMinor])).toEqual([[2500, 3500], [2500, null]]);
  });

  it("is in stock when nothing is counted, and never when it cannot be bought", () => {
    const uncounted = [variant(4, "S", { available: 0 }), variant(5, "M")];
    expect(list({ trackStock: false }, uncounted).items.map((i) => i.inStock)).toEqual([true, true]);
    expect(list({ trackStock: false }, uncounted, { minor: 0, blocked: true }).items.map((i) => i.inStock)).toEqual([false, false]);
  });
});

it("keeps what tells two items apart when a title is too long", () => {
  const title = itemTitle("x".repeat(200), "Large");
  expect(title).toHaveLength(150);
  expect(title.endsWith("x - Large")).toBe(true);
  expect(itemTitle("Tee", "y".repeat(200))).toHaveLength(150);
});

it("knows size and color by the names merchants give them, in every language a store can be in", () => {
  const known = (name: string) => Object.keys(traitsOf([{ name, value: "v" }]).known);
  for (const name of ["Color", " COLOUR ", "Couleur", "Farbe", "Colore", "Cor", "カラー"]) expect(known(name), name).toEqual(["color"]);
  for (const name of ["Size", "Tamaño", "Taille", "Größe", "Taglia", "Tamanho", "サイズ"]) expect(known(name), name).toEqual(["size"]);
  expect(traitsOf([{ name: "Scent", value: "Mint" }, { name: "Size", value: "z".repeat(101) }])).toEqual({
    known: {},
    others: [{ name: "Scent", value: "Mint" }, { name: "Size", value: "z".repeat(101) }],
  });
});
