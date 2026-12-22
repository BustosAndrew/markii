/**
 * The two commit warnings a large import has to add up (§5). The dashboard
 * sends a big import in batches and shows one result, so the sentence is built
 * from its facts here, by the route and by the client that merges batches.
 *
 * Pure and client-safe: no imports.
 */

/** A photo that still loads from the store it came from. */
export type PhotoNotCopied = {
  tempId: string;
  productId: number;
  productName: string;
  url: string;
  /** Merchant-facing, e.g. "it is larger than 5 MB". */
  reason: string;
};

/** Names every product: this is the merchant's only list of what still depends on the old store. */
export function photosNotCopiedWarning(notCopied: PhotoNotCopied[]) {
  if (notCopied.length === 0) return null;
  const names = [...new Map(notCopied.map((p) => [p.productId, p.productName])).values()];
  const reasons = [...new Set(notCopied.map((p) => p.reason))];
  const one = notCopied.length === 1;
  return {
    code: "PHOTOS_NOT_COPIED" as const,
    message:
      `${notCopied.length} photo${one ? "" : "s"} could not be copied to Markii (${reasons.slice(0, 3).join("; ")}). ` +
      `${one ? "It still loads" : "They still load"} from the original address, so upload ` +
      `${one ? "it" : "them"} here before you close your old store: ${names.join(", ")}.`,
    tempIds: [...new Set(notCopied.map((p) => p.tempId))],
  };
}

export function extraVariantsWarning(extra: { tempId: string; count: number }[]) {
  if (extra.length === 0) return null;
  const count = extra.reduce((n, e) => n + e.count, 0);
  return {
    code: "EXTRA_VARIANTS" as const,
    message:
      `${count} option combination(s) did not exist in the source store. They were created with no ` +
      "stock, so they show as sold out — delete them or set stock.",
    tempIds: extra.map((e) => e.tempId),
  };
}
