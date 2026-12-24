import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadProductImage } from "./api/uploads";
import { helpTopics } from "./ops-agents/assistant/help";
import {
  MAX_CSV_BYTES, MAX_FILE_BYTES, MAX_PHOTO_BYTES, MAX_THEME_FILE_BYTES, MAX_THROUGH_ROUTE_BYTES, PHOTO_LIMIT_TEXT, limitLabel,
} from "./upload-limits";

const MB = 1024 ** 2;

describe("the limits stated to merchants", () => {
  it("reads as the number it is", () => {
    expect([MAX_FILE_BYTES, MAX_PHOTO_BYTES, MAX_THEME_FILE_BYTES, MAX_CSV_BYTES].map(limitLabel)).toEqual(["5 GB", "5 MB", "40 MB", "4 MB"]);
    expect(PHOTO_LIMIT_TEXT).toBe("PNG, JPG or WebP, up to 5 MB each.");
  });

  it("keeps anything sent through a route under what Vercel accepts", () => {
    // 4.5 MB is refused at Vercel's edge, before our own message could be shown. The rest is room for the form around the file.
    expect(MAX_THROUGH_ROUTE_BYTES).toBeLessThan(4.4 * MB);
    expect(MAX_CSV_BYTES).toBeLessThanOrEqual(MAX_THROUGH_ROUTE_BYTES);
  });

  it("are what the assistant tells merchants", () => {
    const help = JSON.stringify(helpTopics({ rootDomain: "markii.shop" }));
    for (const bytes of [MAX_FILE_BYTES, MAX_PHOTO_BYTES, MAX_THEME_FILE_BYTES, MAX_CSV_BYTES]) expect(help).toContain(limitLabel(bytes));
  });
});

describe("uploading a photo", () => {
  afterEach(() => vi.unstubAllGlobals());
  const photo = (bytes: number, type = "image/png") => new File([new Uint8Array(bytes)], "a.png", { type });
  const reply = (body: unknown, ok = true) => new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { "content-type": "application/json" } });

  it("goes through Markii when it is small", async () => {
    const fetch = vi.fn<(...args: unknown[]) => Promise<Response>>(async () => reply({ url: "https://files.test/a.png" }));
    vi.stubGlobal("fetch", fetch);
    expect(await uploadProductImage(photo(10))).toEqual({ url: "https://files.test/a.png" });
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/api/uploads"]);
  });

  it("goes straight to storage when a route could not take it", async () => {
    const slot = { uploadUrl: "https://store.test/put", method: "PUT", headers: { "x-type": "image/png" }, url: "https://files.test/b.png" };
    const fetch = vi.fn<(...args: unknown[]) => Promise<Response>>(async () => reply(slot));
    vi.stubGlobal("fetch", fetch);
    const file = photo(MAX_THROUGH_ROUTE_BYTES + 1);
    expect(await uploadProductImage(file)).toEqual({ url: slot.url });
    expect(String(fetch.mock.calls[0][0])).toContain("/api/uploads/direct");
    expect(fetch.mock.calls[1]).toEqual([slot.uploadUrl, expect.objectContaining({ method: "PUT", headers: slot.headers, body: file })]);
  });

  it("never reports an address for a photo that did not arrive", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => (String(url).startsWith("https://store.test") ? reply({}, false) : reply({ uploadUrl: "https://store.test/put", method: "PUT", headers: {}, url: "x" }))));
    await expect(uploadProductImage(photo(MAX_THROUGH_ROUTE_BYTES + 1))).rejects.toThrow("interrupted");
  });

  it("refuses the wrong kind or size without sending anything", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(uploadProductImage(photo(MAX_PHOTO_BYTES + 1))).rejects.toThrow("5 MB or smaller");
    await expect(uploadProductImage(photo(10, "image/svg+xml"))).rejects.toThrow("PNG, JPG, or WebP");
    expect(fetch).not.toHaveBeenCalled();
  });
});
