import { hasNoFractions } from "@markii/renderer/money";

/** How to type an amount, said beside a refusal: `50.000` is refused because it could be fifty or fifty thousand (D137). */
export function amountHelp(currency: string): string {
  const code = currency.toUpperCase();
  return hasNoFractions(code)
    ? `Write ${code} amounts as whole numbers, like 50000, with no dot or comma.`
    : `Write ${code} amounts like 1250.50: up to two decimals, and no dot or comma for thousands.`;
}
