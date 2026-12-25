import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sweepExpiredReservations } from "@/lib/commerce/reservations";
import { withLiveStock } from "@/lib/commerce/live-stock";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Stock held by an open checkout (D78): a hold stops counting the moment it
 * expires, and a product with no variants is held like any other.
 */
const client = new Client();
const cleanup = new Cleanup();
let slug: string;
let siteId: number;
let withOptions: number;
let plain: number;
let addOn: number;
let locationId: number;
let n = 0;

const at = (path: string) => `/_sites/${slug}/api${path}`;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "stock-holds");
  slug = store.slug;
  siteId = store.site.id;
  [withOptions, plain] = store.products.map((p) => p.id as number);
  const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Shelf', true) returning id`;
  locationId = loc.id;
  cleanup.locationIds.push(loc.id);
  const [extra] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock)
    select site_id, 'Gift wrap', ${`wrap-${Date.now()}`}, 300, currency, 1 from products where id = ${plain} returning id`;
  addOn = extra.id;
});

afterAll(async () => {
  await sql`delete from products where id = ${addOn}`;
  await cleanup.run();
});

/** No test inherits a hold from the one before it. */
beforeEach(async () => {
  await sql`update checkout_sessions set expires_at = now() - interval '1 minute' where site_id = ${siteId}`;
});

async function variant(units: number) {
  const label = `hold-${n++}`;
  const [v] = await sql`insert into variants (product_id, title, option_values, price_minor, weight_grams, requires_shipping, inventory_policy)
    values (${withOptions}, ${label}, ${sql.json({ Test: label })}, 2000, 100, false, 'deny') returning id`;
  cleanup.variantIds.push(v.id);
  await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
    values (${v.id}, ${locationId}, ${units}, 'test seed', 'system')`;
  return v.id as number;
}

async function basket(productId: number, opts: { variantId?: number; quantity?: number } = {}) {
  const c = await client.post(at("/cart"), { productId, quantity: 1, ...opts });
  await trackCart(cleanup, c.json.token);
  return c.json.token as string;
}

async function open(cartToken: string) {
  const s = await client.post(at("/checkout/session"), { cartToken, rail: "x402" });
  if (s.json.id) cleanup.checkoutSessionIds.push(s.json.id);
  return s;
}

/** As if its fifteen minutes had passed, and nobody had checked out anywhere since. */
async function expire(sessionId: string) {
  await sql`update checkout_sessions set expires_at = now() - interval '1 minute' where id = ${sessionId}`;
  await sql`update inventory_reservations set expires_at = now() - interval '1 minute' where checkout_session_id = ${sessionId}`;
}

const pay = (sessionId: string) =>
  client.post(at(`/checkout/session/${sessionId}/complete`), { paymentReference: `0xhold${Date.now().toString(16)}${n++}` });
const stock = async (id: number) => (await sql`select stock from products where id = ${id}`)[0].stock as number;
const setStock = (id: number, units: number) => sql`update products set stock = ${units}, track_stock = true where id = ${id}`;
const shown = async (id: number, opts?: { holds: boolean }) => {
  const [row] = await sql`select id, stock, track_stock as "trackStock" from products where id = ${id}`;
  return (await withLiveStock([row as unknown as { id: number; stock: number; trackStock: boolean }], opts))[0].stock;
};

describe("a hold that has expired", () => {
  it("frees the last one for the next shopper", async () => {
    const v = await variant(1);
    const first = await open(await basket(withOptions, { variantId: v }));
    expect(first.status).toBe(201);

    const token = await basket(withOptions, { variantId: v });
    expect((await client.get(at(`/cart/${token}`))).json.issues).toMatchObject([{ code: "insufficient_stock" }]);
    expect((await open(token)).status).toBe(409);

    await expire(first.json.id);
    expect((await client.get(at(`/cart/${token}`))).json.issues).toEqual([]);
    const second = await open(token);
    expect(second.status).toBe(201);
    // Counted once: the new hold stands, and the old one is gone from the ledger.
    const [l] = await sql`select sum(committed_delta)::int held from inventory_ledger where variant_id = ${v}`;
    expect(l.held).toBe(1);
  });

  it("is not credited twice to the shopper whose it was", async () => {
    const v = await variant(1);
    const token = await basket(withOptions, { variantId: v });
    const s = await open(token);
    await expire(s.json.id);
    const [cart] = await sql`select id from carts where token = ${token}`;
    await sql`update cart_lines set quantity = 2 where cart_id = ${cart.id}`;
    expect((await client.get(at(`/cart/${token}`))).json.issues).toMatchObject([{ code: "insufficient_stock", available: 1 }]);
  });

  it.skipIf(!process.env.CRON_SECRET)("is cleared from the ledger by the hourly job", async () => {
    const v = await variant(1);
    const s = await open(await basket(withOptions, { variantId: v }));
    await expire(s.json.id);
    const res = await fetch(`${BASE_URL}/api/cron/payments?orgId=nobody`, {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect((await res.json()).holdsReleased).toBeGreaterThanOrEqual(1);
    const [l] = await sql`select sum(committed_delta)::int held from inventory_ledger where variant_id = ${v}`;
    expect(l.held).toBe(0);
    expect(await sweepExpiredReservations()).toBe(0);
  });
});

describe("a product with no variants", () => {
  it("sells its last units once each, however many check out together", async () => {
    await setStock(plain, 2);
    const tokens = await Promise.all(Array.from({ length: 6 }, () => basket(plain)));
    const results = await Promise.all(tokens.map(open));
    const won = results.filter((r) => r.status === 201);
    expect(won).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);

    for (const w of won) {
      const done = await pay(w.json.id);
      expect(done.status).toBe(200);
      await trackOrderCascade(cleanup, done.json.orderId);
    }
    expect(await stock(plain)).toBe(0);
  });

  it("is held for the shopper paying, shown as sold out to others, and freed when they do not", async () => {
    await setStock(plain, 1);
    const mine = await basket(plain);
    const theirs = await basket(plain);
    const first = await open(mine);
    expect(first.status).toBe(201);

    expect(await shown(plain)).toBe(0);
    // Google is told once a day, so it is not told about a hold of fifteen minutes.
    expect(await shown(plain, { holds: false })).toBe(1);
    expect((await client.get(at(`/cart/${mine}`))).json.issues).toEqual([]);
    expect((await client.get(at(`/cart/${theirs}`))).json.issues).toMatchObject([{ code: "insufficient_stock", available: 0 }]);
    expect((await open(theirs)).status).toBe(409);
    // The number the merchant typed is theirs: a hold never changes it.
    expect(await stock(plain)).toBe(1);

    // Opening it again is one hold, not two.
    const again = await open(mine);
    expect(again.status).toBe(201);
    await expire(first.json.id);
    await expire(again.json.id);
    expect(await shown(plain)).toBe(1);
    expect((await open(theirs)).status).toBe(201);
  });

  it("is refused to an agent before it is asked to pay", async () => {
    await setStock(plain, 1);
    expect((await open(await basket(plain))).status).toBe(201);
    const res = await client.post(at("/checkout"), { productId: plain, quantity: 1 });
    expect(res.status).toBe(409);
  });

  it("is held as an add-on too", async () => {
    await setStock(plain, 10);
    await setStock(addOn, 1);
    await sql`update products set add_ons = ${sql.json([{ productId: addOn, mandatory: true }])} where id = ${plain}`;
    const [mine, theirs] = [await basket(plain), await basket(plain)];
    expect((await open(mine)).status).toBe(201);
    expect((await open(theirs)).status).toBe(409);
    await sql`update products set add_ons = '[]'::jsonb where id = ${plain}`;
    expect(await shown(addOn)).toBe(0);
  });

  it("is never held when the merchant does not count it", async () => {
    await sql`update products set stock = 0, track_stock = false where id = ${plain}`;
    expect((await open(await basket(plain))).status).toBe(201);
    expect((await open(await basket(plain))).status).toBe(201);
  });
});
