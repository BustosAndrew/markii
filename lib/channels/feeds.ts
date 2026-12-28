import { decimalMinor } from "@markii/renderer/money";
import type { FeedChannel } from "../db/schema";
import { DESCRIPTION_MAX, itemUrl, listable, readable, skipReason } from "../google-merchant/offers";
import { groupId, traitsOf, type ListedItem, type ListedProduct } from "./listing";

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
export function feedSkipReason(channel: FeedChannel, p: ListedProduct): string | null {
  return skipReason(p) ?? (channel === "chatgpt" && !p.brand ? NO_BRAND : null);
}

/** Characters XML has no way to hold are dropped: one would make the whole file unreadable. */
const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

const description = (p: ListedProduct, item: ListedItem) => readable(p.description).slice(0, DESCRIPTION_MAX) || item.title;
/** The link says which file it came from, which is how the sales it brings are counted (D161). */
const link = (channel: FeedChannel, p: ListedProduct, item: ListedItem, store: FeedStore) =>
  `${itemUrl(store.url, p, item)}${item.variantId === null ? "?" : "&"}utm_source=${FEEDS[channel].utm}`;
const price = (p: ListedProduct, minor: number) => `${decimalMinor(minor, p.currency)} ${p.currency.toUpperCase()}`;
/** Meta's own field for any other option: up to three, as "Scent:Fruity,Flavor:Strawberry". */
const otherOptions = (options: ListedItem["options"]) =>
  options.slice(0, 3).map((o) => [o.name, o.value].map((s) => s.replace(/[:,]/g, " ").trim()).join(":")).join(",");

function xmlItem(channel: FeedChannel, p: ListedProduct, item: ListedItem, store: FeedStore): string {
  const tag = (name: string, value: string) => `<${name}>${xml(value)}</${name}>`;
  const group = groupId(p);
  const { known, others } = traitsOf(item.options);
  return [
    "<item>",
    tag("g:id", item.id),
    ...(group
      ? [
          tag("g:item_group_id", group),
          ...Object.entries(known).map(([trait, value]) => tag(`g:${trait}`, value)),
          ...(channel === "meta" && others.length ? [tag("g:additional_variant_attribute", otherOptions(others))] : []),
        ]
      : []),
    tag("title", item.title),
    tag("description", description(p, item)),
    tag("link", link(channel, p, item, store)),
    tag("g:image_link", p.images[0]),
    ...p.images.slice(1, 11).filter((i) => /^https?:\/\//.test(i)).map((i) => tag("g:additional_image_link", i)),
    tag("g:availability", item.inStock ? "in stock" : "out of stock"),
    tag("g:price", price(p, item.regularMinor ?? item.priceMinor)),
    ...(item.regularMinor === null ? [] : [tag("g:sale_price", price(p, item.priceMinor))]),
    tag("g:condition", p.condition),
    ...(p.brand ? [tag("g:brand", p.brand)] : []),
    // Said outright, or a product that never had a barcode is flagged as one with it missing.
    item.gtin ? tag("g:gtin", item.gtin) : tag("g:identifier_exists", "no"),
    "</item>",
  ].join("");
}

function jsonItem(channel: FeedChannel, p: ListedProduct, item: ListedItem, store: FeedStore): string {
  const group = groupId(p);
  const { color, size } = traitsOf(item.options).known;
  return JSON.stringify({
    item_id: item.id,
    title: item.title,
    description: description(p, item),
    url: link(channel, p, item, store),
    brand: p.brand,
    seller_name: store.name,
    image_url: p.images[0],
    availability: item.inStock ? "in_stock" : "out_of_stock",
    price: price(p, item.regularMinor ?? item.priceMinor),
    ...(item.regularMinor === null ? {} : { sale_price: price(p, item.priceMinor) }),
    target_countries: [store.country],
    ...(item.gtin ? { gtin: item.gtin } : {}),
    ...(group
      ? {
          group_id: group,
          listing_has_variations: true,
          variant_dict: Object.fromEntries(item.options.map((o) => [o.name, o.value])),
          ...(color ? { color } : {}),
          ...(size ? { size } : {}),
        }
      : {}),
  });
}

/** A product's lines, one per item it is sold as, or null when it is left out. */
export function feedItem(channel: FeedChannel, p: ListedProduct, store: FeedStore): string | null {
  if (feedSkipReason(channel, p)) return null;
  const line = channel === "chatgpt" ? jsonItem : xmlItem;
  return listable(p).map((item) => `${line(channel, p, item, store)}\n`).join("");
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
