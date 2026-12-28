import { currencyExponent } from "@markii/renderer/money";
import { plainText } from "@markii/renderer/views";
import { load } from "cheerio";
import { groupId, TITLE_MAX, traitsOf, type ListedItem, type ListedProduct } from "../channels/listing";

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

/** Google's own limit; longer text is refused. */
export const DESCRIPTION_MAX = 5000;

/** Why a product is left out, in words for the merchant. Null when it can be listed. */
export function skipReason(p: Pick<ListedProduct, "images" | "requiresTierId" | "grantsRenewalInterval" | "items">): string | null {
  if (p.requiresTierId != null) return "Members-only products";
  if (p.grantsRenewalInterval !== "none") return "Renewing memberships";
  if (!/^https?:\/\//.test(p.images[0] ?? "")) return "No photo, which Google requires";
  if (listable(p).length === 0) return "No price";
  return null;
}

/** The items of a product that can be listed: nothing with no price can. */
export const listable = (p: Pick<ListedProduct, "items">): ListedItem[] => p.items.filter((i) => i.priceMinor > 0);

/** The page a shopper lands on, with the listed option already chosen. */
export const itemUrl = (storeUrl: string, p: Pick<ListedProduct, "slug">, item: Pick<ListedItem, "variantId">): string =>
  `${storeUrl}/p/${p.slug}${item.variantId === null ? "" : `?variant=${item.variantId}`}`;

/** Google's millionths of a currency unit, from the currency's own minor unit. A string: it is an int64. */
export function amountMicros(amountMinor: number, currency: string): string {
  return (BigInt(amountMinor) * BigInt(10) ** BigInt(6 - currencyExponent(currency))).toString();
}

/**
 * How long a listing outlives the last time it was sent. The daily sync renews
 * it, so a product that was deleted or switched off, or a size no longer sold, leaves Google by itself,
 * and two weeks of failed syncs do not empty a merchant's listings.
 */
export const LISTED_FOR_DAYS = 14;

export function productOffer(p: ListedProduct, item: ListedItem, store: { url: string; language: string }, now: Date = new Date()) {
  const group = groupId(p);
  const money = (minor: number) => ({ amountMicros: amountMicros(minor, p.currency), currencyCode: p.currency.toUpperCase() });
  return {
    offerId: item.id,
    contentLanguage: store.language,
    feedLabel: FEED_LABEL,
    productAttributes: {
      title: item.title,
      description: readable(p.description).slice(0, DESCRIPTION_MAX) || item.title,
      link: itemUrl(store.url, p, item),
      imageLink: p.images[0],
      availability: item.inStock ? "IN_STOCK" : "OUT_OF_STOCK",
      condition: p.condition.toUpperCase(),
      ...(p.brand ? { brand: p.brand } : {}),
      ...(item.gtin ? { gtins: [item.gtin] } : {}),
      ...(group ? { itemGroupId: group, itemGroupTitle: p.name.slice(0, TITLE_MAX), variantOptions: item.options, ...traitsOf(item.options).known } : {}),
      expirationDate: new Date(now.getTime() + LISTED_FOR_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      price: money(item.regularMinor ?? item.priceMinor),
      ...(item.regularMinor === null ? {} : { salePrice: money(item.priceMinor) }),
    },
  };
}
