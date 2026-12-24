/**
 * The two file stores and what may go in each (§18.8, D62).
 *
 * **The split is the security boundary, not tidiness.** A Vercel Blob store is
 * public or private for its whole life, so there are two of them:
 *
 * - `public` — product photos and theme images. World-readable on purpose:
 *   storefront HTML and JSON-LD link to them directly, and a link that expired
 *   out of a cached page would break agent legibility.
 * - `private` — the files merchants sell, and exports. Reachable only through a
 *   short-lived signed link. Putting these in the public store would make every
 *   download limit decoration, since anyone who ever saw a link would keep it.
 *
 * The value doubles as the store's Vercel Blob `access`.
 */
export const PUBLIC_BUCKET = "public";
export const PRIVATE_BUCKET = "private";
export type Bucket = typeof PUBLIC_BUCKET | typeof PRIVATE_BUCKET;

/**
 * The prefix each store's variables carry. Vercel names them when a store is
 * connected to the project with a custom prefix: `{prefix}_READ_WRITE_TOKEN`
 * and `{prefix}_STORE_ID`. The unprefixed `BLOB_*` names are never read — with
 * two stores, one of them would silently be the wrong one.
 */
export const ENV_PREFIX: Record<Bucket, string> = {
  [PUBLIC_BUCKET]: "PUBLIC_BLOB",
  [PRIVATE_BUCKET]: "PRIVATE_BLOB",
};
