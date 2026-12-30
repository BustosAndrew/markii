import "server-only";

import { existsSync } from "node:fs";
import type { Browser, BrowserContext, Page, Route } from "playwright-core";
import sharp from "sharp";
import { publicFetch } from "@/lib/http/public-fetch";
import { publicMediaPathOf } from "@/lib/storage";
import { isSensitiveStorefrontPath } from "@/lib/storefront/csp";
import { COLUMN_GAP, DEVICES, pageInPreview, planBlock, planPage, type Clip, type Device } from "./screenshot-plan";

/**
 * Photographs a store's draft, so the brand agent can see what it made (D170).
 *
 * **The browser never touches the network.** A draft can name any address — the
 * merchant's custom CSS, an imported photo — and this browser runs inside
 * Markii's own servers, where some addresses answer that must not. So every
 * request is stopped and fetched here instead: the preview's own origin and
 * Markii's file storage directly, anything else through `publicFetch`, which
 * refuses private addresses as it connects (D127). Whatever got past that would
 * meet a proxy that does not exist.
 *
 * **Nothing on the page runs either.** The storefront is complete without
 * scripts.
 */

const PAGE_TIMEOUT_MS = 30_000;
const ASSET_TIMEOUT_MS = 10_000;
const MAX_ASSET_BYTES = 15 * 1024 * 1024;
const MAX_PAGE_BYTES = 80 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const LOADED = new Set(["document", "stylesheet", "image", "font"]);

export type Shot =
  | {
      ok: true;
      jpeg: Buffer;
      width: number;
      height: number;
      /** Which stretch of a tall page this is, in page pixels. Null for one block. */
      page: { part: number; parts: number; from: number; to: number; height: number; columns: number } | null;
      /** Photos and stylesheets the page asked for and did not get. */
      missing: string[];
    }
  | { ok: false; reason: "no_browser" | "not_shown" | "no_such_block" | "failed"; message: string };

const refuse = (reason: Exclude<Shot, { ok: true }>["reason"], message: string): Shot => ({ ok: false, reason, message });

class NoBrowserError extends Error {}

/**
 * On Vercel, the Chromium that `@sparticuz/chromium` carries. Anywhere else, one
 * already installed: `BROWSER_PATH`, or Chrome, or Edge.
 */
async function launch(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  // Port 9 is "discard": nothing listens there. `<-loopback>` stops the usual exception for this machine.
  const common = {
    proxy: { server: "http://127.0.0.1:9", bypass: "<-loopback>" },
    timeout: 20_000,
  };
  if (process.env.VERCEL) {
    const { default: packed } = await import("@sparticuz/chromium");
    packed.setGraphicsMode = false;
    // Its defaults also turn off the browser's same-origin rules, which nothing here needs.
    const args = packed.args.filter((a) => a !== "--disable-web-security" && a !== "--allow-running-insecure-content");
    return chromium.launch({ ...common, args, executablePath: await packed.executablePath() });
  }
  const own = process.env.BROWSER_PATH?.trim();
  if (own) {
    if (!existsSync(own)) throw new NoBrowserError(`BROWSER_PATH names no file: ${own}`);
    return chromium.launch({ ...common, executablePath: own });
  }
  let last: unknown;
  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ ...common, channel });
    } catch (e) {
      last = e;
    }
  }
  throw new NoBrowserError("No browser is installed.", { cause: last });
}

type Loaded = { status: number; headers: Record<string, string>; body: Buffer };

/** What is passed on to the page. Length and encoding are left out: the body has been unpacked. */
const KEPT_HEADERS = ["content-type", "content-security-policy", "access-control-allow-origin", "cache-control"];

async function readBody(res: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > MAX_ASSET_BYTES) {
      await reader.cancel();
      throw new Error("too large");
    }
    chunks.push(value);
  }
}

/**
 * The page with every photo asked for at once. The browser leaves the ones
 * further down until somebody scrolls, and the agent would be shown gaps that
 * no shopper sees. Text on the page cannot match: its quotes are escaped.
 */
export function withoutLazyPhotos(html: string): string {
  return html.replace(/ (?:loading="lazy"|decoding="async")/gi, "");
}

/** One request of the page's, made from here. Throws when it may not be made. */
export async function loadForPage(raw: string, previewOrigin: string, timeoutMs: number): Promise<Loaded> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("not a web address");
    const ours = parsed.origin === previewOrigin || publicMediaPathOf(url) !== null;
    const headers = { accept: "*/*" };
    const res = ours
      ? await fetch(url, { headers, redirect: "manual", signal })
      : await publicFetch(url, { headers, redirect: "manual", signal });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    // The page itself is shown or not: following it could end on another store's page.
    if (!to || parsed.origin === previewOrigin) {
      const kept = KEPT_HEADERS.flatMap((name) => {
        const value = res.headers.get(name);
        return value ? [[name, value]] : [];
      });
      return { status: res.status, headers: Object.fromEntries(kept), body: await readBody(res) };
    }
    await res.body?.cancel();
    url = new URL(to, url).href;
  }
  throw new Error("too many redirects");
}

/**
 * One browser for one turn. It starts at the first picture and **must be
 * closed**: `close` also stops a picture being taken.
 */
export class DraftCamera {
  private browser: Promise<Browser> | null = null;
  private closed = false;

  /** `base` is asked for at the first picture, because it holds a key to the draft. */
  constructor(private readonly base: () => Promise<string>) {}

  async close(): Promise<void> {
    this.closed = true;
    await this.browser?.then((b) => b.close()).catch(() => {});
  }

  async shoot(input: { path: string; device: Device; part?: number; nodeId?: string }): Promise<Shot> {
    if (isSensitiveStorefrontPath(input.path)) {
      return refuse("not_shown", "The cart and account pages have no preview. Their layout is Markii's and takes the theme's colours and fonts.");
    }
    let context: BrowserContext | null = null;
    try {
      const base = await this.base();
      const url = pageInPreview(base, input.path);
      if (!url) return refuse("not_shown", 'Give a page\'s path in this store, such as "/" or "/pages/about".');
      if (this.closed) return refuse("failed", "This turn has ended.");
      const browser = await (this.browser ??= launch());
      const { width, height } = DEVICES[input.device];
      context = await browser.newContext({
        viewport: { width, height },
        isMobile: input.device === "phone",
        hasTouch: input.device === "phone",
        javaScriptEnabled: false,
        reducedMotion: "reduce",
        colorScheme: "light",
        serviceWorkers: "block",
        acceptDownloads: false,
      });
      const page = await context.newPage();
      const asked = await this.serve(page, url);
      const res = await page.goto(url, { waitUntil: "load", timeout: PAGE_TIMEOUT_MS }).catch((e: Error) => {
        // Slow photos are not a reason to show nothing: what has arrived is drawn.
        if (e.name === "TimeoutError" && asked.status === 200) return null;
        throw e;
      });
      const status = res?.status() ?? asked.status;
      if (status !== 200) {
        return refuse("not_shown", `The draft has no page at ${input.path} (it answered ${status}). Paths are in get_design.`);
      }
      return await (input.nodeId ? this.block(page, input.nodeId, asked) : this.part(page, input.device, input.part ?? 1, asked));
    } catch (e) {
      if (e instanceof NoBrowserError) {
        console.error("[screenshot] no browser on this deployment", e.message);
        return refuse("no_browser", "This deployment cannot take pictures of pages.");
      }
      // The browser's own message quotes the address it was opening, which holds the key to the draft.
      if (!this.closed) console.error("[screenshot] failed", { device: input.device, error: String(e).replace(/\/t\/[^/\s]+/g, "/t/…") });
      return refuse("failed", "The picture could not be taken.");
    } finally {
      await context?.close().catch(() => {});
    }
  }

  /** Answers every request the page makes. See the note at the top of this file. */
  private async serve(page: Page, pageUrl: string) {
    const origin = new URL(pageUrl).origin;
    const asked = { status: 0, missing: [] as string[] };
    let bytes = 0;
    await page.route("**/*", async (route: Route) => {
      const request = route.request();
      const url = request.url();
      const type = request.resourceType();
      const isPage = type === "document" && request.frame() === page.mainFrame();
      if (request.method() !== "GET" || !LOADED.has(type) || (type === "document" && (!isPage || url !== pageUrl))) {
        return route.abort().catch(() => {});
      }
      try {
        if (bytes > MAX_PAGE_BYTES) throw new Error("the page is too heavy");
        const got = await loadForPage(url, origin, isPage ? PAGE_TIMEOUT_MS : ASSET_TIMEOUT_MS);
        bytes += got.body.byteLength;
        if (isPage) {
          asked.status = got.status;
          got.body = Buffer.from(withoutLazyPhotos(got.body.toString("utf8")));
        } else if (got.status !== 200) asked.missing.push(url);
        await route.fulfill(got);
      } catch {
        if (!isPage) asked.missing.push(url);
        await route.abort().catch(() => {});
      }
    });
    return asked;
  }

  private async part(page: Page, device: Device, wanted: number, asked: { missing: string[] }): Promise<Shot> {
    const pageHeight = await page.locator("html").evaluate((el) => Math.max(el.scrollHeight, el.getBoundingClientRect().height));
    const plan = planPage(device, pageHeight, wanted);
    const width = Math.round(DEVICES[device].width * DEVICES[device].scale);
    const columns = [];
    for (const [i, clip] of plan.clips.entries()) {
      const input = await sharp(await capture(page, clip)).resize({ width }).toBuffer();
      columns.push({ input, left: i * (width + COLUMN_GAP), top: 0 });
    }
    // Rounding can leave a column a pixel taller than planned, which sharp refuses to place.
    const heights = await Promise.all(columns.map((c) => sharp(c.input).metadata().then((m) => m.height)));
    const height = Math.max(plan.height, ...heights);
    const jpeg = await sharp({ create: { width: plan.width, height, channels: 3, background: "#808080" } })
      .composite(columns)
      .jpeg({ quality: 82 })
      .toBuffer();
    const { part, parts, from, to } = plan;
    return {
      ok: true,
      jpeg,
      width: plan.width,
      height,
      page: { part, parts, from, to, height: pageHeight, columns: plan.clips.length },
      missing: asked.missing,
    };
  }

  private async block(page: Page, nodeId: string, asked: { missing: string[] }): Promise<Shot> {
    const el = page.locator(`[data-mk-node="${nodeId.replace(/[^a-z0-9_]/g, "")}"]`).first();
    const box = (await el.count()) ? await el.evaluate((node) => {
      const r = node.getBoundingClientRect();
      return { x: Math.max(0, r.x + window.scrollX), y: Math.max(0, r.y + window.scrollY), width: r.width, height: r.height };
    }) : null;
    if (!box || box.width < 1 || box.height < 1) {
      return refuse("no_such_block", "That block is not on this page, or nothing of it shows at this size.");
    }
    const { width, height } = planBlock(box);
    const jpeg = await sharp(await capture(page, box)).resize({ width, height, fit: "fill" }).jpeg({ quality: 85 }).toBuffer();
    return { ok: true, jpeg, width, height, page: null, missing: asked.missing };
  }
}

const capture = (page: Page, clip: Clip) => page.screenshot({ fullPage: true, clip, animations: "disabled", type: "png", timeout: 20_000 });
