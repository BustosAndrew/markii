import { describe, expect, it } from "vitest";
import {
  addOnName,
  countedAddOnUnits,
  inStock,
  normalizeChoices,
  optionsToChoose,
  addOnTaxCode,
  pickAddOn,
  renews,
  sameChoices,
  soldVariants,
  type AddOnCatalog,
} from "./add-ons";

const listed = [
  { productId: 9, mandatory: true },
  { productId: 3, mandatory: false },
  { productId: 2, mandatory: false },
];

describe("normalizeChoices", () => {
  it("sorts and de-duplicates, so one choice is one line however it was sent", () => {
    expect(normalizeChoices(listed, [3, 2, 3])).toEqual([2, 3]);
    expect(sameChoices(normalizeChoices(listed, [3, 2]), normalizeChoices(listed, [2, 3]))).toBe(true);
  });

  it("drops what was never on offer, and a required add-on nobody picked an option of", () => {
    expect(normalizeChoices(listed, [9, 77, { productId: 78, variantId: 1 }])).toEqual([]);
  });

  it("keeps the option picked, whichever way round the ids came", () => {
    const expected = [{ productId: 3, variantId: 31 }, { productId: 9, variantId: 91 }];
    expect(normalizeChoices(listed, [3, { productId: 9, variantId: 91 }, { productId: 3, variantId: 31 }])).toEqual(expected);
    expect(normalizeChoices(listed, [{ productId: 3, variantId: 31 }, 3, { productId: 9, variantId: 91 }])).toEqual(expected);
  });

  it("tells two options of one add-on apart", () => {
    expect(sameChoices([{ productId: 3, variantId: 31 }], [{ productId: 3, variantId: 32 }])).toBe(false);
    expect(sameChoices([3], [{ productId: 3, variantId: 32 }])).toBe(false);
  });
});

describe("addOnTaxCode", () => {
  const options = new Map([
    [2, [{ id: 21, title: "S", priceMinor: 900, available: 1, continueSelling: false, taxCode: "txcd_20030000" }]],
  ]);
  const catalog: AddOnCatalog = { options, stock: new Map() };

  it("follows the product until it has options, then the picked option", () => {
    expect(addOnTaxCode(catalog, { id: 3, taxable: false }, null)).toBe("txcd_00000000");
    expect(addOnTaxCode(catalog, { id: 3, taxable: true }, null)).toBeNull();
    expect(addOnTaxCode(catalog, { id: 2, taxable: false }, 21)).toBe("txcd_20030000");
  });
});

describe("pickAddOn", () => {
  const option = (id: number, title: string, priceMinor: number, available: number, continueSelling = false) => ({
    id, title, priceMinor, available, continueSelling, taxCode: null,
  });
  const catalog: AddOnCatalog = {
    options: new Map([
      [1, [option(11, "Default", 700, 5)]],
      [2, [option(21, "S", 900, 0), option(22, "L", 500, 3), option(23, "XL", 950, -4, true)]],
    ]),
    stock: new Map([[3, 8]]),
  };
  const product = (id: number) => ({ id, priceCents: 100 });

  it("sells a product without options at its own price and count", () => {
    expect(pickAddOn(catalog, product(3), null)).toMatchObject({ variantId: null, priceMinor: 100, left: 8, needsOption: false });
  });

  it("uses a lone option without asking, and does not name it", () => {
    const picked = pickAddOn(catalog, product(1), null);
    expect(picked).toMatchObject({ variantId: 11, priceMinor: 700, left: 5, needsOption: false });
    expect(addOnName({ name: "Mug" }, picked)).toBe("Mug");
    expect(optionsToChoose(catalog, 1)).toBeUndefined();
  });

  it("charges the option picked, names it, and counts its own stock", () => {
    const picked = pickAddOn(catalog, product(2), 22);
    expect(picked).toMatchObject({ variantId: 22, priceMinor: 500, left: 3 });
    expect(addOnName({ name: "Mug" }, picked)).toBe("Mug — L");
    expect(pickAddOn(catalog, product(2), 23).left).toBeNull();
  });

  it("never guesses between several, nor falls back when the one picked is gone", () => {
    for (const variantId of [null, 999]) {
      expect(pickAddOn(catalog, product(2), variantId)).toMatchObject({ variantId: null, priceMinor: 500, needsOption: true });
    }
  });

  it("does not swap a removed option for the only one left, and offers that one to pick", () => {
    expect(pickAddOn(catalog, product(1), 999)).toMatchObject({ variantId: null, needsOption: true });
    expect(optionsToChoose(catalog, 1, true)?.map((o) => o.id)).toEqual([11]);
  });

  it("is in stock while any option is", () => {
    expect([1, 2, 3].map((id) => inStock(catalog, id))).toEqual([true, true, true]);
    expect(inStock({ options: new Map([[2, [option(21, "S", 900, 0)]]]), stock: new Map() }, 2)).toBe(false);
    expect(optionsToChoose(catalog, 2)?.map((o) => o.sellable)).toEqual([false, true, true]);
  });
});

describe("an add-on whose stock is not counted", () => {
  it("is never short and never sold out", () => {
    const catalog: AddOnCatalog = { options: new Map(), stock: new Map([[7, 0], [8, 0]]), uncounted: new Set([7]) };
    expect(pickAddOn(catalog, { id: 7, priceCents: 500 }, null).left).toBeNull();
    expect(inStock(catalog, 7)).toBe(true);
    expect(pickAddOn(catalog, { id: 8, priceCents: 500 }, null).left).toBe(0);
    expect(inStock(catalog, 8)).toBe(false);
  });
});

describe("what a sale moves", () => {
  const lines = [
    { productId: 1, variantId: 5, quantity: 2, addOns: [{ productId: 7 }, { productId: 8, variantId: 81 }] },
    { productId: 2, variantId: null, quantity: 3, addOns: [{ productId: 7, variantId: null }] },
  ];

  it("counts add-ons without a variant per unit of their line", () => {
    expect([...countedAddOnUnits([...lines, { quantity: 1 }])]).toEqual([[7, 5]]);
  });

  it("lists the variants to hold and ship, the add-ons' beside the line's own", () => {
    expect(soldVariants(lines).filter((v) => v.variantId !== null)).toEqual([
      { productId: 1, variantId: 5, quantity: 2 },
      { productId: 8, variantId: 81, quantity: 2 },
    ]);
  });
});

describe("renews", () => {
  it("is true only of a membership Stripe renews", () => {
    expect(renews({ grantsRenewalInterval: "none" })).toBe(false);
    expect(renews({ grantsRenewalInterval: "month" })).toBe(true);
  });
});
