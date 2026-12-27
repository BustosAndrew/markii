import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Delivery from the product page to the packing table (D88): a product without
 * variants that ships, the option the shopper picked, and the address on the
 * order the merchant opens.
 *
 * Driven by an API token written straight to the database, so it signs nobody up.
 */
describe("delivery", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const token = `mk_live_test${randomUUID()}`;
  const auth = { authorization: `Bearer ${token}` };
  let slug: string;
  let siteId: number;
  let california: number;
  let express: string;

  const shop = (p: string) => `/_sites/${slug}/api${p}`;
  const create = async (extra: Record<string, unknown>) => {
    const r = await client.call<any>(
      "POST", "/api/products",
      { siteId, name: `Delivery ${randomUUID().slice(0, 8)}`, priceCents: 900, trackStock: false, ...extra }, auth,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json;
  };
  const cartOf = async (productId: number, variantId?: number) => {
    const c = await client.post(shop("/cart"), { productId, variantId, quantity: 1 });
    expect(c.status, JSON.stringify(c.json)).toBeLessThan(300);
    await trackCart(cleanup, c.json.token);
    return c.json;
  };
  const session = (cartToken: string) => client.post(shop("/checkout/session"), { cartToken, rail: "x402" });
  const pay = async (cartToken: string) => {
    const s = await session(cartToken);
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    cleanup.checkoutSessionIds.push(s.json.id);
    const done = await client.post(shop(`/checkout/session/${s.json.id}/complete`), {
      paymentReference: `0xtest${randomUUID().replaceAll("-", "")}`,
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    return done.json.orderId as number;
  };
  /** As the cart page sends it: a state by its code, blanks as empty strings. */
  const ADDRESS = {
    name: "Ada Lovelace", line1: "1 Test St", line2: "", city: "Oakland", province: "CA",
    postalCode: "94601", country: "US", phone: "",
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "delivery");
    slug = store.slug;
    siteId = store.site.id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${randomUUID()}`}, ${store.orgId}, 'delivery test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
    // The merchant typed the state's name, the shopper's page sends its code.
    const [state] = await sql`insert into shipping_zones (site_id, name, countries, provinces)
      values (${siteId}, 'California', '["US"]'::jsonb, '["California"]'::jsonb) returning id`;
    const [us] = await sql`insert into shipping_zones (site_id, name, countries)
      values (${siteId}, 'US', '["US"]'::jsonb) returning id`;
    cleanup.shippingZoneIds.push(state.id, us.id);
    california = state.id;
    await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor, position) values (${state.id}, 'Standard', 'flat', 'USD', 500, 0)`;
    const [fast] = await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor, position)
      values (${state.id}, 'Express', 'flat', 'USD', 2000, 1) returning id`;
    express = String(fast.id);
    await sql`insert into shipping_rates (zone_id, name, type, currency, price_minor) values (${us.id}, 'Elsewhere', 'flat', 'USD', 900)`;
  });

  afterAll(async () => {
    await cleanup.run();
  });

  it("carries the address and the option picked all the way to the merchant", async () => {
    const product = await create({ requiresShipping: true, weightGrams: 300 });
    expect(product).toMatchObject({ requiresShipping: true, weightGrams: 300 });
    const cart = await cartOf(product.id);
    expect(cart.totalState).toBe("provisional");
    expect((await session(cart.token)).status).toBe(409);

    const quoted = await client.post(shop(`/cart/${cart.token}/shipping-rates`), { address: ADDRESS, save: true });
    expect(quoted.json.rates.map((r: any) => r.name)).toEqual(["Standard", "Express"]);
    const picked = await client.patch(shop(`/cart/${cart.token}`), { shippingRateId: express });
    expect(picked.status, JSON.stringify(picked.json)).toBe(200);
    expect(picked.json).toMatchObject({ shippingRateId: express, totalMinor: 2900, totalState: "final" });

    const orderId = await pay(cart.token);
    const order = await client.call<any>("GET", `/api/orders/${orderId}`, undefined, auth);
    expect(order.json.shippingMethod).toBe("Express");
    expect(order.json.shippingAddress).toMatchObject({ name: "Ada Lovelace", line1: "1 Test St", line2: null, province: "CA" });

    const { text } = await client.getRaw(`/api/orders/export?siteId=${siteId}`, auth);
    const [header, ...rows] = text.trim().split("\n");
    expect(header).toContain("shipping_method");
    expect(rows.find((r) => r.startsWith(`${orderId},`) || r.includes("Ada Lovelace"))).toMatch(/Express.*Ada Lovelace.*Oakland/);
  });

  it("will not take payment for a parcel with nobody's name on it", async () => {
    const product = await create({ requiresShipping: true });
    const cart = await cartOf(product.id);
    await client.post(shop(`/cart/${cart.token}/shipping-rates`), { address: { ...ADDRESS, name: "" }, save: true });
    await client.patch(shop(`/cart/${cart.token}`), { shippingRateId: express });
    const refused = await session(cart.token);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.json)).toMatch(/name/i);
  });

  it("changes nothing for a product that never said, and asks nothing for one with nothing to ship", async () => {
    for (const extra of [{}, { requiresShipping: false }]) {
      const product = await create(extra);
      expect(product.requiresShipping).toBe("requiresShipping" in extra ? false : null);
      const cart = await cartOf(product.id);
      expect(cart).toMatchObject({ shippingState: "not_required", totalMinor: 900, totalState: "final" });
      const orderId = await pay(cart.token);
      const order = await client.call<any>("GET", `/api/orders/${orderId}`, undefined, auth);
      expect(order.json).toMatchObject({ shippingAddress: null, shippingMethod: null });
    }
  });

  it("hands the setting to a product's first variants, and then leaves it to them", async () => {
    const product = await create({ requiresShipping: false, weightGrams: 40 });
    const act = (id: string, input: unknown) => client.call<any>("POST", `/api/actions/${id}`, input, auth);
    const made = await act("catalog.setProductOptions", { productId: product.id, options: [{ name: "Size", values: ["S", "M"] }] });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    const variants = await sql`select requires_shipping, weight_grams from variants where product_id = ${product.id}`;
    cleanup.variantIds.push(...(await sql`select id from variants where product_id = ${product.id}`).map((v) => v.id));
    expect(variants).toHaveLength(2);
    expect(variants.every((v) => v.requires_shipping === false && v.weight_grams === 40)).toBe(true);
    expect((await act("catalog.updateProduct", { productId: product.id, requiresShipping: true })).status).toBe(409);
    // A form that sends the field back unchanged is not a change.
    expect((await act("catalog.updateProduct", { productId: product.id, requiresShipping: false })).status).toBe(200);
  });

  it("keeps the state's zone apart from the country's", async () => {
    const product = await create({ requiresShipping: true });
    const cart = await cartOf(product.id);
    const nevada = await client.post(shop(`/cart/${cart.token}/shipping-rates`), { address: { ...ADDRESS, province: "NV" } });
    expect(nevada.json.rates.map((r: any) => r.name)).toEqual(["Elsewhere"]);
    expect(california).toBeGreaterThan(0);
  });
});
