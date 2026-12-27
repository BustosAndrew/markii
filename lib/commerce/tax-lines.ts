import { allocate, shareOfUnits } from "./allocation";

/**
 * An order's lines as Stripe Tax sees them, and back again on a refund (§18.6).
 * Pure: the calls themselves are in `lib/payments/stripe-tax.ts`.
 */

/** A line as the tax engines need it. Amounts are net of discount. */
export type TaxableLine = {
  /** Stable within the cart, so a re-calculation matches line for line. */
  reference: string;
  amountMinor: number;
  quantity: number;
  /** The product's own Stripe tax code, if it carries one. */
  taxCode: string | null;
};

/**
 * Stripe's product tax code for goods that are not taxed.
 *
 * Named rather than inlined because it is the one tax code this codebase ever
 * chooses on a merchant's behalf, and it is chosen only to carry a decision the
 * merchant already made (`taxable: false`) into the vocabulary Stripe
 * understands. Every other code comes from the variant or the store's default.
 */
const STRIPE_NON_TAXABLE_CODE = "txcd_00000000";

/** The code a variant, or a product without any, is taxed under. Null: the store's default. */
export function stripeTaxCode(sold: { taxable: boolean; taxCode?: string | null }): string | null {
  return sold.taxable ? (sold.taxCode ?? null) : STRIPE_NON_TAXABLE_CODE;
}

const untaxed = (line: Pick<TaxableLine, "taxCode">) => line.taxCode === STRIPE_NON_TAXABLE_CODE;

/** Every line is one the merchant marked not taxable, so no rate or address is needed to know the tax. */
export function nothingTaxable(lines: TaxableLine[]): boolean {
  return lines.length > 0 && lines.every(untaxed);
}

/**
 * What a manual rate applies to: the goods the merchant taxes, plus delivery in
 * the proportion they make up of the basket. Delivering an untaxed item is not
 * taxed, and one taxed item does not make the whole delivery charge taxed.
 */
export function manualTaxBase(lines: TaxableLine[], shippingMinor: number): number {
  const goods = lines.reduce((n, l) => n + l.amountMinor, 0);
  const taxed = lines.reduce((n, l) => n + (untaxed(l) ? 0 : l.amountMinor), 0);
  // Goods that came to nothing have no proportion to give, so delivery is taxed whole.
  if (goods === 0) return nothingTaxable(lines) ? 0 : shippingMinor;
  // BigInt for the same reason as in `allocate`.
  return taxed + Number((BigInt(shippingMinor) * BigInt(taxed) + BigInt(Math.floor(goods / 2))) / BigInt(goods));
}

/** A manual rate's tax by line: on the lines it was charged for, and none on the untaxed ones. */
export function manualLineTaxes(taxMinor: number, lines: TaxableLine[], step = 1): Record<string, number> {
  const shares = allocate(taxMinor, lines.map((l) => (untaxed(l) ? 0 : l.amountMinor)), step);
  return Object.fromEntries(lines.map((l, i) => [l.reference, shares[i]]));
}

/**
 * One cart line as what is taxed: the item, and apart from it any add-on taxed
 * under a different code. A mug added to an exempt loaf is still a taxed mug.
 *
 * Add-ons that share the item's code stay inside it, because Stripe takes at most
 * 100 lines and splitting those would change nothing. The line's discount is
 * spread over its parts by price, as the sales-fee split spreads it (`partsOf`).
 */
export function taxableParts(line: {
  id: number;
  quantity: number;
  /** `(unit + add-ons) × quantity`, before discount. */
  subtotalMinor: number;
  discountMinor: number;
  taxCode: string | null;
  addOns: { productId: number; unitPriceMinor: number; taxCode: string | null }[];
  /** The currency's `chargeStep`. */
  step?: number;
}): TaxableLine[] {
  const addOns = line.addOns.map((a) => ({
    reference: `line:${line.id}:${a.productId}`,
    amountMinor: a.unitPriceMinor * line.quantity,
    taxCode: a.taxCode,
  }));
  const own = {
    reference: `line:${line.id}`,
    amountMinor: line.subtotalMinor - addOns.reduce((n, a) => n + a.amountMinor, 0),
    taxCode: line.taxCode,
  };
  const parts = [own, ...addOns];
  const discounts = allocate(line.discountMinor, parts.map((p) => p.amountMinor), line.step);

  const byCode = new Map<string | null, TaxableLine>();
  parts.forEach((p, i) => {
    const net = p.amountMinor - discounts[i];
    const same = byCode.get(p.taxCode);
    if (same) same.amountMinor += net;
    else byCode.set(p.taxCode, { ...p, amountMinor: net, quantity: line.quantity });
  });
  return [...byCode.values()];
}

/**
 * The order's tax by line, as each line was taxed. Tax on delivery has no line of
 * its own, so it goes with the tax on the goods; when no line was taxed, or the
 * engine did not itemise its answer, it follows the price.
 */
export function taxByLine(taxMinor: number, lineTaxes: number[] | null, netTotals: number[], step = 1): number[] {
  return allocate(taxMinor, lineTaxes?.some((t) => t > 0) ? lineTaxes : netTotals, step);
}

/** What Stripe filed for a sale. Amounts are as listed: tax is inside them only on a tax-inclusive store. */
export type FiledSale = {
  lines: { id: string; reference: string; amountMinor: number; taxMinor: number }[];
  shipping: { amountMinor: number; taxMinor: number };
};

/** Positive amounts to take off a filed sale. */
export type ReversalParts = {
  lines: { id: string; amountMinor: number; taxMinor: number; quantity: number }[];
  shipping: { amountMinor: number; taxMinor: number };
};

/**
 * A partial refund as the filed lines it takes back, so what is un-filed is the
 * tax that was returned. A flat amount is spread by Stripe over the whole sale:
 * refunding an exempt item would then un-file tax the merchant still owes.
 *
 * Null when a line cannot be matched to the filing; the caller falls back to the
 * flat amount.
 */
export function reversalParts(input: {
  filed: FiledSale;
  lines: {
    references: string[];
    /** Units on the order line, units returned before this refund, and units in it. */
    quantity: number;
    alreadyRefunded: number;
    units: number;
    /** Tax this refund returns for the line. Zero on a tax-inclusive store. */
    taxMinor: number;
  }[];
  shippingMinor: number;
  shippingAlreadyRefundedMinor: number;
  /** Tax sits inside the listed prices. */
  inclusive: boolean;
}): ReversalParts | null {
  const byReference = new Map(input.filed.lines.map((l) => [l.reference, l]));
  const out: ReversalParts = { lines: [], shipping: { amountMinor: input.shippingMinor, taxMinor: 0 } };

  for (const line of input.lines) {
    if (line.references.length === 0) return null;
    for (const reference of line.references) {
      const filed = byReference.get(reference);
      if (!filed) return null;
      const share = (minor: number) => shareOfUnits(minor, line.alreadyRefunded, line.units, line.quantity);
      const part = { amountMinor: share(filed.amountMinor), taxMinor: share(filed.taxMinor) };
      if (part.amountMinor > 0 || part.taxMinor > 0) out.lines.push({ id: filed.id, quantity: line.units, ...part });
    }
  }

  /**
   * Delivery's tax. Added on top, it was refunded inside the lines' tax
   * (`taxByLine`), so it is whatever that returned beyond the goods' own. Inside
   * the price, it goes back with the delivery charge it is part of.
   */
  const { shipping } = input.filed;
  const goods = out.lines.reduce((n, l) => n + l.taxMinor, 0);
  out.shipping.taxMinor = input.inclusive
    ? shareOfUnits(shipping.taxMinor, input.shippingAlreadyRefundedMinor, input.shippingMinor, shipping.amountMinor)
    : Math.min(Math.max(input.lines.reduce((n, l) => n + l.taxMinor, 0) - goods, 0), shipping.taxMinor);
  return out;
}
