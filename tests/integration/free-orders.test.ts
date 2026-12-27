import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Orders with nothing to pay (D96): a code for the whole price, or an item
 * priced at zero. Stripe refuses a payment of zero, so these used to be refused
 * at the last step.
 *
 * The store here has no Stripe account and takes no payments at all, which a
 * free order must not care about.
 */
describe("free orders", () => {
  const cleanup = new Cleanup();
  let slug: string;
  let siteId: number;
  let orgId: string;
  let paid: any;
  let gift: any;
  let stocked: any;

  const act = (id: string, input: unknown) =>
    invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId }, dryRun: false });

  async function code(name: string, limits: { total?: number; each?: number } = {}) {
    const [d] = await sql`insert into discounts (site_id, code, title, type, currency, percentage_bps, usage_limit, usage_limit_per_customer)
      values (${siteId}, ${name}, ${name}, 'percentage', 'USD', 10000, ${limits.total ?? null}, ${limits.each ?? null}) returning id`;
    cleanup.discountIds.push(d.id);
    return name;
  }

  async function basket(productId: number, opts: { code?: string; quantity?: number } = {}) {
    const shopper = new Client();
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId, quantity: opts.quantity ?? 1 });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const token = made.json.token as string;
    await trackCart(cleanup, token);
    if (opts.code) await shopper.post(`/_sites/${slug}/api/cart/${token}/discount`, { code: opts.code });
    const place = async (email?: string) => {
      const r = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: token, ...(email ? { email } : {}) });
      if (r.json.orderId) await trackOrderCascade(cleanup, r.json.orderId);
      return r;
    };
    return { token, place };
  }

  const stockOf = async (id: number) => (await sql`select stock from products where id = ${id}`)[0].stock as number;
  const ordersOf = (email: string) => sql`select * from orders where site_id = ${siteId} and email = ${email}`;

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "free-orders");
    ({ slug, orgId } = store);
    siteId = store.site.id;
    [paid, gift, stocked] = store.products;
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: false })}, new_order_emails = false where id = ${siteId}`;
    await sql`update products set price_cents = 0 where id = ${gift.id}`;
  }, 60_000);

  afterAll(async () => {
    await sql`delete from licence_keys where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("places the order at once when a code covers the whole price", async () => {
    const before = await stockOf(paid.id);
    const cart = await basket(paid.id, { code: await code("ALLFREE"), quantity: 2 });
    const res = await cart.place("free-1@example.com");
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json).toMatchObject({ status: "completed", rail: "free", totalMinor: 0, discountMinor: 2800, payment: {} });

    const [order] = await sql`select * from orders where id = ${res.json.orderId}`;
    expect(order).toMatchObject({ provider: "free", status: "success", amount_cents: 0, payment_reference: null, financial_status: "paid" });
    expect(await stockOf(paid.id)).toBe(before - 2);
    expect(await sql`select 1 from usage_records where order_id = ${order.id}`).toHaveLength(0);
    expect(await sql`select 1 from discount_redemptions where order_id = ${order.id}`).toHaveLength(1);
    const [placed] = await sql`select message from order_events where order_id = ${order.id} and type = 'placed'`;
    expect(placed.message).toBe("Order placed. There was nothing to pay.");
  });

  it("places one for an item priced at zero, and still refuses one with something to pay", async () => {
    const free = await (await basket(gift.id)).place("free-2@example.com");
    expect(free.json).toMatchObject({ status: "completed", rail: "free" });

    const costs = await (await basket(paid.id)).place("free-2@example.com");
    expect(costs.status).toBe(409);
    expect(await ordersOf("free-2@example.com")).toHaveLength(1);
  });

  it("asks for an email address first", async () => {
    const res = await (await basket(gift.id)).place();
    expect(res.status).toBe(409);
    expect(res.json.error.message).toMatch(/email address/);
  });

  it("makes one order however many times the button is pressed", async () => {
    for (let round = 0; round < 5; round++) {
      const email = `free-press-${round}@example.com`;
      const cart = await basket(gift.id);
      const all = await Promise.all([1, 2, 3, 4, 5].map(() => cart.place(email)));
      expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await ordersOf(email)).toHaveLength(1);
    }
  });

  it("lets a code's last use go to one person, and returns the others' stock", async () => {
    const last = await code("LASTFREE", { total: 1 });
    const carts = await Promise.all([1, 2, 3].map(() => basket(paid.id, { code: last })));
    const before = await stockOf(paid.id);
    const all = await Promise.all(carts.map((c, i) => c.place(`free-last-${i}@example.com`)));
    expect(all.filter((r) => r.json.rail === "free")).toHaveLength(1);
    expect(await stockOf(paid.id)).toBe(before - 1);
    expect(await sql`select 1 from checkout_sessions where site_id = ${siteId} and status = 'requires_payment'`).toHaveLength(0);
  });

  it("holds a guest to a once-per-customer code by their email address", async () => {
    const once = await code("ONCEFREE", { each: 1 });
    expect((await (await basket(paid.id, { code: once })).place("free-once@example.com")).status).toBe(201);
    const again = await (await basket(paid.id, { code: once })).place("Free-Once@example.com");
    expect(again.status).toBe(409);
    expect(again.json.error.message).toMatch(/already used this discount/);
    expect((await (await basket(paid.id, { code: once })).place("someone-else@example.com")).status).toBe(201);
  });

  it("can be cancelled, which takes back what it gave", async () => {
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Free club', 'free-club') returning id`;
    await sql`update products set price_cents = 0, grants_tier_id = ${tier.id} where id = ${stocked.id}`;
    await act("delivery.addLicenceKeys", { productId: stocked.id, keys: ["FREE-KEY-1"] });
    const before = await stockOf(stocked.id);

    const res = await (await basket(stocked.id)).place("free-cancel@example.com");
    expect(res.json.delivery.licenceKeys).toEqual([{ key: "FREE-KEY-1", productId: stocked.id }]);
    const membership = async () => (await sql`select revoked_at from customer_memberships where tier_id = ${tier.id}`)[0];
    expect((await membership()).revoked_at).toBeNull();

    await act("orders.cancel", { orderId: res.json.orderId, reason: "Asked us to" });
    const [order] = await sql`select status, financial_status from orders where id = ${res.json.orderId}`;
    expect(order).toMatchObject({ status: "cancel", financial_status: "voided" });
    expect(await stockOf(stocked.id)).toBe(before);
    expect((await membership()).revoked_at).not.toBeNull();
    expect((await sql`select revoked_at from licence_keys where order_id = ${res.json.orderId}`)[0].revoked_at).not.toBeNull();
  });
});
