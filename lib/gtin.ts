/**
 * Barcode numbers (GTIN: UPC, EAN, JAN and ISBN-13). The last digit is worked out
 * from the others, so a mistyped one can be caught before a shopping site refuses it.
 */

const LENGTHS = [8, 12, 13, 14];

/** The digits, without the spaces and dashes they are printed with. */
export const cleanGtin = (typed: string): string => typed.replace(/[\s-]/g, "");

export function isGtin(value: string): boolean {
  if (!/^\d+$/.test(value) || !LENGTHS.includes(value.length)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export const GTIN_HELP = "That is not a barcode number. It has 8, 12, 13 or 14 digits, printed under the barcode.";

/** A barcode as it may be published, or null: a variant's field also takes a store's own code. */
export function publicGtin(typed: string | null): string | null {
  const digits = cleanGtin(typed ?? "");
  return isGtin(digits) ? digits : null;
}

/**
 * The one barcode that can be given for a whole product. Several options are several
 * items, each with its own, so a product sold in several has none.
 */
export function wholeProductGtin(own: string | null, options: { barcode: string | null }[]): string | null {
  if (options.length > 1) return null;
  return publicGtin(own ?? options[0]?.barcode ?? null);
}
