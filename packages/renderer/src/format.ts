import { decimalMinor, formatMinor } from "./money";

/**
 * A price for display — the one definition every storefront surface shares
 * (`lib/generators.ts` re-exports it), kept with the drawing code so a page
 * reads the same price wherever it is rendered. `cents` is the currency's own
 * minor unit (D50).
 *
 * **With a `locale`** — every storefront page passes its language's — it is
 * `Intl`'s, exactly as the cart prints it: `$19.99` on an English page,
 * `19,99 €` on `/fr/`, `€19.99` for euros in English. Without one it is the
 * fixed, language-free form (`$19.99`, `19.99 EUR`) that agent documents and
 * an export built before locales keep, so a machine reading `llms.txt` sees one
 * format in every language.
 */
export function formatPrice(cents: number, currency: string, locale?: string): string {
  if (locale) return formatMinor(cents, currency, locale);
  const value = decimalMinor(cents, currency);
  return currency === "USD" || currency === "USDC" ? `$${value}` : `${value} ${currency}`;
}
