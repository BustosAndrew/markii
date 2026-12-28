import "server-only";

import { eq } from "drizzle-orm";
import type { ApiError } from "@/lib/api";
import { db, sites } from "@/lib/db";
import { isLanguageCode, languageInfo } from "@markii/renderer/languages";
import { shopperDays } from "@/lib/storefront/shopper-dates";
import { shopperErrorText, type ErrorVars, type ShopperErrorId } from "./errors";
import { LANGUAGE_HEADER } from "./header";
import { shopperLanguage } from "./cart";

type StoreLanguages = { defaultLanguage: string; languages: string[] | null };

/**
 * The language a storefront refusal is worded in (D55): the one the request's
 * path asked for (`/fr/api/…`) when the store offers it, else **the store's own
 * language** — so a French store's shoppers read French on the unprefixed path
 * too, which is the path its cart island calls. English for a store that is
 * English, which is every caller's answer before this existed.
 *
 * Null off the storefront (no `site` param — a dashboard route) or for a store
 * that does not exist, which leaves the English message as it was.
 */
export async function storefrontErrorLanguage(
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
): Promise<string | null> {
  const slug = (await ctx.params)?.site;
  if (!slug) return null;

  const [site] = await db
    .select({ defaultLanguage: sites.defaultLanguage, languages: sites.languages })
    .from(sites)
    .where(eq(sites.slug, slug))
    .limit(1);
  if (!site) return null;

  const requested = req.headers.get(LANGUAGE_HEADER);
  return isLanguageCode(requested) && (site.languages ?? []).includes(requested)
    ? requested
    : site.defaultLanguage;
}

/**
 * A shopper refusal's sentence, for a route that builds its own response or
 * redirect rather than throwing — the same rule as `storefrontErrorLanguage`.
 */
export async function shopperWords(site: StoreLanguages, id: ShopperErrorId, vars: ErrorVars = {}): Promise<string> {
  return shopperErrorText(id, vars, (await shopperLanguage(site)) ?? site.defaultLanguage);
}

/** A date for one of those sentences, written as the shopper's own pages write it. */
export async function shopperDate(site: StoreLanguages, date: Date): Promise<string> {
  const lang = (await shopperLanguage(site)) ?? site.defaultLanguage;
  return (await shopperDays(languageInfo(lang).locale))(date);
}

/** A thrown refusal's sentence in the shopper's language, for a form post that redirects with it. */
export async function shopperMessage(site: StoreLanguages, error: ApiError): Promise<string> {
  return error.wording ? shopperWords(site, error.wording.id, error.wording.vars) : error.message;
}
