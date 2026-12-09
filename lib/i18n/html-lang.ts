import "server-only";

import { cache } from "react";
import { eq } from "drizzle-orm";
import { db, sites } from "@/lib/db";
import { isLanguageCode } from "@markii/renderer/languages";
import { requestedLanguage } from "./request";

/**
 * A storefront page's `<html lang>` (D55): the path's language when the store
 * offers it, else the store's own; English for a store that does not exist
 * (the page underneath answers 404 for it).
 *
 * A two-column read rather than `loadSite`, which the layout would otherwise
 * run a second time for every page. The same rule as `loadSite`, so the
 * attribute and the content beneath it cannot disagree — a language the store
 * does not offer never reaches here as anything but a 404 page anyway.
 */
export const storefrontHtmlLang = cache(async (slug: string): Promise<string> => {
  let defaultLanguage = "en";
  let languages: string[] = [];
  try {
    const [site] = await db
      .select({ defaultLanguage: sites.defaultLanguage, languages: sites.languages })
      .from(sites)
      .where(eq(sites.slug, slug))
      .limit(1);
    if (site) {
      defaultLanguage = isLanguageCode(site.defaultLanguage) ? site.defaultLanguage : "en";
      languages = site.languages ?? [];
    }
  } catch (err) {
    // An attribute is not worth failing a page over; the page's own read will say what broke.
    console.error("[i18n] could not read a storefront's languages for <html lang>", err);
  }
  const requested = await requestedLanguage();
  return requested && languages.includes(requested) ? requested : defaultLanguage;
});
