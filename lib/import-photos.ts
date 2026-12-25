import "server-only";

import { createHash } from "node:crypto";
import { ASSET_TYPES } from "@markii/renderer/theme-package";
import { ownImagePath, sniffType } from "./builder/theme-assets";
import { mapLimit, safeFetch } from "./importer";
import { MAX_PHOTO_BYTES, limitLabel } from "./upload-limits";
import { isStorageConfigured, PUBLIC_BUCKET, publicMediaUrl, uploadFile } from "./storage";

/**
 * Copies imported products' photos into the org's own storage (§5), so a
 * merchant can close the store they came from.
 *
 * **Never fails an import.** A photo that cannot be copied keeps its original
 * address and is reported with the reason; the product exists either way.
 *
 * The addresses arrive from the client, so each is fetched through the
 * importer's `safeFetch` — private address space refused on every redirect hop —
 * and what comes back is stored only if its **bytes** are a PNG, JPEG or WebP.
 * Limits match `POST /api/uploads`. Like every public image, these do not count
 * against the storage allowance (G5, `lib/commerce/media-usage.ts`).
 */

const CONCURRENCY = 8;

/** Only what storage takes, so an image server that negotiates (Shopify's does) never answers AVIF. */
const ACCEPT = "image/webp,image/png,image/jpeg";

export type PhotoCopy = { ok: true; url: string } | { ok: false; reason: string };

/**
 * Shopify serves any width on request and never enlarges, so a 20 MB original
 * arrives at a size a storefront can use instead of being refused.
 */
export function photoSource(url: string): string {
  const u = new URL(url);
  if (u.hostname === "cdn.shopify.com" || u.pathname.startsWith("/cdn/shop/")) u.searchParams.set("width", "2048");
  return u.href;
}

/** The body, or null once it passes the limit: a `content-length` can be absent or untrue. */
async function readUpTo(res: Response, limit: number): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

async function copyPhoto(url: string, orgId: string): Promise<PhotoCopy> {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return { ok: false, reason: "its address is not a web link" };
  try {
    const res = await safeFetch(photoSource(url), { accept: ACCEPT });
    if (!res) return { ok: false, reason: "the original store did not return it" };
    const bytes = await readUpTo(res, MAX_PHOTO_BYTES);
    if (!bytes) return { ok: false, reason: `it is larger than ${limitLabel(MAX_PHOTO_BYTES)}` };
    const type = sniffType(bytes);
    if (!type) return { ok: false, reason: "it is not a PNG, JPG or WebP image" };

    /** The path is the content, so the same photo on two products is stored once. Written again rather than skipped: that dates it today, so the nightly cleanup leaves it alone. */
    const hash = createHash("sha256").update(bytes).digest("hex");
    const path = `${orgId}/product-photos/${hash}.${ASSET_TYPES[type]}`;
    const put = await uploadFile({ bucket: PUBLIC_BUCKET, path, body: Buffer.from(bytes), contentType: type, upsert: true });
    const stored = put.ok ? publicMediaUrl(path) : null;
    return stored ? { ok: true, url: stored } : { ok: false, reason: "it could not be stored" };
  } catch {
    // The download stalled or broke off part-way.
    return { ok: false, reason: "the original store did not return it" };
  }
}

/**
 * Copies every address not already in the org's own storage. The result has an
 * entry for each one tried; an address missing from it was the org's own.
 *
 * Nothing new starts after `deadline`: the request has to answer, and a photo
 * left as a link and reported is better than an import that times out.
 */
export async function copyPhotos(
  urls: string[],
  opts: { orgId: string; deadline: number },
): Promise<Map<string, PhotoCopy>> {
  const wanted = [...new Set(urls)].filter((url) => !ownImagePath(url, opts.orgId));
  const configured = isStorageConfigured(PUBLIC_BUCKET);
  const results = await mapLimit(wanted, CONCURRENCY, async (url): Promise<PhotoCopy> => {
    if (!configured) return { ok: false, reason: "file storage is not set up on this deployment" };
    if (Date.now() >= opts.deadline) return { ok: false, reason: "the import ran out of time" };
    return copyPhoto(url, opts.orgId);
  });
  return new Map(wanted.map((url, i) => [url, results[i]]));
}
