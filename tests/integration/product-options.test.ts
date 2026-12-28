import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { restockRefundLines } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * A store can stock what it sells from the start (D104), and an option taken away
 * is off sale everywhere while the orders that named it still work (D105).
 *
 * Driven by an API token written straight to the database, so it signs nobody up.
 */
describe("stock locations and removed options", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const token = `mk_live_test${randomUUID()}`;
  const auth = { authorization: `Bearer ${token}` };
  let slug: string;
  let siteId: number;
  let orgId: string;

  const shop = (p: string) => `/_sites/${slug}/api${p}`;
  const act = async (id: string, input: unknown) => {
    const r = await client.call<any>("POST", `/api/actions/${id}`, input, auth);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.result;
  };
  const create = async (extra: Record<string, unknown> = {}) => {
    const r = await client.call<any>("POST", "/api/products", { siteId, name: `Shirt ${randomUUID().slice(0, 8)}`, priceCents: 1000, ...extra }, auth);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as { id: number; slug: string };
  };
  type Start = Record<string, { stock?: number; priceMinor?: number }>;
  const setSizes = (productId: number, sizes: string[], start: Start = {}) =>
    act("catalog.setProductOptions", {
      productId,
      options: sizes.length ? [{ name: "Size", values: sizes }] : [],
      initialValues: Object.entries(start).map(([Size, v]) => ({ optionValues: { Size }, requiresShipping: false, ...v })),
    });
  const matrix = async (p: { slug: string }) =>
    (await client.call<any>("GET", `/api/products/${p.slug}/variants?siteId=${siteId}`, undefined, auth)).json;
  const stockOf = async (p: { slug: string }) =>
    Object.fromEntries((await matrix(p)).variants.map((v: any) => [v.title, v.inventoryLevels.reduce((n: number, l: any) => n + l.available, 0)]));
  const variantId = async (p: { slug: string }, title: string) => (await matrix(p)).variants.find((v: any) => v.title === title).id as number;
  const productRow = async (id: number) => (await sql`select * from products where id = ${id}`)[0];
  const published = async (p: { slug: string }) => (await client.get(shop(`/products/${p.slug}`))).json;

  const add = (productId: number, variantId?: number, quantity = 1) => client.post(shop("/cart"), { productId, variantId, quantity });
  const cartWith = async (productId: number, variantId?: number, quantity = 1) => {
    const c = await add(productId, variantId, quantity);
    expect(c.status, JSON.stringify(c.json)).toBeLessThan(300);
    await trackCart(cleanup, c.json.token);

    return c.json;
  };
  const open = async (cartToken: string) => {
    const s = await client.post(shop("/checkout/session"), { cartToken, rail: "x402" });
    if (s.status === 201) cleanup.checkoutSessionIds.push(s.json.id);
    return s;
  };
  const complete = async (sessionId: string) => {
    const done = await client.post(shop(`/checkout/session/${sessionId}/complete`), {
      paymentReference: `0xtest${randomUUID().replaceAll("-", "")}`,
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    return done.json.orderId as number;
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "options");
    ({ slug, orgId } = store);
    siteId = store.site.id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${randomUUID()}`}, ${orgId}, 'options test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
  });
  afterAll(() => cleanup.run());

  it("opens a store with somewhere to keep stock", async () => {
    const made = await client.call<any>("POST", "/api/sites", { name: `Second ${randomUUID().slice(0, 6)}` }, auth);
    // A plan can allow one store only; then the action is run without its limit.
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    cleanup.siteIds.push(made.json.id);
    expect(await sql`select name, is_default from locations where site_id = ${made.json.id}`).toEqual([{ name: "Main", is_default: true }]);
  });

  it("gives a store with none one when a product gets options, and starts them with the stock given", async () => {
    expect(await sql`select 1 from locations where site_id = ${siteId}`).toHaveLength(0);
    const p = await create();
    await setSizes(p.id, ["S", "M", "L"], { S: { stock: 4 }, M: { stock: 2, priceMinor: 1200 } });
    expect(await sql`select name, is_default from locations where site_id = ${siteId}`).toEqual([{ name: "Main", is_default: true }]);
    expect(await stockOf(p)).toEqual({ S: 4, M: 2, L: 0 });
    // And it sells: this used to be refused for want of a location.
    const session = await open((await cartWith(p.id, await variantId(p, "S"))).token);
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    await complete(session.json.id);
    expect((await stockOf(p)).S).toBe(3);
    // Every later count is where the first one is.
    await setSizes(p.id, ["S", "M", "L", "XL"], { XL: { stock: 7 } });
    expect(await stockOf(p)).toEqual({ S: 3, M: 2, L: 0, XL: 7 });
    expect(await sql`select 1 from locations where site_id = ${siteId}`).toHaveLength(1);
  });

  it("refuses a second default location", async () => {
    await expect(sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Other', true)`).rejects.toThrow(/locations_site_default_uq/);
  });

  it("takes a removed option off sale everywhere, and keeps what was already being bought", async () => {
    const p = await create();
    await setSizes(p.id, ["S", "M"], { S: { stock: 5 }, M: { stock: 5, priceMinor: 700 } });
    const s = await variantId(p, "S");
    const m = await variantId(p, "M");
    const waiting = await cartWith(p.id, m);
    const paying = await open((await cartWith(p.id, m, 2)).token);
    expect(paying.status, JSON.stringify(paying.json)).toBe(201);

    const result = await setSizes(p.id, ["S"]);
    expect(result).toMatchObject({ created: 0, kept: 1, removed: [{ id: m, title: "M" }], restored: [], stockCleared: false });

    expect((await published(p)).variants.map((v: any) => v.id)).toEqual([s]);
    const page = (await client.getRaw(`/_sites/${slug}/p/${p.slug}`)).text;
    // Its price was the lowest, so a listing or JSON-LD still counting it would say 7.00.
    expect(page).toContain("10.00");
    expect(page).not.toContain("7.00");
    const listed = (await client.get(shop(`/products`))).json;
    expect(JSON.stringify(listed.items ?? listed.products ?? listed)).not.toContain('"priceCents":700');
    expect((await add(p.id, m)).status).toBe(404);
    expect((await client.post(shop("/checkout"), { productId: p.id, variantId: m, quantity: 1 })).status).toBe(404);
    const levels = await client.call<any>("GET", `/api/inventory/levels?productId=${p.id}`, undefined, auth);
    expect(levels.json.items.map((i: any) => i.variantId)).toEqual([s]);

    // A cart that had it says so, and cannot be paid for.
    const seen = (await client.get(shop(`/cart/${waiting.token}`))).json;
    expect(seen.lines[0].issues[0]).toMatchObject({ code: "unavailable", cause: "option_gone" });
    expect((await open(waiting.token)).status).toBe(409);

    // One already at the payment step is honoured, and a refund puts it back.
    const orderId = await complete(paying.json.id);
    const [line] = await sql`select * from order_lines where order_id = ${orderId}`;
    expect(line).toMatchObject({ variant_id: m, variant_title: "M", quantity: 2 });
    expect((await matrix(p)).removed).toMatchObject([{ id: m, optionValues: { Size: "M" } }]);
    await restockRefundLines(
      db, "test",
      [{ orderLineId: line.id, quantity: 2, subtotalMinor: 0, discountMinor: 0, taxMinor: 0, restock: true, variantId: m, productId: p.id, locationId: line.location_id, stockFrom: null, returnedBefore: 0, addOns: [] }],
      { type: "system", id: "test" },
    );

    // Put back, it is the one it was: same id, price and stock.
    expect(await setSizes(p.id, ["S", "M"])).toMatchObject({ created: 0, removed: [], restored: [{ id: m }], stockCleared: false });
    const back = (await matrix(p)).variants.find((v: any) => v.id === m);
    expect(back.priceMinor).toBe(700);
    expect(await stockOf(p)).toEqual({ S: 5, M: 5 });
    expect((await matrix(p)).removed).toEqual([]);
  });

  it("sells the product as itself once its last option is gone, with what its variants had", async () => {
    const p = await create({ stock: 99 });
    await setSizes(p.id, ["S", "M"], { S: { stock: 3 }, M: { stock: 4, priceMinor: 800 } });
    const s = await variantId(p, "S");
    const m = await variantId(p, "M");
    const paying = await open((await cartWith(p.id, m)).token);
    expect(paying.status).toBe(201);

    expect(await setSizes(p.id, [])).toMatchObject({ kept: 0, created: 0, removed: [{ id: s }, { id: m }] });
    // Less the one being paid for, which is taken from the variant it was bought as.
    expect(await productRow(p.id)).toMatchObject({ stock: 6, price_cents: 800, requires_shipping: false });
    expect((await published(p)).variants).toEqual([]);
    const paid = await complete(paying.json.id);
    expect((await productRow(p.id)).stock).toBe(6);

    // Its own fields work again, which they do not while variants have theirs.
    expect((await client.call<any>("POST", "/api/actions/catalog.updateProduct", { productId: p.id, stock: 7 }, auth)).status).toBe(200);
    await client.call<any>("POST", "/api/actions/catalog.updateProduct", { productId: p.id, stock: 6 }, auth);

    // A refund of the old order goes to the count the product is now sold by.
    const [line] = await sql`select * from order_lines where order_id = ${paid}`;
    await restockRefundLines(
      db, "test",
      [{ orderLineId: line.id, quantity: 1, subtotalMinor: 0, discountMinor: 0, taxMinor: 0, restock: true, variantId: m, productId: p.id, locationId: line.location_id, stockFrom: null, returnedBefore: 0, addOns: [] }],
      { type: "system", id: "test" },
    );
    expect((await productRow(p.id)).stock).toBe(7);

    // Put back with nothing sold in between, the counts are still right.
    expect(await setSizes(p.id, ["S", "M"])).toMatchObject({ created: 0, restored: [{ id: s }, { id: m }], stockCleared: false });
    expect(await stockOf(p)).toEqual({ S: 3, M: 4 });

    // Sold without options in between, nobody knows which was sold: they start at 0 rather than oversell.
    await setSizes(p.id, []);
    await complete((await open((await cartWith(p.id)).token)).json.id);
    expect((await productRow(p.id)).stock).toBe(6);
    expect(await setSizes(p.id, ["S", "M"])).toMatchObject({ stockCleared: true });
    expect(await stockOf(p)).toEqual({ S: 0, M: 0 });
  });

  it("changes nothing on a dry run", async () => {
    const p = await create();
    await setSizes(p.id, ["S", "M"], { S: { stock: 1 } });
    const dry = await client.call<any>("POST", "/api/actions/catalog.setProductOptions?dryRun=1", { productId: p.id, options: [] }, auth);
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    expect(dry.json.diff.some((d: any) => d.path === "removed")).toBe(true);
    expect(await stockOf(p)).toEqual({ S: 1, M: 0 });
  });

  it("brings each variant's stock in with an import", async () => {
    const name = `Imported ${randomUUID().slice(0, 8)}`;
    const r = await client.call<any>("POST", "/api/import/commit", {
      items: [{
        tempId: "a", name, priceCents: 1000, stock: 5, stockKnown: true,
        options: [{ name: "Size", values: ["S", "M"] }],
        variants: [
          { optionValues: { Size: "S" }, priceCents: 1000, stock: 5 },
          { optionValues: { Size: "M" }, priceCents: 1100 },
        ],
      }],
      categories: [], allocations: [{ tempId: "a", siteId }],
    }, auth);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.failed).toEqual([]);
    expect(await stockOf(r.json.createdProducts[0])).toEqual({ S: 5, M: 0 });
  });
});
