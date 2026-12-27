import { hasNoFractions, isChargeable } from "@markii/renderer/money";
import { badRequest } from "../api";

/**
 * Refuses an amount no payment could be made of: a króna price with a fraction
 * (D136). Checked where a price is saved, because Stripe would otherwise refuse the
 * payment, in front of a shopper. Null and left-out amounts are nothing to check.
 */
export function assertChargeable(currency: string, ...amounts: (number | null | undefined)[]): void {
  if (!hasNoFractions(currency) || amounts.every((a) => a == null || isChargeable(a, currency))) return;
  const code = currency.toUpperCase();
  throw badRequest(`${code} prices have to be whole, with no fractions. Amounts are sent with two zeros at the end: 1,500 ${code} is 150000.`);
}
