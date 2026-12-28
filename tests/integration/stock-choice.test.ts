import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { restockRefundLines } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Counting stock, and showing the count, as the merchant's choices (D61).
 *
 * What only a real request can show: that every place a sale passes through —
 * cart, hold, completion, agent checkout, refund — agrees about a product with no
 * count, and that a private count is private on every public surface.
 *
 * Driven by an API token written straight to the database, so it needs no
 * sign-up and spends none of Supabase's hourly allowance.
 */
describe("stock counting is optional", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const token = `mk_live_test${randomUUID()}`;
  const auth = { authorization: `Bearer ${token}` };
  let slug: string;
  let siteId: number;
  let orgId: string;
  let products: any[];
  let tierId: number;

  const act = (id: string, input: unknown) => client.call<any>("POST", `/api/actions/${id}`, input, auth);
  const patch = async (id: number, body: unknown) => {
    const [before] = await sql`select 1 from products where id = ${id}`;
    expect(before).toBeTruthy();
    return act("catalog.updateProduct", { productId: id, ...(body as object) });
  };
  const row = async (id: number) => (await sql`select * from products where id = ${id}`)[0];
  const create = async (name: string, extra: Record<string, unknown> = {}) => {
    const r = await client.call<any>("POST", "/api/products", { siteId, name, priceCents: 900, ...extra }, auth);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json;
  };
  const file = async (label: string) => {
    const [a] = await sql`insert into digital_assets (org_id, site_id, storage_path, file_name, content_type, size_bytes)
      values (${orgId}, ${siteId}, ${`test/${randomUUID()}`}, ${`${label}.zip`}, 'application/zip', 10) returning id`;
    return a.id as number;
  };
  const publicProduct = async (s: string) => (await client.get(`/_sites/${slug}/api/products/${s}`)).json;
  /** The page's own words. Its source also carries every label the cart button might need. */
  const page = async (s: string) => {
    const { text } = await client.getRaw(`/_sites/${slug}/p/${s}`);
    return { jsonLd: text.match(/<script[^>]*ld\+json[^>]*>(.*?)<\/script>/s)?.[1] ?? "", words: text.replace(/<(script|style)\b.*?<\/\1>/gs, " ").replace(/<[^>]+>/g, " ") };
  };

  /** Buys it the way a shopper does, and hands back the order. */
  const buy = async (productId: number, quantity: number, variantId?: number) => {
    const c = await client.post(`/_sites/${slug}/api/cart`, { productId, variantId, quantity });
    expect(c.status, JSON.stringify(c.json)).toBeLessThan(300);
    await trackCart(cleanup, c.json.token);
    expect(c.json.lines[0].issues).toEqual([]);
    const session = await client.post(`/_sites/${slug}/api/checkout/session`, { cartToken: c.json.token, rail: "x402" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);
    const done = await client.post(`/_sites/${slug}/api/checkout/session/${session.json.id}/complete`, {
      paymentReference: `0xtest${randomUUID().replaceAll("-", "")}`,
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    return done.json.orderId as number;
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "stock-choice");
    ({ slug, products, orgId } = store);
    siteId = store.site.id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${randomUUID()}`}, ${orgId}, 'stock test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
    const [tier] = await sql`insert into membership_tiers (site_id, handle, name) values (${siteId}, 'gold', 'Gold') returning id`;
    tierId = tier.id;
  });

  afterAll(async () => {
    await cleanup.run();
  });

  it("sells a product with no count at any quantity, takes nothing out, and puts nothing back", async () => {
    const p = products[0];
    expect((await patch(p.id, { stock: 0 })).status).toBe(200);
    expect((await publicProduct(p.slug)).inStock).toBe(false);

    // A number left over from before is kept, and neither read nor moved.
    const off = await patch(p.id, { trackStock: false, stock: 3 });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(await publicProduct(p.slug)).toMatchObject({ inStock: true, stock: null, trackStock: false });

    const orderId = await buy(p.id, 40);
    expect((await row(p.id)).stock).toBe(3);

    // A refund that restocks has no count to restock.
    const [line] = await sql`select * from order_lines where order_id = ${orderId}`;
    const refunded = await restockRefundLines(
      db,
      "test",
      [{ orderLineId: line.id, quantity: 40, subtotalMinor: 0, discountMinor: 0, taxMinor: 0, restock: true, variantId: null, productId: p.id, locationId: null, stockFrom: null, returnedBefore: 0, addOns: [] }],
      { type: "system", id: "test" },
    );
    expect(refunded).toEqual({ restocked: [], unrestockable: [] });
    expect((await row(p.id)).stock).toBe(3);

    // The agent rail quotes it, too, rather than answering "0 left".
    const agent = await client.post(`/_sites/${slug}/api/checkout`, { productId: p.id, quantity: 5 });
    expect(agent.status, JSON.stringify(agent.json)).toBe(402);

    const { jsonLd, words } = await page(p.slug);
    expect(jsonLd).toContain("https://schema.org/InStock");
    expect(words).toContain("Test Product One");
    expect(words).not.toMatch(/Out of stock|Available to order|in stock/);
  });

  it("holds nothing and needs no stock location for a variant that is not counted", async () => {
    const p = await create("Licence tiers", { trackStock: false });
    const made = await act("catalog.setProductOptions", {
      productId: p.id,
      options: [{ name: "Use", position: 0, values: ["Personal", "Commercial"] }],
    });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    await sql`update variants set requires_shipping = false where product_id = ${p.id}`;
    const vs = await sql`select id from variants where product_id = ${p.id} order by position`;
    for (const v of vs) cleanup.variantIds.push(v.id);

    const shown = await publicProduct(p.slug);
    expect(shown.variants).toEqual([
      expect.objectContaining({ available: null, inStock: true }),
      expect.objectContaining({ available: null, inStock: true }),
    ]);

    await buy(p.id, 3, vs[1].id);
    const [{ n }] = await sql`select count(*)::int as n from inventory_ledger where variant_id = ${vs[1].id}`;
    expect(n).toBe(0);

    // Counted again, the same variant has none left and nowhere to hold it.
    expect((await patch(p.id, { trackStock: true })).status).toBe(200);
    const c = await client.post(`/_sites/${slug}/api/cart`, { productId: p.id, variantId: vs[1].id, quantity: 1 });
    await trackCart(cleanup, c.json.token);
    expect(c.json.lines[0].issues[0].code).toBe("insufficient_stock");
  });

  it("keeps a private count off every public surface, and still says when it is sold out", async () => {
    const p = products[1];
    expect((await patch(p.id, { stock: 47, showStock: false })).status).toBe(200);
    expect(await publicProduct(p.slug)).toMatchObject({ stock: null, inStock: true });
    for (const path of ["", `/p/${p.slug}`, "/llms.txt", "/agent.md", "/search?q=two", "/api/search?q=two"]) {
      const { status, text } = await client.getRaw(`/_sites/${slug}${path}`);
      expect(status, path).toBe(200);
      expect(text, path).toContain("Test Product Two");
      expect(text, path).not.toMatch(/47 in stock|stock 47|"stock":47|available\W+47/);
    }

    // Still counted: more than there is, is refused.
    const c = await client.post(`/_sites/${slug}/api/cart`, { productId: p.id, quantity: 48 });
    await trackCart(cleanup, c.json.token);
    expect(c.json.lines[0].issues[0]).toMatchObject({ code: "insufficient_stock", available: 47 });

    expect((await patch(p.id, { stock: 0 })).status).toBe(200);
    expect((await page(p.slug)).words).toContain("Out of stock");
    expect(await publicProduct(p.slug)).toMatchObject({ stock: 0, inStock: false });
  });

  it("stops counting a download nobody gave a number, and undoing that is safe", async () => {
    const p = await create("Pattern");
    expect(p).toMatchObject({ stock: 0, trackStock: true, showStock: true });
    const attached = await act("delivery.attachAsset", { productId: p.id, assetId: await file("pattern") });
    expect(attached.status, JSON.stringify(attached.json)).toBe(200);
    expect((await row(p.id)).track_stock).toBe(false);

    // No file, no membership, no number: back to sold out, or it would sell nothing at all.
    const gone = await act("delivery.detachAsset", { attachmentId: attached.json.result.id });
    expect(gone.status, JSON.stringify(gone.json)).toBe(200);
    expect((await row(p.id)).track_stock).toBe(true);
  });

  it("keeps the count of a product that had one, or that hands out licence keys", async () => {
    const limited = await create("Limited print", { stock: 100 });
    await act("delivery.attachAsset", { productId: limited.id, assetId: await file("print") });
    expect(await row(limited.id)).toMatchObject({ track_stock: true, stock: 100 });

    // Sold out by selling, not by never being set.
    const soldOut = await create("Vinyl with download", { stock: 1 });
    await buy(soldOut.id, 1);
    await act("delivery.attachAsset", { productId: soldOut.id, assetId: await file("vinyl") });
    expect(await row(soldOut.id)).toMatchObject({ track_stock: true, stock: 0 });

    const keyed = await create("Plugin");
    expect((await act("delivery.addLicenceKeys", { productId: keyed.id, keys: [`K-${randomUUID()}`] })).status).toBe(200);
    await act("delivery.attachAsset", { productId: keyed.id, assetId: await file("plugin") });
    expect((await row(keyed.id)).track_stock).toBe(true);
  });

  it("starts a membership without a count, unless it is given one", async () => {
    expect(await create("Gold", { grantsTierId: tierId })).toMatchObject({ trackStock: false });
    expect(await create("Gold, 20 places", { grantsTierId: tierId, stock: 20 })).toMatchObject({ trackStock: true });

    const later = await create("Club");
    const became = await patch(later.id, { grantsTierId: tierId });
    expect(became.status, JSON.stringify(became.json)).toBe(200);
    expect(await row(later.id)).toMatchObject({ track_stock: false, grants_tier_id: tierId });
    // It is in the record, which is what an undo replays.
    expect(JSON.stringify(became.json)).toContain("trackStock");
  });

  it("offers an add-on with no count, and never calls one short", async () => {
    const extra = await create("Care guide", { trackStock: false });
    expect((await patch(products[2].id, { addOns: [{ productId: extra.id, mandatory: true }] })).status).toBe(200);
    const orderId = await buy(products[2].id, 2);
    const [line] = await sql`select add_ons from order_lines where order_id = ${orderId}`;
    expect(line.add_ons).toHaveLength(1);
    expect((await row(extra.id)).stock).toBe(0);
  });

  it("treats no count as plenty in a filter and in a collection's stock rule", async () => {
    const p = await create("Endless", { trackStock: false });
    const list = await fetchJson(`/api/products?siteId=${siteId}&inStock=true&limit=100`);
    expect(list.items.map((x: { id: number }) => x.id)).toContain(p.id);

    const members = async (op: string, value: string) => {
      const made = await act("catalog.createCollection", {
        siteId, title: `Stock ${op}`, handle: `stock-${op}`, type: "automated", rules: [{ field: "stock", op, value }], published: true,
      });
      expect(made.status, JSON.stringify(made.json)).toBe(200);
      const got = await client.get(`/_sites/${slug}/api/collections/stock-${op}?limit=50`);
      return got.json.products.map((x: { id: number }) => x.id);
    };
    expect(await members("gt", "0")).toContain(p.id);
    expect(await members("lt", "5")).not.toContain(p.id);
  });

  async function fetchJson(path: string) {
    const { BASE_URL } = await import("./setup");
    const res = await fetch(`${BASE_URL}${path}`, { headers: auth });
    expect(res.status).toBe(200);
    return res.json();
  }

  it("does not put a sold unit back when the product is edited meanwhile (D157)", async () => {
    const p = await create(`Edited ${randomUUID().slice(0, 6)}`, { stock: 10, requiresShipping: false });
    await buy(p.id, 2);
    expect((await row(p.id)).stock).toBe(8);
    const edit = (body: unknown) => client.call<any>("PATCH", `/api/products/${p.slug}?siteId=${siteId}`, body, auth);

    // The page was opened at 10. A new count typed against that is refused, and so is the rest of the save.
    const refused = await edit({ description: "New", stock: 12, stockWas: 10 });
    expect(refused.status).toBe(409);
    expect(refused.json.error.details).toEqual({ reason: "stock_changed", stock: 8 });
    expect(await row(p.id)).toMatchObject({ stock: 8, description: null });

    // An edit that leaves stock out changes nothing about it, and a count typed against today's is saved.
    expect((await edit({ description: "New" })).status).toBe(200);
    expect(await row(p.id)).toMatchObject({ stock: 8, description: "New" });
    const saved = await edit({ stock: 12, stockWas: 8 });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect((await row(p.id)).stock).toBe(12);
    // Callers that never heard of `stockWas` still work.
    expect((await edit({ stock: 5 })).status).toBe(200);
    expect((await row(p.id)).stock).toBe(5);
  });
});
