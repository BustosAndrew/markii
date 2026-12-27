/**
 * The currencies Settings → Account offers (D135): US dollars, and each one the
 * European Central Bank publishes a rate for, so what is sold in it counts toward
 * the yearly threshold (D134).
 *
 * Names are written out because a browser and the server can spell them differently.
 */
export const ACCOUNT_CURRENCIES = [
  { code: "AUD", name: "Australian dollar" },
  { code: "BRL", name: "Brazilian real" },
  { code: "GBP", name: "British pound" },
  { code: "CAD", name: "Canadian dollar" },
  { code: "CNY", name: "Chinese yuan" },
  { code: "CZK", name: "Czech koruna" },
  { code: "DKK", name: "Danish krone" },
  { code: "EUR", name: "Euro" },
  { code: "HKD", name: "Hong Kong dollar" },
  { code: "HUF", name: "Hungarian forint" },
  { code: "ISK", name: "Icelandic króna" },
  { code: "INR", name: "Indian rupee" },
  { code: "IDR", name: "Indonesian rupiah" },
  { code: "ILS", name: "Israeli shekel" },
  { code: "JPY", name: "Japanese yen" },
  { code: "MYR", name: "Malaysian ringgit" },
  { code: "MXN", name: "Mexican peso" },
  { code: "NZD", name: "New Zealand dollar" },
  { code: "NOK", name: "Norwegian krone" },
  { code: "PHP", name: "Philippine peso" },
  { code: "PLN", name: "Polish zloty" },
  { code: "RON", name: "Romanian leu" },
  { code: "SGD", name: "Singapore dollar" },
  { code: "ZAR", name: "South African rand" },
  { code: "KRW", name: "South Korean won" },
  { code: "SEK", name: "Swedish krona" },
  { code: "CHF", name: "Swiss franc" },
  { code: "THB", name: "Thai baht" },
  { code: "TRY", name: "Turkish lira" },
  { code: "USD", name: "US dollar" },
] as const;
