/**
 * The request header `proxy.ts` sets to the language a storefront path asked
 * for (`/fr/…` → `fr`), after stripping the prefix. The proxy deletes any copy
 * a client sent before setting its own, so a storefront page can trust it as
 * far as "this is a listed language code" — whether this store offers it is
 * `loadSite`'s check. No imports: it is in the proxy bundle.
 */
export const LANGUAGE_HEADER = "x-markii-lang";

/**
 * The storefront path with the store and language stripped (`/p/shirt`), set
 * by `proxy.ts` on every storefront request — how the language switcher and
 * the `hreflang` links point at *this* page in each language. Server
 * components have no other way to learn the path.
 */
export const PATH_HEADER = "x-markii-path";
