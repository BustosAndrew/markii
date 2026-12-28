/**
 * How many decimals a currency's minor unit has, **as Stripe counts them** (D136),
 * because the amount stored is the amount charged. Everything not listed has two,
 * USDC included: `lib/x402.ts` turns that into the token's own units.
 *
 * Written out, never asked of `Intl`: it gives the forint, the rupiah and some
 * others none, and its answer changes with the version of Node or the browser. A
 * 5,000 Ft product was then charged as 50 Ft.
 *
 * What Stripe cannot charge (UYI, IQD, LYD, CLF, UYW) follows ISO 4217. The test
 * goes through the whole of that list.
 *
 * https://docs.stripe.com/currencies
 */
const NO_DECIMALS = new Set("BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF UYI VND VUV XAF XOF XPF".split(" "));
const THREE_DECIMALS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));
const FOUR_DECIMALS = new Set(["CLF", "UYW"]);

/** Two decimals to Stripe, which must always be zeros: it refuses a charge or a refund of anything else. */
const ALWAYS_WHOLE = new Set(["ISK", "UGX"]);

/** The most an amount column holds (`integer`), and so the largest price or order. */
export const MAX_AMOUNT_MINOR = 2_147_483_647;

/** Written without decimals where they are used, so a whole amount is shown without them. */
const SHOWN_WHOLE = new Set("AFN ALL COP HUF IDR IQD IRR ISK KPW LAK LBP MMK PKR SLL SOS SYP UGX YER".split(" "));

/** Minor-unit digits for a currency. Never assume 2 (D31). */
export function currencyExponent(currency: string): number {
  const code = currency.toUpperCase();
  return NO_DECIMALS.has(code) ? 0 : THREE_DECIMALS.has(code) ? 3 : FOUR_DECIMALS.has(code) ? 4 : 2;
}

/**
 * The smallest amount a payment can move by, in minor units: 1 for nearly everything,
 * 100 for the króna, and 10 for the dinars and the Omani rial, whose third decimal
 * Stripe takes only as a zero ("the last decimal place must be zero").
 */
export function chargeStep(currency: string): number {
  const code = currency.toUpperCase();
  return ALWAYS_WHOLE.has(code) ? 100 : THREE_DECIMALS.has(code) ? 10 : 1;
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

/** Spaces of every width, and the Swiss apostrophe, between groups of three digits. */
const GROUP_SPACES = /(?<=\d)[\s'’](?=\d{3}(?!\d))/g;
/** `1,299,000`, and `12,99,000` as India writes it. */
const GROUPED = /^\d{1,3}(?:[.,]\d{2,3})*[.,]\d{3}$/;

/**
 * An amount as a person or another shop writes it, in units of `exponent` decimals,
 * by string work: `19.99`, `19,99`, `1,299.00`, `1.299,00`, `1 299,00`, `12,99,000`.
 *
 * **Null when it could mean two amounts**, and for anything negative, not a number,
 * or more precise than the currency. `50.000` is fifty thousand rupiah to the person
 * who typed it and fifty to a computer; `5,125` is five dinars or five thousand.
 * Being wrong there is a price a thousand times out, so nobody guesses.
 */
export function parseAmount(value: string, exponent: number): number | null {
  const s = value.trim().replace(GROUP_SPACES, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;

  const marks = s.replace(/\d/g, "");
  const last = marks.at(-1);
  let whole = s;
  let frac = "";
  if (marks.length > 0) {
    const once = marks.split(last!).length === 2;
    const at = s.lastIndexOf(last!);
    const after = s.length - at - 1;
    /** One mark with three digits after it, which is how thousands are written. `0.500` can only be a decimal. */
    const likeThousands = marks.length === 1 && after === 3 && /^[1-9]\d{0,2}$/.test(s.slice(0, at));
    if (likeThousands && !(last === "." ? exponent >= 3 : exponent < 3)) return null;
    if (once && !(likeThousands && last === ",")) {
      whole = s.slice(0, at);
      frac = s.slice(at + 1);
    }
    const groups = whole.replace(/\d/g, "");
    if (groups.length > 0) {
      if (new Set(groups).size > 1 || !GROUPED.test(whole)) return null;
      whole = whole.replace(/[.,]/g, "");
    }
  }
  if (/[^0]/.test(frac.slice(exponent))) return null;
  const minor = Number(whole) * 10 ** exponent + Number(frac.slice(0, exponent).padEnd(exponent, "0") || "0");
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * The inverse of {@link decimalMinor}: a typed price → integer minor units of
 * `currency` ({@link parseAmount}). Null too for an amount that cannot be charged
 * (`"1500.5"` króna, `"5.125"` dinars): rounding a price is the merchant's call,
 * not a form's.
 */
export function parseDecimalToMinor(value: string, currency: string): number | null {
  const minor = parseAmount(value, currencyExponent(currency));
  return minor !== null && isChargeable(minor, currency) ? minor : null;
}

/**
 * A typed percentage → basis points, keeping up to `decimals` of the percentage:
 * `"8.875"` → 887.5. Null when it has more, so a rate is never quietly rounded.
 */
export function parsePercent(value: string, decimals: number): number | null {
  const m = /^(\d{1,3})(?:[.,](\d*))?$/.exec(value.trim());
  if (!m || /[^0]/.test((m[2] ?? "").slice(decimals))) return null;
  return Number(m[1] + (m[2] ?? "").slice(0, 4).padEnd(4, "0")) / 100;
}

/** Basis points as a percentage, with the two decimals shoppers see and up to four when it has them: `8.75`, `8.875`. */
export function percentText(bps: number): string {
  return (bps / 100).toFixed(4).replace(/0{1,2}$/, "");
}

/**
 * What something cost before its sale, or null when it is not on sale: a regular
 * price at or below the price is not one, and shopping sites refuse it.
 */
export function regularPriceOf(priceMinor: number, compareAtMinor: number | null | undefined): number | null {
  return compareAtMinor != null && compareAtMinor > priceMinor ? compareAtMinor : null;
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
