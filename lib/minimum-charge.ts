import { formatMinor } from "@markii/renderer/money";

/**
 * The smallest card payment Stripe takes, in each currency's minor unit
 * (docs.stripe.com/currencies, read 2026-12-27).
 *
 * **For warnings only, never to refuse a sale** (D143). What applies is the minimum
 * of the currency the merchant is paid out in, after conversion, which only Stripe
 * knows, and some ways to pay have none. So a small payment is always tried, and
 * Stripe's own refusal is what turns a shopper away.
 */
const SMALLEST: Record<string, number> = {
  USD: 50, AED: 200, AUD: 50, BRL: 50, CAD: 50, CHF: 50, CZK: 1500, DKK: 250, EUR: 50, GBP: 30,
  HKD: 400, HUF: 17500, INR: 50, JPY: 50, KRW: 50, MXN: 1000, MYR: 200, NOK: 300, NZD: 50, PLN: 200,
  RON: 200, SEK: 300, SGD: 50, THB: 1000, ZAR: 50,
};

/** The smallest card payment in this currency, or null where Stripe names none. */
export function smallestCharge(currency: string): number | null {
  return SMALLEST[currency.toUpperCase()] ?? null;
}

/** Above nothing, and still too small to be paid by card on its own. */
export function tooSmallForCard(amountMinor: number, currency: string): boolean {
  const smallest = smallestCharge(currency);
  return smallest !== null && amountMinor > 0 && amountMinor < smallest;
}

/** The note beside a price that is too small to be paid for alone. Null when it is not. */
export function smallPriceNote(amountMinor: number | null, currency: string): string | null {
  const smallest = smallestCharge(currency);
  if (amountMinor === null || smallest === null || !tooSmallForCard(amountMinor, currency)) return null;
  return (
    `Stripe refuses card payments under about ${formatMinor(smallest, currency)}, ` +
    "so nobody can buy this on its own by card."
  );
}
