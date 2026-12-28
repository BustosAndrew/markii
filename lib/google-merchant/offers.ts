import { currencyExponent } from "@markii/renderer/money";
import { plainText } from "@markii/renderer/views";
import { load } from "cheerio";

/**
 * A Markii product as Google Merchant Center's Merchant API wants it (§8).
 * Pure, so the shape is tested without Google.
 */

/**
 * The same label on every offer, whatever country is targeted. A label is part
 * of an offer's identity at Google and has **no effect on where it shows** (the
 * data source's `countries` does), so one that followed the country would leave
 * a second copy of the catalogue behind each time a merchant changed it.
 */
export const FEED_LABEL = "MARKII";

/** Text as a reader sees it: no tags, and `&amp;` written as `&`. */
export function readable(html: string | null): string {
  return load(plainText(html), null, false).root().text().replace(/\s+/g, " ").trim();
}

/** Google's own limits; longer text is refused. */
export const TITLE_MAX = 150;
export const DESCRIPTION_MAX = 5000;

export type OfferProduct = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  priceCents: number;
  currency: string;
  images: string[];
  stock: number;
  trackStock: boolean;
  requiresTierId: number | null;
  grantsRenewalInterval: string;
  brand: string | null;
  gtin: string | null;
  condition: "new" | "refurbished" | "used";
};

/** Why a product is left out, in words for the merchant. Null when it can be listed. */
export function skipReason(p: Pick<OfferProduct, "images" | "requiresTierId" | "grantsRenewalInterval" | "priceCents">): string | null {
  if (p.requiresTierId != null) return "Members-only products";
  if (p.grantsRenewalInterval !== "none") return "Renewing memberships";
  if (!/^https?:\/\//.test(p.images[0] ?? "")) return "No photo, which Google requires";
  if (p.priceCents <= 0) return "No price";
  return null;
}

/** Google's millionths of a currency unit, from the currency's own minor unit. A string: it is an int64. */
export function amountMicros(amountMinor: number, currency: string): string {
  return (BigInt(amountMinor) * BigInt(10) ** BigInt(6 - currencyExponent(currency))).toString();
}

/**
 * How long a listing outlives the last time it was sent. The daily sync renews
 * it, so a product that was deleted or switched off leaves Google by itself,
 * and two weeks of failed syncs do not empty a merchant's listings.
 */
export const LISTED_FOR_DAYS = 14;

export function productOffer(p: OfferProduct, store: { url: string; language: string }, now: Date = new Date()) {
  const title = p.name.slice(0, TITLE_MAX);
  return {
    offerId: `markii-${p.id}`,
    contentLanguage: store.language,
    feedLabel: FEED_LABEL,
    productAttributes: {
      title,
      description: readable(p.description).slice(0, DESCRIPTION_MAX) || title,
      link: `${store.url}/p/${p.slug}`,
      imageLink: p.images[0],
      /**
       * A product sold past zero still says "out of stock" at zero: Google's
       * backorder needs an availability date, which Markii does not have.
       */
      availability: !p.trackStock || p.stock > 0 ? "IN_STOCK" : "OUT_OF_STOCK",
      condition: p.condition.toUpperCase(),
      ...(p.brand ? { brand: p.brand } : {}),
      ...(p.gtin ? { gtins: [p.gtin] } : {}),
      expirationDate: new Date(now.getTime() + LISTED_FOR_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      price: { amountMicros: amountMicros(p.priceCents, p.currency), currencyCode: p.currency.toUpperCase() },
    },
  };
}
