import { createHash, randomBytes } from "node:crypto";
import { load } from "cheerio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A product from an import to a shopping site and back to its own page (D163, D164):
 * each size is listed by itself, and the page its link opens says the same thing.
 */
describe("a product sold in several sizes", () => {
  const cleanup = new Cleanup();
  const token = `mk_live_${randomBytes(24).toString("base64url")}`;
  let orgId: string;
  let siteId: number;
  let slug: string;
  let mugId: number;
  let variantIds: number[];
  const stamp = Date.now();

  const api = async (path: string, body?: unknown, method = body ? "POST" : "GET") => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const store = (path: string) => fetch(`${BASE_URL}/_sites/${slug}${path}`);
  const page = async (path: string) => {
    const res = await store(path);
    expect(res.status).toBe(200);
    const $ = load(await res.text());
    return { $, ld: JSON.parse($("#product-jsonld").html()!) };
  };
  const listed = async () => {
    const res = await store("/feeds/chatgpt.jsonl");
    expect(res.status).toBe(200);
    return (await res.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  };

  beforeAll(async () => {
    const made = await createTestStore(cleanup, "listings");
    ({ slug, orgId } = made);
    siteId = made.site.id;
    // Only what is imported below is on sale, and none of it by x402.
    await sql`update products set enabled = false where site_id = ${siteId}`;
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: false })} where id = ${siteId}`;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_li_${stamp}`}, ${orgId}, 'listings', 'administrator', ${createHash("sha256").update(token).digest("hex")}, ${token.slice(0, 12)})`;
  }, 60_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await sql`delete from api_tokens where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("is imported with its brand, and each size with its own barcode and sale", async () => {
    const image = "https://files.example.com/a.jpg";
    const res = await api("/api/import/commit", {
      items: [
        {
          tempId: "a", name: "Knit Tee", priceCents: 2000, currency: "USD", brand: "Knit & Co", images: [image],
          options: [{ name: "Size", values: ["S", "M"] }],
          variants: [
            { title: "S", optionValues: { Size: "S" }, priceCents: 2000, compareAtCents: 2500, sku: null, barcode: "4006381333931", stock: 2 },
            { title: "M", optionValues: { Size: "M" }, priceCents: 2200, compareAtCents: null, sku: null, stock: 0 },
          ],
        },
        { tempId: "b", name: "Mug", priceCents: 800, currency: "USD", gtin: "036000291452", condition: "used", compareAtCents: 1000, stock: 4, images: [image] },
      ],
      categories: [],
      allocations: [{ tempId: "a", siteId }, { tempId: "b", siteId }],
    });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.failed).toEqual([]);
    const [tee, mug] = await sql`select * from products where site_id = ${siteId} and enabled order by id`;
    expect(tee).toMatchObject({ brand: "Knit & Co", gtin: null, compare_at_minor: null });
    expect(mug).toMatchObject({ brand: null, gtin: "036000291452", condition: "used", compare_at_minor: 1000 });
    mugId = mug.id;
    const rows = await sql`select id, barcode, compare_at_minor from variants where product_id = ${tee.id} order by position`;
    expect(rows.map((v) => [v.barcode, v.compare_at_minor])).toEqual([["4006381333931", 2500], [null, null]]);
    variantIds = rows.map((v) => v.id);
  });

  it("is asked for a brand on the Health page when it has none", async () => {
    const { json } = await api(`/api/readiness/issues?siteId=${siteId}&limit=100`);
    const brands = json.items.filter((i: any) => i.code === "MISSING_BRAND");
    expect(brands.map((i: any) => i.title)).toEqual(['"Mug" has no brand']);
    const saved = await api(`/api/products/${mugId}?siteId=${siteId}`, { brand: "Clay" }, "PATCH");
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
  });

  it("is listed size by size, and each link opens a page that agrees with it", async () => {
    await api("/api/actions/channels.setFeed", { siteId, channel: "chatgpt", enabled: true });
    const lines = await listed();
    expect(lines.map((l) => [l.title, l.price, l.sale_price, l.availability, l.gtin])).toEqual([
      ["Knit Tee - S", "25.00 USD", "20.00 USD", "in_stock", "4006381333931"],
      ["Knit Tee - M", "22.00 USD", undefined, "out_of_stock", undefined],
      ["Mug", "10.00 USD", "8.00 USD", "in_stock", "036000291452"],
    ]);
    expect(lines[1].url).toMatch(new RegExp(`/p/knit-tee\\?variant=${variantIds[1]}&utm_source=chatgpt.com$`));

    const small = await page(`/p/knit-tee?variant=${variantIds[0]}`);
    expect(small.$("select").first().find("option[selected]").text()).toBe("S");
    expect(small.$(".sf-cart-island s").text()).toBe("$25.00");
    expect(small.ld.offers).toMatchObject({ "@type": "Offer", price: "20.00", gtin: "4006381333931" });
    const medium = await page(`/p/knit-tee?variant=${variantIds[1]}`);
    expect(medium.$("select").first().find("option[selected]").text()).toBe("M");
    expect(medium.$(".sf-cart-island s").length).toBe(0);
    expect(medium.ld.offers).toMatchObject({ price: "22.00", availability: "https://schema.org/OutOfStock" });
    // One page, however it is reached, and a size that is not sold is ignored.
    for (const p of [small, medium]) expect(p.$('link[rel="canonical"]').attr("href")).toMatch(/\/p\/knit-tee$/);
    expect((await page("/p/knit-tee?variant=1")).ld.offers["@type"]).toBe("AggregateOffer");
  });

  it("says the same through the read API an exported store reads", async () => {
    const tee = await (await store("/api/products/knit-tee")).json();
    expect(tee.product ?? tee).toMatchObject({
      compareAtMinor: null,
      variants: [{ compareAtMinor: 2500, gtin: "4006381333931" }, { compareAtMinor: null, gtin: null }],
    });
    const mug = await (await store("/api/products/mug")).json();
    expect(mug.product ?? mug).toMatchObject({ compareAtMinor: 1000 });
  });

  it("comes off sale, undoes, and keeps the sale when it is given sizes and when they are taken away", async () => {
    const off = await api("/api/actions/catalog.updateProduct", { productId: mugId, compareAtMinor: null });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect((await listed()).at(-1)).toMatchObject({ price: "8.00 USD" });
    const undone = await api("/api/actions/catalog.updateProduct/undo", { invocationId: off.json.invocationId });
    expect(undone.status, JSON.stringify(undone.json)).toBe(200);

    const sized = await api("/api/actions/catalog.setProductOptions", { productId: mugId, options: [{ name: "Size", position: 0, values: ["Big"] }] });
    expect(sized.status, JSON.stringify(sized.json)).toBe(200);
    const only = (await listed()).at(-1);
    expect(only).toMatchObject({ title: "Mug", price: "10.00 USD", sale_price: "8.00 USD", gtin: "036000291452" });
    expect(only).not.toHaveProperty("group_id");
    const refused = await api("/api/actions/catalog.updateProduct", { productId: mugId, compareAtMinor: 1200 });
    expect(refused.status).toBe(409);
    expect(refused.json.error.message).toMatch(/regular price/i);

    await sql`update variants set price_minor = 700, compare_at_minor = 900 where product_id = ${mugId}`;
    await api("/api/actions/catalog.setProductOptions", { productId: mugId, options: [] });
    const [mug] = await sql`select price_cents, compare_at_minor from products where id = ${mugId}`;
    expect(mug).toMatchObject({ price_cents: 700, compare_at_minor: 900 });
  });
});
