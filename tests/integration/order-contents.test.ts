import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Lists, filters and files that ask what an order holds, and what is running out.
 * Each used to look at an order's first item only, or at the first page only (D123).
 */

const cleanup = new Cleanup();
const merchant = new Client();
const shopper = new Client();
let siteId: number;
let slug: string;
let products: { id: number }[];
let [mixed, single, guests, old] = [0, 0, 0, 0];
let customerId: number;

async function order(over: { product?: number | null; quantity?: number; email?: string; financial?: string } = {}) {
  const [o] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, financial_status, product_id, quantity, email)
    values (${siteId}, 'success', 5000, 'USD', 'stripe', ${over.financial ?? "paid"}, ${over.product ?? null}, ${over.quantity ?? 1},
      ${over.email ?? "someone@example.com"}) returning id`;
  return o.id as number;
}
const line = (orderId: number, productId: number, title: string, quantity: number, over: { sku?: string; addOns?: object[] } = {}) =>
  sql`insert into order_lines (order_id, product_id, title, sku, quantity, unit_price_minor, subtotal_minor, total_minor, add_ons)
    values (${orderId}, ${productId}, ${title}, ${over.sku ?? null}, ${quantity}, 1000, ${1000 * quantity}, ${1000 * quantity},
      ${sql.json((over.addOns ?? []) as any)})`;

const ids = async (query: string) => {
  const res = await merchant.get(`/api/orders?siteId=${siteId}&limit=100&${query}`);
  expect(res.status).toBe(200);
  return res.json.items.map((o: any) => o.id).sort((a: number, b: number) => a - b);
};
const csv = async (path: string) => {
  const res = await merchant.getRaw(path);
  expect(res.status).toBe(200);
  const [head, ...rows] = res.text.trim().split("\r\n");
  const names = head.split(",");
  return rows.map((r) => Object.fromEntries(r.split(",").map((c, i) => [names[i], c.replace(/^"|"$/g, "")])));
};

beforeAll(async () => {
  const { email } = await signUpMerchant(merchant, "order-contents");
  cleanup.merchantEmails.push(email);
  const me = await merchant.get("/api/me");
  const store = await createTestStore(cleanup, "order-contents", { orgId: me.json.org.id });
  siteId = store.site.id;
  slug = store.slug;
  products = store.products as unknown as { id: number }[];

  mixed = await order({ product: products[0].id, quantity: 2, financial: "partially_refunded" });
  await line(mixed, products[0].id, "Mug", 2);
  await line(mixed, products[1].id, "Poster", 1, {
    sku: "POS-1",
    addOns: [{ productId: products[2].id, name: "Oak frame", priceMinor: 500, quantity: 1 }],
  });
  await sql`update orders set refunded_minor = 1250 where id = ${mixed}`;
  await sql`insert into refunds (order_id, amount_minor, net_sales_minor, currency, rail, actor_type) values (${mixed}, 1250, 1250, 'USD', 'stripe', 'user')`;
  single = await order({ product: products[0].id, quantity: 3 });
  await line(single, products[0].id, "Mug", 3);
  old = await order({ product: products[2].id, quantity: 4 });
  guests = await order({ email: "Guest@Example.com" });
  await line(guests, products[0].id, "Mug", 1);
  const [c] = await sql`insert into customers (site_id, email) values (${siteId}, 'guest@example.com') returning id`;
  customerId = c.id;
}, 60_000);
afterAll(async () => {
  await sql`delete from orders where site_id = ${siteId}`;
  await sql`delete from customers where site_id = ${siteId}`;
  await cleanup.run();
});

describe("finding orders by what is on them", () => {
  it("finds a product on any line, as an add-on, and on an order from before there were lines", async () => {
    expect(await ids(`productId=${products[0].id}`)).toEqual([mixed, single, guests]);
    expect(await ids(`productId=${products[1].id}`)).toEqual([mixed]);
    expect(await ids(`productId=${products[2].id}`)).toEqual([mixed, old]);
  });

  it("searches every item's name, add-on and SKU", async () => {
    for (const q of ["poster", "oak", "pos-1"]) expect(await ids(`q=${q}`)).toEqual([mixed]);
    expect(await ids("q=nothing-like-it")).toEqual([]);
  });

  it("finds a guest's orders by the customer the merchant sees", async () => {
    expect(await ids(`customerId=${customerId}`)).toEqual([guests]);
  });

  it("searches a store's transactions the same way", async () => {
    const { json } = await merchant.get(`/api/finances/sites/${siteId}?q=poster`);
    expect(json.transactions).toMatchObject({ total: 1, items: [{ id: mixed }] });
  });
});

describe("what the files say was sold", () => {
  it("names every item in the orders file and counts them all", async () => {
    const rows = await csv(`/api/orders/export?siteId=${siteId}`);
    const of = (id: number) => rows.find((r) => r.id === String(id))!;
    expect(of(mixed)).toMatchObject({ product: "Mug x 2; Poster + Oak frame", quantity: "3", refunded: "12.50" });
    expect(of(single)).toMatchObject({ product: "Mug", quantity: "3" });
    expect(of(old)).toMatchObject({ product: "Test Product Three", quantity: "4" });
  });

  it("does the same for the transactions file, refunds included", async () => {
    const rows = await csv(`/api/finances/sites/${siteId}/export`);
    const of = (id: number) => rows.find((r) => r.id === String(id))!;
    expect(of(mixed)).toMatchObject({ product: "Mug x 2; Poster + Oak frame", quantity: "3", amount: "50.00", refunded: "12.50" });
    expect(of(single)).toMatchObject({ refunded: "0.00" });
  });
});

describe("what is running out", () => {
  const levels = async (query: string) => (await merchant.get(`/api/inventory/levels?siteId=${siteId}&${query}`)).json;

  it("finds the lowest wherever it is in the catalog, products without options included", async () => {
    const [p] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock, enabled)
      values (${siteId}, 'Hoodie', 'hoodie', 4000, 'USD', 99, true) returning id`;
    const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Main', true) returning id`;
    for (const [i, units] of [50, 3].entries()) {
      const [v] = await sql`insert into variants (product_id, title, option_values, price_minor, position)
        values (${p.id}, ${`Size ${i}`}, ${sql.json({ Size: String(i) })}, 4000, ${i}) returning id`;
      await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
        values (${v.id}, ${loc.id}, ${units}, 'seed', 'system')`;
    }
    await sql`update products set stock = 2 where id = ${products[2].id}`;
    await sql`update products set stock = 0, track_stock = false where id = ${products[1].id}`;

    const first = await levels("lowStock=5&limit=1");
    expect(first).toMatchObject({ total: 2, items: [{ productId: products[2].id, variantId: null, totalAvailable: 2 }] });
    const second = await levels("lowStock=5&limit=1&page=2");
    expect(second.items[0]).toMatchObject({ productName: "Hoodie", title: "Size 1", totalAvailable: 3 });
    expect(second.items[0].levels).toMatchObject([{ locationId: loc.id }]);

    // Everything: three products without options, and the hoodie's two sizes in place of its own number.
    expect(await levels("limit=100")).toMatchObject({ total: 5 });
    // A product without options is in no location.
    expect((await levels(`locationId=${loc.id}`)).items.map((i: any) => i.productName)).toEqual(["Hoodie", "Hoodie"]);
  });
});

describe("what an order records as sold", () => {
  it("is what was checked out, not what the cart holds when the payment lands", async () => {
    const at = (p: string) => `/_sites/${slug}/api/${p}`;
    const c = await shopper.post(at("cart"), { productId: products[0].id, quantity: 1 });
    await trackCart(cleanup, c.json.token);
    const session = await shopper.post(at("checkout/session"), { cartToken: c.json.token, rail: "x402" });
    expect(session.status).toBe(201);
    const [before] = await sql`select stock from products where id = ${products[0].id}`;
    await sql`update cart_lines set quantity = 5 where cart_id = (select id from carts where token = ${c.json.token})`;
    const paid = await shopper.post(at(`checkout/session/${session.json.id}/complete`), {
      paymentReference: `0xcontents${Date.now().toString(16)}`,
    });
    expect(paid.status).toBe(200);
    await trackOrderCascade(cleanup, paid.json.orderId);
    const [o] = await sql`select quantity, product_id from orders where id = ${paid.json.orderId}`;
    expect(o).toMatchObject({ quantity: 1, product_id: products[0].id });
    const [after] = await sql`select stock from products where id = ${products[0].id}`;
    expect(before.stock - after.stock).toBe(1);
  });
});
