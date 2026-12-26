import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Stock at more than one location (D108). Every sale took its units from the
 * default one, which went below zero while the shelf they left stayed full.
 */
describe("selling stock kept at a second location", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const token = `mk_live_test${randomUUID()}`;
  const auth = { authorization: `Bearer ${token}` };
  let slug: string;
  let siteId: number;
  let productId: number;
  let variantId: number;
  let main: number;
  let annex: number;

  const act = async (id: string, input: unknown) => {
    const r = await client.call<any>("POST", `/api/actions/${id}`, input, auth);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.result;
  };
  /** [main, annex], as on hand and as held for open checkouts. */
  const levels = async () => {
    const rows = await sql`select location_id, sum(available_delta)::int a, sum(committed_delta)::int c from inventory_ledger where variant_id = ${variantId} group by location_id`;
    const at = (id: number) => rows.find((r) => r.location_id === id) ?? { a: 0, c: 0 };
    return { onHand: [at(main).a, at(annex).a], held: [at(main).c, at(annex).c] };
  };
  const open = async (quantity: number) => {
    const c = await client.post(`/_sites/${slug}/api/cart`, { productId, variantId, quantity });
    expect(c.status, JSON.stringify(c.json)).toBeLessThan(300);
    await trackCart(cleanup, c.json.token);
    const s = await client.post(`/_sites/${slug}/api/checkout/session`, { cartToken: c.json.token, rail: "x402" });
    if (s.status === 201) cleanup.checkoutSessionIds.push(s.json.id);
    return s;
  };
  const buy = async (quantity: number) => {
    const s = await open(quantity);
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    const done = await client.post(`/_sites/${slug}/api/checkout/session/${s.json.id}/complete`, { paymentReference: `0xloc${randomUUID().replaceAll("-", "")}` });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    return done.json.orderId as number;
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "annex");
    slug = store.slug;
    siteId = store.site.id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${randomUUID()}`}, ${store.orgId}, 'annex test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
    const p = await client.call<any>("POST", "/api/products", { siteId, name: "Shirt", priceCents: 1000 }, auth);
    productId = p.json.id;
    await act("catalog.setProductOptions", { productId, options: [{ name: "Size", values: ["S"] }], initialValues: [{ optionValues: { Size: "S" }, requiresShipping: false, stock: 1 }] });
    [{ id: variantId }] = await sql`select id from variants where product_id = ${productId}`;
    [{ id: main }] = await sql`select id from locations where site_id = ${siteId} and is_default`;
    annex = (await act("inventory.createLocation", { siteId, name: "Annex" })).id;
    await act("inventory.adjust", { variantId, locationId: annex, delta: 6, reason: "test" });
  }, 60_000);
  afterAll(() => cleanup.run());

  it("takes an order from the place that has all of it, and returns it there", async () => {
    expect(await levels()).toEqual({ onHand: [1, 6], held: [0, 0] });
    const s = await open(3);
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    expect(await levels()).toEqual({ onHand: [1, 6], held: [0, 3] });
    await sql`update inventory_reservations set expires_at = now() - interval '1 minute' where checkout_session_id = ${s.json.id}`;

    const orderId = await buy(4);
    expect((await levels()).onHand).toEqual([1, 2]);
    const [line] = await sql`select location_id from order_lines where order_id = ${orderId}`;
    expect(line.location_id).toBe(annex);
  });

  it("takes from both when neither has enough, and never sells more than there is", async () => {
    const tooMany = await client.post(`/_sites/${slug}/api/cart`, { productId, variantId, quantity: 4 });
    if (tooMany.status < 300) {
      await trackCart(cleanup, tooMany.json.token);
      expect((await client.post(`/_sites/${slug}/api/checkout/session`, { cartToken: tooMany.json.token, rail: "x402" })).status).toBe(409);
    }
    const orderId = await buy(3);
    expect(await levels()).toEqual({ onHand: [0, 0], held: [0, 0] });
    const [line] = await sql`select location_id from order_lines where order_id = ${orderId}`;
    expect(line.location_id, "where most of it came from").toBe(annex);
  });
});
