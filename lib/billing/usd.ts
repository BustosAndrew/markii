import { eq } from "drizzle-orm";
import { currencyExponent } from "@markii/renderer/money";
import { exchangeRates, type DbHandle } from "../db";

/**
 * What Markii counts and bills in (D134). A plan's threshold is one number of US
 * dollars for every account, so each sale is worth what it comes to in dollars, at
 * the rate on the day, whatever the account's or the store's currency is.
 */
export const BILLING_CURRENCY = "USD";

/** A rate as `numeric(18, 8)` holds it. Kept as text, so no amount is ever multiplied as a float. */
const RATE = /^(\d+)(?:\.(\d{1,8}))?$/;

/** Half to even, the same way for a refund as for the sale it takes back. */
function divideHalfEven(top: bigint, bottom: bigint): bigint {
  const size = top < 0n ? -top : top;
  const whole = size / bottom;
  const twice = (size % bottom) * 2n;
  const up = twice > bottom || (twice === bottom && whole % 2n === 1n);
  const rounded = up ? whole + 1n : whole;
  return top < 0n ? -rounded : rounded;
}

/**
 * An amount in US cents. `perUsd` is how much of the currency one dollar buys, the
 * way round that keeps enough digits for a currency worth very little.
 */
export function toUsdMinor(amountMinor: number, currency: string, perUsd: string): number {
  const m = RATE.exec(perUsd);
  const rate = m ? BigInt(m[1] + (m[2] ?? "").padEnd(8, "0")) : 0n;
  if (rate <= 0n) throw new Error(`Not an exchange rate: ${perUsd}`);
  const scale = (digits: number) => 10n ** BigInt(digits);
  return Number(
    divideHalfEven(
      BigInt(amountMinor) * scale(8 + currencyExponent(BILLING_CURRENCY)),
      rate * scale(currencyExponent(currency)),
    ),
  );
}

/**
 * How much of `currency` one US dollar buys, as last published. **Null when nobody
 * publishes one for it**: the sale goes through, uncounted and with no fee, and the
 * meter says so. A rate is never guessed.
 */
export async function perUsd(handle: DbHandle, currency: string): Promise<string | null> {
  const code = currency.toUpperCase();
  if (code === BILLING_CURRENCY) return "1";
  const [row] = await handle
    .select({ perUsd: exchangeRates.perUsd })
    .from(exchangeRates)
    .where(eq(exchangeRates.currency, code))
    .limit(1);
  return row?.perUsd ?? null;
}
