import { isLanguageParam, languagePrefix } from "./language";
import { siteUrl, storeUrl } from "./markii";

/**
 * The store's agent documents — `llms.txt`, `llms-full.txt`, `agent.md`,
 * `sitemap.xml`, and the blog's `feed.xml` — served from this site, as Markii writes them, with the
 * store's pages pointed here. **Its APIs stay pointed at Markii**: search,
 * cart and the x402 checkout an agent reads about in `agent.md` are served by
 * the store on Markii, not by this app, so rewriting them would send agents
 * to routes that do not exist here.
 *
 * **Per language**, as on Markii: `/fr/llms.txt` is the store's French one,
 * whose links stay in French. A store API inside one — `/fr/api/search` —
 * is left pointed at Markii like any other.
 *
 * Markii answers 404 when the merchant has agent discovery off, or does not
 * offer the language, and so does this.
 */
export async function agentDocument(lang: string, path: string, contentType: string): Promise<Response> {
  if (!isLanguageParam(lang)) return new Response("Not found", { status: 404 });
  const store = storeUrl();
  const res = await fetch(`${store}${languagePrefix(lang)}${path}`, { next: { revalidate: 300 } });
  if (!res.ok) return new Response("Not found", { status: 404 });
  const here = siteUrl();
  const text = await res.text();
  const body = here ? text.replace(new RegExp(`${escape(store)}(?!(?:/[a-z]{2})?/api/)`, "g"), here) : text;
  return new Response(body, { headers: { "content-type": contentType, "cache-control": "public, max-age=300" } });
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
