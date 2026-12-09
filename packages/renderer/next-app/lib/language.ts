import { labelsFor, type StoreLabels } from "@markii/renderer/i18n";
import type { LanguageLink } from "@markii/renderer/language-switcher";
import { isLanguageCode, languageInfo, languagePath } from "@markii/renderer/languages";

/**
 * Languages, as your store on Markii has them (Markii's `docs/API.md` §30).
 *
 * The store's own language is served at `/`, every other language it offers
 * under `/{code}/` — `/fr/p/shirt` — exactly as on Markii. `proxy.ts` sends
 * an unprefixed path to `app/[lang]` with `lang` set to {@link OWN_LANGUAGE},
 * so every page receives the language as a route parameter. Pages render per
 * request; what they read from Markii is cached for a minute (`lib/markii.ts`).
 *
 * Which languages exist, and what is translated, is the merchant's, set in the
 * Markii dashboard: this app reads each language from the store's API under
 * the same prefix (`/fr/api/products`), and a language the store does not
 * offer is a 404 there and here.
 */

/** The `[lang]` value for the store's own language — never a language code, so it cannot collide with one. */
export const OWN_LANGUAGE = "_";

/** Whether a `[lang]` value can be a page at all: the store's own language, or a language code. */
export function isLanguageParam(lang: string): boolean {
  return lang === OWN_LANGUAGE || isLanguageCode(lang);
}

/** The path prefix for `lang`: nothing for the store's own language, `/fr` for French. */
export function languagePrefix(lang: string): string {
  return lang === OWN_LANGUAGE ? "" : `/${lang}`;
}

/** What `GET /api/store` says about languages — absent from a Markii that predates them, which meant one language. */
export type StoreLanguages = {
  language?: string;
  defaultLanguage?: string;
  languages?: { code: string; nativeName: string; url: string }[];
};

/** The language a store answer is in. */
export function answerLanguage(store: StoreLanguages): string {
  return store.language ?? store.defaultLanguage ?? "en";
}

/** The storefront's fixed text — Add to cart, Search, the blog's pager — in the answer's language. */
export function labelsOf(store: StoreLanguages): StoreLabels {
  return labelsFor(answerLanguage(store));
}

/** The `Intl` locale prices and dates are formatted in. */
export function localeOf(store: StoreLanguages): string {
  return languageInfo(answerLanguage(store)).locale;
}

/**
 * This page in each language the store offers, for the header's switcher and
 * the `hreflang` alternates. `path` is the page's path without any language
 * prefix (`/p/shirt`). Empty for a one-language store.
 */
export function languageLinks(store: StoreLanguages, path: string, siteUrl: string): LanguageLink[] {
  const languages = store.languages ?? [];
  if (languages.length < 2) return [];
  const own = store.defaultLanguage ?? languages[0].code;
  const current = answerLanguage(store);
  return languages.map((l) => ({
    code: l.code,
    nativeName: l.nativeName,
    href: `${siteUrl}${languagePath(path, l.code, own)}`.replace(/(.)\/$/, "$1") || "/",
    current: l.code === current,
  }));
}
