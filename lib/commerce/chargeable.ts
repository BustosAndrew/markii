import { MAX_AMOUNT_MINOR, chargeStep, currencyExponent, formatMinor, isChargeable } from "@markii/renderer/money";
import { badRequest } from "../api";

/**
 * Refuses an amount no payment could be made of: a króna price with a fraction, a
 * dinar one with a third decimal (D136), or one too large to store. Checked where a
 * price is saved, because Stripe would otherwise refuse the payment, in front of a
 * shopper. Null and left-out amounts are nothing to check.
 */
export function assertChargeable(currency: string, ...amounts: (number | null | undefined)[]): void {
  const code = currency.toUpperCase();
  for (const amount of amounts) {
    if (amount == null) continue;
    if (amount > MAX_AMOUNT_MINOR) {
      throw badRequest(`The largest price in ${code} is ${formatMinor(MAX_AMOUNT_MINOR - (MAX_AMOUNT_MINOR % chargeStep(code)), code)}.`);
    }
    if (isChargeable(amount, code)) continue;
    const zeros = String(chargeStep(code)).slice(1);
    throw badRequest(
      currencyExponent(code) === 3
        ? `${code} prices can have two decimals, not three. Amounts are sent with a zero at the end: 5.12 ${code} is 5120.`
        : `${code} prices have to be whole, with no fractions. Amounts are sent with ${zeros.length} zeros at the end: 1,500 ${code} is 1500${zeros}.`,
    );
  }
}
