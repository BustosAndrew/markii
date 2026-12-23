import { describe, expect, it } from "vitest";
import {
  manualLineTaxes,
  manualTaxBase,
  nothingTaxable,
  reversalParts,
  stripeTaxCode,
  taxableParts,
  taxByLine,
  type FiledSale,
} from "./tax-lines";

/**
 * Which tax belongs to which line (§18.6). Pure, no Stripe. Getting it wrong
 * charges tax on an exempt item, or refunds tax nobody paid on it.
 */

const EXEMPT = "txcd_00000000";

describe("stripeTaxCode", () => {
  it("sends an untaxed variant as Stripe's non-taxable code, whatever code it also carries", () => {
    expect(stripeTaxCode({ taxable: false, taxCode: "txcd_1" })).toBe(EXEMPT);
    expect(stripeTaxCode({ taxable: true, taxCode: "txcd_1" })).toBe("txcd_1");
    expect(stripeTaxCode({ taxable: true, taxCode: null })).toBeNull();
    // A product without variants has no code of its own.
    expect(stripeTaxCode({ taxable: true })).toBeNull();
    expect(stripeTaxCode({ taxable: false })).toBe(EXEMPT);
  });
});

describe("taxableParts", () => {
  const line = { id: 7, quantity: 2, subtotalMinor: 6000, discountMinor: 0, taxCode: EXEMPT as string | null };

  it("taxes an add-on under its own code, not the item's", () => {
    expect(taxableParts({ ...line, addOns: [{ productId: 9, unitPriceMinor: 1000, taxCode: null }] })).toEqual([
      { reference: "line:7", amountMinor: 4000, quantity: 2, taxCode: EXEMPT },
      { reference: "line:7:9", amountMinor: 2000, quantity: 2, taxCode: null },
    ]);
  });

  it("keeps add-ons taxed alike inside the line", () => {
    const parts = taxableParts({
      ...line,
      taxCode: null,
      addOns: [
        { productId: 9, unitPriceMinor: 1000, taxCode: null },
        { productId: 10, unitPriceMinor: 500, taxCode: null },
      ],
    });
    expect(parts).toEqual([{ reference: "line:7", amountMinor: 6000, quantity: 2, taxCode: null }]);
  });

  it("spreads the line's discount over its parts, losing nothing", () => {
    const parts = taxableParts({
      ...line,
      discountMinor: 1001,
      addOns: [{ productId: 9, unitPriceMinor: 1000, taxCode: null }],
    });
    expect(parts.map((p) => p.amountMinor)).toEqual([3333, 1666]);
    expect(parts.reduce((n, p) => n + p.amountMinor, 0)).toBe(6000 - 1001);
  });
});

describe("a manual rate", () => {
  const line = (id: number, amountMinor: number, taxCode: string | null = null) => ({
    reference: `line:${id}`, amountMinor, quantity: 1, taxCode,
  });

  it("taxes everything when nothing is marked, delivery included", () => {
    expect(manualTaxBase([line(1, 4000), line(2, 1000, "txcd_1")], 800)).toBe(5800);
    expect(manualTaxBase([], 0)).toBe(0);
  });

  it("leaves out what is not taxable, and its share of delivery", () => {
    expect(manualTaxBase([line(1, 1000), line(2, 3000, EXEMPT)], 800)).toBe(1000 + 200);
    // Rounded to the nearest minor unit: a third of 100.
    expect(manualTaxBase([line(1, 1), line(2, 2, EXEMPT)], 100)).toBe(1 + 33);
  });

  it("taxes nothing at all when nothing is taxable, even goods that cost nothing", () => {
    expect(manualTaxBase([line(1, 3000, EXEMPT)], 800)).toBe(0);
    expect(manualTaxBase([line(1, 0, EXEMPT)], 800)).toBe(0);
    expect(nothingTaxable([line(1, 0, EXEMPT)])).toBe(true);
    expect(nothingTaxable([line(1, 0, EXEMPT), line(2, 1)])).toBe(false);
    expect(nothingTaxable([])).toBe(false);
  });

  it("still taxes delivery when a discount took the goods to zero", () => {
    expect(manualTaxBase([line(1, 0)], 800)).toBe(800);
  });

  it("puts its tax on the taxed lines only", () => {
    expect(manualLineTaxes(105, [line(1, 1000), line(2, 3000, EXEMPT)])).toEqual({ "line:1": 105, "line:2": 0 });
  });
});

describe("taxByLine", () => {
  it("leaves an exempt line without tax", () => {
    expect(taxByLine(400, [400, 0], [5000, 5000])).toEqual([400, 0]);
  });

  it("puts delivery's tax with the taxed goods", () => {
    expect(taxByLine(460, [300, 100, 0], [1, 1, 1])).toEqual([345, 115, 0]);
  });

  it("follows the price when no line was taxed, or only the whole order was", () => {
    expect(taxByLine(60, [0, 0], [2000, 1000])).toEqual([40, 20]);
    expect(taxByLine(60, null, [2000, 1000])).toEqual([40, 20]);
  });
});

describe("reversalParts", () => {
  const filed: FiledSale = {
    lines: [
      { id: "tax_li_a", reference: "line:1", amountMinor: 5000, taxMinor: 200 },
      { id: "tax_li_b", reference: "line:1:9", amountMinor: 1000, taxMinor: 0 },
      { id: "tax_li_c", reference: "line:2", amountMinor: 3000, taxMinor: 0 },
    ],
    shipping: { amountMinor: 800, taxMinor: 32 },
  };
  const back = (over: { references: string[]; quantity?: number; alreadyRefunded?: number; units?: number; taxMinor?: number }) => ({ quantity: 1, alreadyRefunded: 0, units: 1, taxMinor: 0, ...over });
  const refund = { filed, shippingMinor: 0, shippingAlreadyRefundedMinor: 0, inclusive: false };

  it("un-files no tax for an exempt item", () => {
    expect(reversalParts({ ...refund, lines: [back({ references: ["line:2"] })] })).toEqual({
      lines: [{ id: "tax_li_c", amountMinor: 3000, taxMinor: 0, quantity: 1 }],
      shipping: { amountMinor: 0, taxMinor: 0 },
    });
  });

  it("puts tax returned beyond the goods' own on delivery", () => {
    // The line carried delivery's 32 as well (`taxByLine`), so 232 came back with it.
    const parts = reversalParts({ ...refund, lines: [back({ references: ["line:1", "line:1:9"], taxMinor: 232 })] });
    expect(parts?.lines.map((l) => [l.id, l.amountMinor, l.taxMinor])).toEqual([
      ["tax_li_a", 5000, 200],
      ["tax_li_b", 1000, 0],
    ]);
    expect(parts?.shipping).toEqual({ amountMinor: 0, taxMinor: 32 });
  });

  it("returns exactly what was filed however many refunds it takes", () => {
    const step = (alreadyRefunded: number, units: number) =>
      reversalParts({ ...refund, lines: [back({ references: ["line:1"], quantity: 3, alreadyRefunded, units })] })!.lines[0];
    const steps = [step(0, 1), step(1, 1), step(2, 1)];
    expect(steps.reduce((n, l) => n + l.amountMinor, 0)).toBe(5000);
    expect(steps.reduce((n, l) => n + l.taxMinor, 0)).toBe(200);
  });

  it("takes delivery's tax back with the delivery charge when prices include tax", () => {
    const half = reversalParts({ ...refund, inclusive: true, lines: [], shippingMinor: 400 });
    expect(half?.shipping).toEqual({ amountMinor: 400, taxMinor: 16 });
  });

  it("gives up on a line it cannot match, rather than un-filing part of a refund", () => {
    expect(reversalParts({ ...refund, lines: [back({ references: ["line:404"] })] })).toBeNull();
    expect(reversalParts({ ...refund, lines: [back({ references: [] })] })).toBeNull();
  });
});
