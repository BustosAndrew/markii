import { NextResponse, type NextRequest } from "next/server";
import { isLanguageCode, splitLanguagePrefix } from "@markii/renderer/languages";
import { routeFor } from "@markii/renderer/sitemap-route";
import { OWN_LANGUAGE } from "./lib/language";

/**
 * Routes every page through `app/[lang]` (`lib/language.ts`). A path that
 * starts with a language code — `/fr/p/shirt` — already names its language
 * and passes through. Any other path is the store's own language and is
 * rewritten, not redirected, to `/_/…`, so the address a shopper sees has no
 * prefix. A path that begins with `/_/` itself becomes `/_/_/…`, which no
 * route answers, so the internal form is never a second address for a page.
 *
 * It also passes the language on `x-store-language` — set here and nowhere
 * else, a client's own copy removed — for the one place that has no route
 * parameter to read: the 404 page (`app/[lang]/not-found.tsx`). Pages read
 * `[lang]`, never this header.
 */

/** The routes whose names contain a dot. Any other dotted path is a file in `public/`, served as it is. */
const DOTTED_ROUTES = new Set(["/llms.txt", "/llms-full.txt", "/agent.md", "/sitemap.xml", "/blog/feed.xml"]);

export const LANGUAGE_HEADER = "x-store-language";

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const headers = new Headers(req.headers);
  headers.delete(LANGUAGE_HEADER);
  const first = pathname.split("/")[1] ?? "";
  if (isLanguageCode(first)) {
    headers.set(LANGUAGE_HEADER, first);
    const { rest } = splitLanguagePrefix(pathname);
    if (routeFor(rest) === rest) return NextResponse.next({ request: { headers } });
    const url = req.nextUrl.clone();
    url.pathname = `/${first}${routeFor(rest)}`;
    return NextResponse.rewrite(url, { request: { headers } });
  }
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (last.includes(".") && !DOTTED_ROUTES.has(pathname)) return NextResponse.next({ request: { headers } });
  headers.set(LANGUAGE_HEADER, OWN_LANGUAGE);
  const url = req.nextUrl.clone();
  url.pathname = `/${OWN_LANGUAGE}${pathname === "/" ? "" : routeFor(pathname)}`;
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  // Next's own assets never need a language.
  matcher: ["/((?!_next/).*)"],
};
