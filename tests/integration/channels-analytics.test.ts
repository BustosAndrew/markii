import { createHash, randomBytes } from "node:crypto";
import { get } from "node:http";
import { load } from "cheerio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Channels and sales analytics on real requests (D159 to D161): a shopper arrives,
 * searches, fills a cart and orders; a shopping site downloads the product file.
 * The rules behind each are unit-tested; this is whether they are wired in.
 */
describe("channels and sales analytics", () => {
  const cleanup = new Cleanup();
  const shopper = new Client();
  let orgId: string;
  let siteId: number;
  let slug: string;
  let products: any[];
  const tokens: Record<string, string> = {};
  const stamp = Date.now();
  const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

  const api = async (path: string, opts: { as?: string; body?: unknown } = {}) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: opts.body ? "POST" : "GET",
      headers: { authorization: `Bearer ${tokens[opts.as ?? "administrator"]}`, "content-type": "application/json" },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, text, json: text.startsWith("{") ? JSON.parse(text) : null };
  };
  const ok = async (path: string, body?: unknown) => {
    const r = await api(path, { body });
    expect(r.status, r.text.slice(0, 500)).toBe(200);
    return r.json;
  };
  const store = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${BASE_URL}/_sites/${slug}${path}`, { headers: { "user-agent": BROWSER, "x-forwarded-for": "203.0.113.61", ...headers } });
  const channel = async (id: string) => (await ok("/api/channels")).items.find((c: any) => c.id === id);
  const setFeed = (name: string, enabled: boolean) => ok("/api/actions/channels.setFeed", { siteId, channel: name, enabled });

  beforeAll(async () => {
    const made = await createTestStore(cleanup, "channels");
    ({ slug, orgId, products } = made);
    siteId = made.site.id;
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: false })}, new_order_emails = false where id = ${siteId}`;
    await sql`update products set images = ${sql.json(["https://files.example/a.jpg"])} where site_id = ${siteId}`;
    await sql`update products set brand = 'Leaf & Co', gtin = '4006381333931' where id = ${products[0].id}`;
    await sql`update products set images = '[]' where id = ${products[2].id}`;
    for (const role of ["administrator", "viewer"]) {
      const plain = `mk_live_${randomBytes(24).toString("base64url")}`;
      tokens[role] = plain;
      await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
        values (${`tok_ch_${role}_${stamp}`}, ${orgId}, ${role}, ${role}, ${createHash("sha256").update(plain).digest("hex")}, ${plain.slice(0, 12)})`;
    }
    // Counting starts with the first cart on the platform, so there has to be one before the views below.
    const elsewhere = await createTestStore(cleanup, "channels-first");
    const first = await shopper.post(`/_sites/${elsewhere.slug}/api/cart`, { productId: elsewhere.products[0].id, quantity: 1 });
    await trackCart(cleanup, first.json.token);
  }, 60_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await sql`delete from api_tokens where org_id = ${orgId}`;
    await cleanup.run();
  });

  describe("a product file", () => {
    it("does not exist until the merchant turns it on, and a viewer cannot", async () => {
      expect((await store("/feeds/meta.xml")).status).toBe(404);
      expect((await store("/feeds/other.xml")).status).toBe(404);
      const refused = await api("/api/actions/channels.setFeed", { as: "viewer", body: { siteId, channel: "meta", enabled: true } });
      expect(refused.status).toBe(403);
      expect((await store("/feeds/meta.xml")).status).toBe(404);
    });

    it("lists what can be listed at what a shopper is charged, a required add-on included", async () => {
      await sql`update products set add_ons = ${sql.json([{ productId: products[1].id, mandatory: true }])} where id = ${products[0].id}`;
      const on = await setFeed("meta", true);
      expect(on.result.url).toMatch(/\/feeds\/meta\.xml$/);
      expect((await channel("meta")).stores[0]).toMatchObject({ status: "waiting", lastReadAt: null });

      const res = await store("/feeds/meta.xml", { "user-agent": "facebookexternalhit/1.1" });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/xml");
      const $ = load(await res.text(), { xml: true });
      expect($("item").length).toBe(2);
      const first = $("item").first();
      expect(first.find("g\\:price").text()).toBe("33.00 USD");
      expect(first.find("g\\:gtin").text()).toBe("4006381333931");
      expect($("item").last().find("g\\:identifier_exists").text()).toBe("no");

      const row = (await channel("meta")).stores[0];
      expect(row).toMatchObject({ status: "connected", lastReadBy: "facebookexternalhit/1.1" });
      expect(row.products).toEqual({ listed: 2, leftOut: [{ reason: "No photo, which these sites require", count: 1 }] });
      await sql`update products set add_ons = '[]' where id = ${products[0].id}`;
    });

    it("does not count the merchant looking at it in a browser as the other site downloading it", async () => {
      await setFeed("chatgpt", true);
      // Not `fetch`: it replaces this header with its own.
      const text = await new Promise<string>((done, fail) =>
        get(`${BASE_URL}/_sites/${slug}/feeds/chatgpt.jsonl`, { headers: { "user-agent": BROWSER, "sec-fetch-mode": "navigate" } }, (res) => {
          let body = "";
          res.on("data", (d) => (body += d));
          res.on("end", () => done(body));
        }).on("error", fail),
      );
      const lines = text.trim().split("\n").map((l) => JSON.parse(l));
      expect(lines.map((l) => l.brand)).toEqual(["Leaf & Co"]);
      const row = (await channel("chatgpt")).stores[0];
      expect(row).toMatchObject({ status: "waiting", lastReadAt: null });
      expect(row.products).toMatchObject({ listed: 1 });
    });

    it("stops when it is turned off or the store is paused, and an undo turns it back on", async () => {
      await sql`update sites set status = 'paused' where id = ${siteId}`;
      expect((await store("/feeds/meta.xml")).status).toBe(404);
      expect((await channel("meta")).stores[0]).toMatchObject({ status: "action_required", message: "This store is paused." });
      await sql`update sites set status = 'live' where id = ${siteId}`;

      const off = await setFeed("meta", false);
      expect((await store("/feeds/meta.xml")).status).toBe(404);
      const undone = await api("/api/actions/channels.setFeed/undo", { body: { invocationId: off.invocationId } });
      expect(undone.status, undone.text).toBe(200);
      expect((await store("/feeds/meta.xml")).status).toBe(200);
    });

    it("never offers x402, and says once that checkout inside an assistant is not available", async () => {
      const { items } = await ok("/api/channels");
      expect(JSON.stringify(items).toLowerCase()).not.toContain("x402");
      expect(items.filter((c: any) => c.status === "not_available").map((c: any) => c.id)).toEqual(["assistant_checkout"]);
      expect(items.find((c: any) => c.id === "card").stores[0].status).toBe("not_connected");
    });
  });

  describe("sales analytics", () => {
    it("follows a shopper from ChatGPT to an order, and keeps one with no known source apart", async () => {
      await sql`update products set price_cents = 0 where id = ${products[1].id}`;
      expect((await store(`/p/${products[1].slug}?utm_source=chatgpt.com`)).status).toBe(200);
      expect((await store(`/p/${products[1].slug}`)).status).toBe(200);
      // A crawler reading the same page is not a shopper looking at it.
      expect((await store(`/p/${products[1].slug}`, { "user-agent": "GPTBot/1.1" })).status).toBe(200);

      const cart = async (headers: Record<string, string>) => {
        const res = await fetch(`${BASE_URL}/_sites/${slug}/api/cart`, {
          method: "POST",
          headers: { "content-type": "application/json", "user-agent": BROWSER, "x-forwarded-for": "203.0.113.62", ...headers },
          body: JSON.stringify({ productId: products[1].id, quantity: 2 }),
        });
        const body = await res.json();
        expect(res.status, JSON.stringify(body)).toBe(201);
        await trackCart(cleanup, body.token);
        return body.token as string;
      };
      const token = await cart({ "x-markii-referrer": "chatgpt.com" });
      await cart({});
      // The proxy's own header cannot be sent in by a client.
      await cart({ "x-markii-source": "google" });
      const placed = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: token, email: `ch-${stamp}@example.com` });
      expect(placed.status, JSON.stringify(placed.json)).toBe(201);
      await trackOrderCascade(cleanup, placed.json.orderId);

      const f = await ok(`/api/analytics/funnel?siteId=${siteId}`);
      expect(f.stages).toEqual({ views: 2, carts: 3, checkouts: 1, orders: 1 });
      expect(f.sources).toEqual([
        { source: "chatgpt", name: "ChatGPT", kind: "assistant", visits: 1, carts: 1, checkouts: 1, orders: 1, sales: [expect.objectContaining({ currency: "USD", netMinor: 0 })] },
        { source: null, name: "Not known", kind: null, visits: null, carts: 2, checkouts: 0, orders: 0, sales: [] },
      ]);
      expect(f.products[0]).toMatchObject({ productId: products[1].id, views: 2, sold: 2 });
    });

    it("counts a search once, keeps what found nothing, and keeps no email address", async () => {
      await store("/api/search?q=Product");
      await store("/api/search?q=product&offset=2");
      await store("/search?q=PRODUCT%20");
      await store("/api/search?q=teapot");
      await store(`/api/search?q=${encodeURIComponent("jo@example.com")}`);
      const s = await ok(`/api/analytics/searches?siteId=${siteId}`);
      expect(s.total).toBe(3);
      expect(s.top.map((r: any) => [r.term, r.searches, r.found])).toEqual([["product", 2, 3], ["teapot", 1, 0]]);
      expect(s.nothing.map((r: any) => r.term)).toEqual(["teapot"]);
      const csv = await api(`/api/analytics/export?what=searches&siteId=${siteId}`);
      expect(csv.text).toContain("teapot,1,0,");
      const sources = await api(`/api/analytics/export?what=sources&siteId=${siteId}`);
      expect(sources.text).toContain("ChatGPT,1,1,1,1,USD,0.00");
    });

    it("is another organization's to see only about its own stores", async () => {
      const other = await createTestStore(cleanup, "channels-other");
      const f = await ok(`/api/analytics/funnel?siteId=${other.site.id}`);
      expect(f.stages).toEqual({ views: 0, carts: 0, checkouts: 0, orders: 0 });
      const refused = await api("/api/actions/channels.setFeed", { body: { siteId: other.site.id, channel: "meta", enabled: true } });
      expect(refused.status).toBe(404);
    });
  });

  describe("saved Test Lab questions", () => {
    it("are kept, listed and brought back by an undo, one name to a store", async () => {
      const input = { siteId, name: "Gift", query: "a present for a tea lover", shopper: "gift" };
      const saved = await ok("/api/actions/testLab.saveScenario", input);
      expect((await api("/api/actions/testLab.saveScenario", { body: input })).status).toBe(409);
      const gone = await ok("/api/actions/testLab.deleteScenario", { scenarioId: saved.result.id });
      expect((await ok(`/api/test-lab/scenarios?siteId=${siteId}`)).items).toEqual([]);
      expect((await api("/api/actions/testLab.deleteScenario/undo", { body: { invocationId: gone.invocationId } })).status).toBe(200);
      expect((await ok(`/api/test-lab/scenarios?siteId=${siteId}`)).items).toEqual([expect.objectContaining({ name: "Gift", shopper: "gift", lastRun: null })]);
    });

    it("cannot be run with an API token", async () => {
      const res = await api("/api/test-lab/run", { body: { siteId, query: "tea", shopper: "gift" } });
      expect(res.status).toBe(401);
    });
  });
});
