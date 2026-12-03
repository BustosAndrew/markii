import "server-only";

import { headers } from "next/headers";
import { isLanguageCode } from "@markii/renderer/languages";
import { LANGUAGE_HEADER, PATH_HEADER } from "./header";

/**
 * The language this storefront request's path asked for (`/fr/…`), or null
 * for an unprefixed path — the store's own language. Set only by `proxy.ts`.
 */
export async function requestedLanguage(): Promise<string | null> {
  const value = (await headers()).get(LANGUAGE_HEADER);
  return isLanguageCode(value) ? value : null;
}

/** This storefront page's path without store or language (`/p/shirt`), from `proxy.ts`. `/` when absent. */
export async function requestedPath(): Promise<string> {
  const value = (await headers()).get(PATH_HEADER);
  return value && value.startsWith("/") && value.length <= 2000 ? value : "/";
}
