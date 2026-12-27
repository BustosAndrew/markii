import { beforeEach, describe, expect, it, vi } from "vitest";

/** Copying imported photos (§5). What matters: only real images are stored, and a failure keeps the original link. */

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) => [{ address: host === "inside.test" ? "10.0.0.5" : "93.184.216.34", family: 4 }]),
}));

/** The real one connects for itself (`public-fetch.test.ts`). Here the answers are written by each test. */
vi.mock("@/lib/http/public-fetch", () => ({ publicFetch: (...args: Parameters<typeof fetch>) => fetch(...args) }));

const uploads: { path: string; contentType: string }[] = [];
const BASE = "https://files.test/public-media/";
let configured = true;
vi.mock("@/lib/storage", () => ({
  PUBLIC_BUCKET: "public-media",
  isStorageConfigured: () => configured,
  publicMediaUrl: (path: string) => BASE + path,
  publicMediaPathOf: (url: string) => (url.startsWith(BASE) ? url.slice(BASE.length) : null),
  downloadFile: vi.fn(),
  uploadFile: vi.fn(async (f: { path: string; contentType: string }) => {
    uploads.push(f);
    return { ok: true };
  }),
}));

const { copyPhotos, photoSource } = await import("./import-photos");
const { MAX_PHOTO_BYTES } = await import("./upload-limits");

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const later = () => Date.now() + 60_000;
const fetched: string[] = [];
let answers: Record<string, () => Response>;

beforeEach(() => {
  uploads.length = fetched.length = 0;
  configured = true;
  answers = {};
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    return answers[url]?.() ?? new Response("gone", { status: 404 });
  });
});

const copyOne = async (url: string) => (await copyPhotos([url], { orgId: "org_a", deadline: later() })).get(url);

describe("copyPhotos", () => {
  it("stores a photo under the org and returns its new address", async () => {
    answers["https://old.test/a.png"] = () => new Response(PNG);
    const got = await copyOne("https://old.test/a.png");
    expect(got).toEqual({ ok: true, url: expect.stringMatching(/^https:\/\/files\.test\/public-media\/org_a\/product-photos\/[0-9a-f]{64}\.png$/) });
    expect(uploads).toHaveLength(1);
    expect(uploads[0].contentType).toBe("image/png");
  });

  it("fetches a repeated address once and leaves the org's own images alone", async () => {
    answers["https://old.test/a.png"] = () => new Response(PNG);
    const own = `${BASE}org_a/uploaded.png`;
    const got = await copyPhotos(["https://old.test/a.png", "https://old.test/a.png", own], { orgId: "org_a", deadline: later() });
    expect(fetched).toEqual(["https://old.test/a.png"]);
    expect(got.has(own)).toBe(false);
  });

  /** The label is the other server's claim. An SVG or HTML page in public storage would be a script host. */
  it("judges the type by the bytes, not the label", async () => {
    answers["https://old.test/x.png"] = () => new Response("<svg onload=alert(1)>", { headers: { "content-type": "image/png" } });
    expect(await copyOne("https://old.test/x.png")).toMatchObject({ ok: false, reason: expect.stringMatching(/not a PNG/) });
    expect(uploads).toEqual([]);
  });

  it("stops at 5 MB even when the server gives no length", async () => {
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set(PNG);
    answers["https://old.test/big.png"] = () => new Response(big);
    expect(await copyOne("https://old.test/big.png")).toMatchObject({ ok: false, reason: expect.stringMatching(/larger than 5 MB/) });
    expect(uploads).toEqual([]);
  });

  /** The addresses come from the client, so this is the SSRF gate. */
  it("never requests a private address, directly or by redirect", async () => {
    answers["https://old.test/r.png"] = () => new Response(null, { status: 302, headers: { location: "http://inside.test/secret" } });
    for (const url of ["http://inside.test/a.png", "http://localhost/a.png", "https://old.test/r.png"]) {
      expect(await copyOne(url), url).toMatchObject({ ok: false });
    }
    expect(fetched).toEqual(["https://old.test/r.png"]);
  });

  it("reports rather than starts once time is up or storage is missing", async () => {
    answers["https://old.test/a.png"] = () => new Response(PNG);
    const late = await copyPhotos(["https://old.test/a.png"], { orgId: "org_a", deadline: Date.now() - 1 });
    expect(late.get("https://old.test/a.png")).toMatchObject({ ok: false, reason: expect.stringMatching(/ran out of time/) });
    configured = false;
    expect(await copyOne("https://old.test/a.png")).toMatchObject({ ok: false, reason: expect.stringMatching(/storage/) });
    expect(fetched).toEqual([]);
  });

  it("reports an address that is not a link", async () => {
    for (const url of ["/images/a.png", "data:image/png;base64,AAAA", "https://"]) expect(await copyOne(url), url).toMatchObject({ ok: false });
  });
});

it("asks Shopify for a storefront-sized image and leaves other hosts as they are", () => {
  expect(photoSource("https://cdn.shopify.com/s/files/1/a.jpg?v=12")).toBe("https://cdn.shopify.com/s/files/1/a.jpg?v=12&width=2048");
  expect(photoSource("https://shop.test/cdn/shop/files/a.jpg")).toBe("https://shop.test/cdn/shop/files/a.jpg?width=2048");
  expect(photoSource("https://old.test/a.jpg?s=1")).toBe("https://old.test/a.jpg?s=1");
});
