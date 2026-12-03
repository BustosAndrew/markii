/**
 * The languages a storefront may offer (multi-language content). Plain data,
 * no React — `proxy.ts` reads it to recognise a `/{code}/` path prefix, and
 * the labels for each live in `./i18n`. A store may offer only languages in
 * this list, because a language with no labels would put English buttons on
 * a French page.
 */

export type StoreLanguage = {
  /** The path prefix and the `hreflang` / `lang` value. */
  code: string;
  /** In English, for the dashboard. */
  name: string;
  /** In the language itself, for the shopper-facing switcher. */
  nativeName: string;
  /** What `Intl` formats prices and lists with. */
  locale: string;
};

export const STORE_LANGUAGES: readonly StoreLanguage[] = [
  { code: "en", name: "English", nativeName: "English", locale: "en-US" },
  { code: "es", name: "Spanish", nativeName: "Español", locale: "es" },
  { code: "fr", name: "French", nativeName: "Français", locale: "fr" },
  { code: "de", name: "German", nativeName: "Deutsch", locale: "de" },
  { code: "it", name: "Italian", nativeName: "Italiano", locale: "it" },
  { code: "pt", name: "Portuguese", nativeName: "Português", locale: "pt-BR" },
  { code: "ja", name: "Japanese", nativeName: "日本語", locale: "ja" },
];

export const LANGUAGE_CODES: readonly string[] = STORE_LANGUAGES.map((l) => l.code);

export function isLanguageCode(value: unknown): value is string {
  return typeof value === "string" && LANGUAGE_CODES.includes(value);
}

export function languageInfo(code: string): StoreLanguage {
  return STORE_LANGUAGES.find((l) => l.code === code) ?? STORE_LANGUAGES[0];
}

/**
 * A storefront path's language prefix: `/fr/p/shirt` → `{ lang: "fr", rest:
 * "/p/shirt" }`. Only a listed code counts, so `/frames` is a path, not French.
 * Whether *this* store offers the language is the storefront's question —
 * the proxy has no database.
 */
export function splitLanguagePrefix(path: string): { lang: string | null; rest: string } {
  const m = /^\/([a-z]{2})(\/.*)?$/.exec(path);
  if (!m || !isLanguageCode(m[1])) return { lang: null, rest: path };
  return { lang: m[1], rest: m[2] ?? "/" };
}

/** The path for a language: unprefixed in the store's own language. */
export function languagePath(path: string, lang: string, defaultLanguage: string): string {
  if (lang === defaultLanguage) return path;
  return path === "/" ? `/${lang}` : `/${lang}${path}`;
}
