/**
 * How many decimals a currency's minor unit has, **as Stripe counts them** (D136),
 * because the amount stored is the amount charged. Everything not listed has two,
 * USDC included: `lib/x402.ts` turns that into the token's own units.
 *
 * Written out, never asked of `Intl`: it gives the forint, the rupiah and some
 * others none, and its answer changes with the version of Node or the browser. A
 * 5,000 Ft product was then charged as 50 Ft.
 *
 * https://docs.stripe.com/currencies
 */
const NO_DECIMALS = new Set("BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF".split(" "));
const THREE_DECIMALS = new Set("BHD JOD KWD OMR TND".split(" "));

/** Two decimals to Stripe, which must always be zeros: it refuses a charge or a refund of anything else. */
const ALWAYS_WHOLE = new Set(["ISK", "UGX"]);

/** Written without decimals where they are used, so a whole amount is shown without them. */
const SHOWN_WHOLE = new Set("AFN ALL COP HUF IDR IQD IRR ISK KPW LAK LBP MMK PKR SLL SOS SYP UGX YER".split(" "));

/** Minor-unit digits for a currency. Never assume 2 (D31). */
export function currencyExponent(currency: string): number {
  const code = currency.toUpperCase();
  return NO_DECIMALS.has(code) ? 0 : THREE_DECIMALS.has(code) ? 3 : 2;
}

/** The smallest amount a payment can move by, in minor units: 100 for the króna, 1 for nearly everything. */
export function chargeStep(currency: string): number {
  return ALWAYS_WHOLE.has(currency.toUpperCase()) ? 100 : 1;
}

/** Whether a payment or a refund of exactly this much can be made. */
export function isChargeable(amountMinor: number, currency: string): boolean {
  return amountMinor % chargeStep(currency) === 0;
}

/** A worked-out amount (a percentage, a tax) at the nearest one that can be charged, half up. */
export function roundToCharge(amountMinor: number, currency: string): number {
  const step = chargeStep(currency);
  return Math.floor((amountMinor + step / 2) / step) * step;
}

/** Whether prices are whole numbers only, so a form asks for 1500 and not 19.99. */
export function hasNoFractions(currency: string): boolean {
  return chargeStep(currency) === 10 ** currencyExponent(currency);
}

/**
 * Format an integer minor-unit amount (`*Minor` fields, API §16 onward).
 * Scaling happens once, here, against the currency's own exponent — callers
 * must never divide by 100 or pin `minimumFractionDigits` (D31).
 */
export function formatMinor(
  amountMinor: number,
  currency: string,
  locale = "en-US",
): string {
  const code = currency.toUpperCase();
  const exponent = currencyExponent(code);
  const amount = amountMinor / 10 ** exponent;
  const shown = SHOWN_WHOLE.has(code) && Number.isInteger(amount) ? 0 : exponent;
  const digits = {
    minimumFractionDigits: shown,
    maximumFractionDigits: shown,
  };

  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      ...digits,
    }).format(amount);
  } catch {
    // Not an ISO 4217 code (USDC) — Intl rejects it, so suffix the code.
    return `${new Intl.NumberFormat(locale, digits).format(amount)} ${code}`;
  }
}

/**
 * The same amount as a **plain decimal string** — for CSV cells, accounting
 * imports, and anywhere a machine reads the number back.
 *
 * {@link formatMinor} is for humans and adds a symbol and grouping separators;
 * a `1,523.00` in a comma-separated file is two columns, and `$` is not a digit.
 *
 * The scaling is integer and string work, never `minor / 100`: the exponent is
 * the currency's (JPY has none, D31), and float division is exactly what the
 * money rule forbids.
 */
export function decimalMinor(amountMinor: number, currency: string): string {
  const exponent = currencyExponent(currency);
  if (exponent === 0) return String(amountMinor);
  const digits = String(Math.abs(amountMinor)).padStart(exponent + 1, "0");
  const sign = amountMinor < 0 ? "-" : "";
  return `${sign}${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

/**
 * The inverse of {@link decimalMinor}: a typed decimal (`"19.99"`, `"1500"`)
 * → integer minor units of `currency`, by string work. Null for anything that
 * is not a plain non-negative amount, or that has more decimals than the
 * currency does (`"1500.5"` yen or króna) — rounding a price is the merchant's
 * call, not a form's.
 */
export function parseDecimalToMinor(value: string, currency: string): number | null {
  const exponent = currencyExponent(currency);
  const m = /^(\d+)(?:\.(\d*))?$/.exec(value.trim());
  if (!m || (m[2] ?? "").length > exponent) return null;
  const minor = Number(m[1]) * 10 ** exponent + Number((m[2] ?? "").padEnd(exponent, "0") || "0");
  return Number.isSafeInteger(minor) && isChargeable(minor, currency) ? minor : null;
}

/**
 * Legacy `*Cents` fields from API §1–8. Despite the name they hold the
 * currency's **own** minor unit — checkout has always charged them that way
 * (`unitPriceOf`), and display now agrees, so this is {@link formatMinor}
 * under its old name. It divided by 100 for every currency until 2026-10-29,
 * which showed a yen product at 1/100 of what it charged (D49).
 */
export function formatCents(
  cents: number,
  currency = "USD",
  locale = "en-US",
): string {
  return formatMinor(cents, currency, locale);
}
