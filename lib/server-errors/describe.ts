import { createHash } from "node:crypto";
import { splitLanguagePrefix } from "@markii/renderer/languages";

/** What an unexpected error is stored and emailed as (D151). No database here. */

/** Where an error happened. `path` is an address, or a route with its `[ids]` already in brackets. */
export type ErrorPlace = {
  method: string;
  path: string;
  /** The route's own params. Each value in `path` is replaced by its name. */
  params?: Record<string, string | string[] | undefined>;
};

export type DescribedError = { fingerprint: string; place: string; message: string; stopsSales: boolean; store: string | null };

const STOREFRONT = /^\/(?:_|%5F)sites\/([^/]+)/i;
/** The storefront paths a shopper pays through. */
const PAYING = /^\/(cart|api\/cart|api\/checkout)(\/|$)/;
const MAX_MESSAGE = 300;

/** The route rather than the address: a cart's or a download's address is what opens it. */
function routeOf({ path, params = {} }: ErrorPlace): { route: string; store: string | null } {
  let route = path.split("?")[0].replace(/\/(page|route)$/, "").replace(/\/\([^/]+\)/g, "");
  const inPath = STOREFRONT.exec(route)?.[1];
  const named = typeof params.site === "string" ? params.site : inPath;
  const storefront = named !== undefined;
  // First, and never by value: a store may be called "cart".
  if (inPath !== undefined) route = route.replace(STOREFRONT, "");
  if (storefront) route = splitLanguagePrefix(route || "/").rest;

  const names = new Map<string, string>();
  for (const [name, value] of Object.entries(params)) {
    if (name === "site") continue;
    for (const v of [value ?? []].flat()) names.set(v, name);
  }
  route = route
    .split("/")
    .map((part) => {
      let plain = part;
      try {
        plain = decodeURIComponent(part);
      } catch {}
      const name = names.get(plain) ?? names.get(part);
      return name ? `[${name}]` : part;
    })
    .join("/");
  return { route: route || "/", store: storefront && named && !named.startsWith("[") ? named : null };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/**
 * The error in one line, with anything that could be a person's taken out: the
 * same text is stored and emailed, and erasing a shopper never looks there.
 *
 * **A database error is described by its cause.** The one the query library
 * throws carries every value in the query, emails and addresses included.
 */
export function safeMessage(e: unknown): string {
  const wrapped = e instanceof Error && e.message.startsWith("Failed query");
  if (wrapped && !(e.cause instanceof Error)) return "A database query failed.";
  const error = wrapped ? e.cause : e;
  if (!(error instanceof Error)) return "Something that is not an error was thrown.";

  let text = error.message.split("\n")[0];
  const code = isRecord(error) && typeof error.code === "string" ? error.code : null;
  // Both quote what somebody sent: a value of the wrong type, or a body that is not JSON.
  if (code?.startsWith("22") || error instanceof SyntaxError) text = text.replace(/"[^"]*"?/g, "[value]");
  text = text
    .replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "[email]")
    .replace(/(https?:\/\/[^\s/?#"']+)[^\s"']*/g, "$1")
    // Quoted names of columns and properties are the useful part; quoted sentences are somebody's.
    .replace(/"([^"]*)"/g, (whole, inside: string) => (/^[\w$.]+$/.test(inside) ? whole : "[value]"))
    .replace(/\b(?=[\w-]*\d)[\w-]{16,}\b/g, "[id]")
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "[address]")
    .replace(/\d{4,}/g, "#")
    .trim();
  // A build shortens class names to a letter or two, and to others the next time: the code says more, and stays the same.
  const kind = code ? `${code}: ` : error.name.length > 2 && error.name !== "Error" ? `${error.name}: ` : "";
  return `${kind}${text || "no message"}`.slice(0, MAX_MESSAGE);
}

export function describeError(e: unknown, at: ErrorPlace): DescribedError {
  const { route, store } = routeOf(at);
  const storefront = store !== null || STOREFRONT.test(at.path) || at.params?.site !== undefined;
  const place = `${storefront ? "Storefront" : "Markii"} ${at.method.toUpperCase()} ${route}`;
  const message = safeMessage(e);
  return {
    place,
    message,
    store,
    stopsSales: storefront && PAYING.test(route),
    fingerprint: createHash("sha256").update(`${place}\n${message}`).digest("hex").slice(0, 32),
  };
}

/** Next signalling to itself, or somebody closing the page before it arrived. Nothing went wrong. */
export function isNotAnError(e: unknown): boolean {
  if (!isRecord(e)) return false;
  const digest = typeof e.digest === "string" ? e.digest : "";
  if (digest === "DYNAMIC_SERVER_USAGE" || digest.startsWith("NEXT_")) return true;
  return e.name === "AbortError" || e.name === "ResponseAborted" || (e.code === "ECONNRESET" && e.message === "aborted");
}

/** The daily report's lines: what stops sales first, then the most frequent. */
export function errorLines(rows: { place: string; message: string; stopsSales: boolean; times: number }[]): string[] {
  return [...rows]
    .sort((a, b) => Number(b.stopsSales) - Number(a.stopsSales) || b.times - a.times)
    .map((r) => `${r.place}: ${r.message}${r.times > 1 ? ` (${r.times} times)` : ""}`);
}
