import { decimalMinor } from "@markii/renderer/money";
import type { FeedChannel } from "../db/schema";
import { DESCRIPTION_MAX, readable, skipReason, TITLE_MAX, type OfferProduct } from "../google-merchant/offers";

/**
 * The product files a store can publish for shopping sites to download (D160).
 * Pure, so what each one gets is tested without a store.
 *
 * Read from their own documentation on 2026-12-28:
 * - Microsoft and Meta take Google's RSS 2.0 format. Both write availability with a
 *   space (`in stock`), where Google itself writes `in_stock`.
 * - OpenAI takes one JSON object per line, from stores it has approved, and
 *   refuses a product with no brand.
 */
export const FEEDS: Record<FeedChannel, { file: string; type: string; utm: string }> = {
  microsoft: { file: "microsoft.xml", type: "application/xml; charset=utf-8", utm: "microsoft_shopping" },
  meta: { file: "meta.xml", type: "application/xml; charset=utf-8", utm: "meta" },
  chatgpt: { file: "chatgpt.jsonl", type: "application/jsonl; charset=utf-8", utm: "chatgpt.com" },
};

export const feedByFile = (file: string): FeedChannel | null =>
  (Object.keys(FEEDS) as FeedChannel[]).find((c) => FEEDS[c].file === file) ?? null;

export type FeedStore = { name: string; url: string; country: string };

export const NO_BRAND = "No brand, which ChatGPT requires";

/** Why a product is left out of one channel's file, in words for the merchant. Null when it is in it. */
export function feedSkipReason(channel: FeedChannel, p: OfferProduct): string | null {
  return skipReason(p) ?? (channel === "chatgpt" && !p.brand ? NO_BRAND : null);
}

/** Characters XML has no way to hold are dropped: one would make the whole file unreadable. */
const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

const title = (p: OfferProduct) => p.name.slice(0, TITLE_MAX);
const description = (p: OfferProduct) => readable(p.description).slice(0, DESCRIPTION_MAX) || title(p);
/** The link says which file it came from, which is how the sales it brings are counted (D161). */
const link = (channel: FeedChannel, p: OfferProduct, store: FeedStore) => `${store.url}/p/${p.slug}?utm_source=${FEEDS[channel].utm}`;
/** As the Google sync says it: past zero is "out of stock", since "backorder" needs a date Markii does not have. */
const available = (p: OfferProduct) => !p.trackStock || p.stock > 0;
const price = (p: OfferProduct) => `${decimalMinor(p.priceCents, p.currency)} ${p.currency.toUpperCase()}`;

function xmlItem(channel: FeedChannel, p: OfferProduct, store: FeedStore): string {
  const tag = (name: string, value: string) => `<${name}>${xml(value)}</${name}>`;
  return [
    "<item>",
    tag("g:id", `markii-${p.id}`),
    tag("title", title(p)),
    tag("description", description(p)),
    tag("link", link(channel, p, store)),
    tag("g:image_link", p.images[0]),
    ...p.images.slice(1, 11).filter((i) => /^https?:\/\//.test(i)).map((i) => tag("g:additional_image_link", i)),
    tag("g:availability", available(p) ? "in stock" : "out of stock"),
    tag("g:price", price(p)),
    tag("g:condition", p.condition),
    ...(p.brand ? [tag("g:brand", p.brand)] : []),
    ...(p.gtin ? [tag("g:gtin", p.gtin)] : []),
    // Said outright, or a product that never had a barcode is flagged as one with it missing.
    ...(p.gtin ? [] : [tag("g:identifier_exists", "no")]),
    "</item>",
  ].join("");
}

function jsonItem(channel: FeedChannel, p: OfferProduct, store: FeedStore): string {
  return JSON.stringify({
    item_id: `markii-${p.id}`,
    title: title(p),
    description: description(p),
    url: link(channel, p, store),
    brand: p.brand,
    seller_name: store.name,
    image_url: p.images[0],
    availability: available(p) ? "in_stock" : "out_of_stock",
    price: price(p),
    target_countries: [store.country],
    ...(p.gtin ? { gtin: p.gtin } : {}),
  });
}

/** One product's line, or null when it is left out. */
export function feedItem(channel: FeedChannel, p: OfferProduct, store: FeedStore): string | null {
  if (feedSkipReason(channel, p)) return null;
  return `${channel === "chatgpt" ? jsonItem(channel, p, store) : xmlItem(channel, p, store)}\n`;
}

/** What goes before and after the products. Nothing in a file of JSON lines. */
export function feedFrame(channel: FeedChannel, store: FeedStore): { start: string; end: string } {
  if (channel === "chatgpt") return { start: "", end: "" };
  return {
    start:
      `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n` +
      `<title>${xml(store.name)}</title>\n<link>${xml(store.url)}</link>\n<description>${xml(`Products from ${store.name}`)}</description>\n`,
    end: "</channel>\n</rss>\n",
  };
}
