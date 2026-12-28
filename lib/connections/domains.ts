import "server-only";

import { STORE_CHECK_HEADER, STORE_CHECK_PATH } from "../domains/store-check";
import { pointsHere } from "../domains/records";
import { observeDns } from "../domains/verification";
import { publicFetch } from "../http/public-fetch";

/** Whether a store's own domain still opens it (D158), and if not, who can fix that. */
export type DomainCheck =
  | { state: "works" }
  /** Could not tell. Never counted either way. */
  | { state: "unknown" }
  /** The merchant's DNS, or their domain, no longer leads here. */
  | { state: "elsewhere" }
  /** It leads here and the store still did not answer: Markii's to fix. */
  | { state: "ours"; why: string };

const TIMEOUT_MS = 10_000;
const MAX_HOPS = 3;
/**
 * A service in front of the domain (Cloudflare and the like) turning away a visitor
 * that is not a browser. Shoppers may be getting in, so this is no proof.
 */
const TURNED_AWAY = new Set([401, 403, 429, 503]);

export type Get = (url: string) => Promise<Response>;
const get: Get = (url) =>
  publicFetch(url, { headers: { "user-agent": "Markii connection check" }, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });

/** Null when the store answered there; otherwise what happened, and whether it proves anything. */
async function ask(domain: string, slug: string, fetchIt: Get): Promise<null | { why: string; proof: boolean }> {
  let url = `https://${domain}${STORE_CHECK_PATH}`;
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const res = await fetchIt(url);
      await res.body?.cancel();
      if (res.headers.get(STORE_CHECK_HEADER) === slug) return null;
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!next) return { why: `it answered ${res.status}, without the store`, proof: !TURNED_AWAY.has(res.status) };
      url = new URL(next, url).toString();
      if (!/^https?:/.test(url)) break;
    }
    return { why: "it redirects somewhere else", proof: true };
  } catch (e) {
    const cause = e instanceof Error ? (e.cause instanceof Error ? e.cause : e) : null;
    return { why: cause?.message || "it did not answer", proof: true };
  }
}

export async function checkStoreDomain(
  domain: string,
  slug: string,
  deps: { get?: Get; observe?: typeof observeDns } = {},
): Promise<DomainCheck> {
  const failed = await ask(domain, slug, deps.get ?? get);
  if (!failed) return { state: "works" };
  if (!failed.proof) return { state: "unknown" };
  const dns = await (deps.observe ?? observeDns)(domain);
  if (dns.problem) return { state: "unknown" };
  return pointsHere({ cname: dns.cname, a: dns.a }, dns.targetIps) ? { state: "ours", why: failed.why } : { state: "elsewhere" };
}
