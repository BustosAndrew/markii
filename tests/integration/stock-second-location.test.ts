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

  it("puts a split order back in both places, a refund at a time (D155)", async () => {
    await act("inventory.adjust", { variantId, locationId: main, delta: 2, reason: "test" });
    await act("inventory.adjust", { variantId, locationId: annex, delta: 3, reason: "test" });
    const orderId = await buy(5);
    expect((await levels()).onHand).toEqual([0, 0]);
    const [line] = await sql`select id, location_id, stock_from from order_lines where order_id = ${orderId}`;
    expect(line.location_id).toBe(annex);
    expect(line.stock_from).toEqual([{ locationId: annex, quantity: 3 }, { locationId: main, quantity: 2 }]);

    const { restockRefundLines, applyRefundToLines, computeRefund } = await import("@/lib/commerce/refunds");
    const { db, orderLines, orders } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");
    const refund = async (quantity: number) => {
      const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
      const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId));
      const { lines: back } = computeRefund({ order, lines, shippingRefundedMinor: 0 } as never, { lines: [{ orderLineId: line.id, quantity }] } as never, { restock: true });
      await db.transaction(async (tx) => {
        await restockRefundLines(tx, "test refund", back, { type: "system", id: null });
        await applyRefundToLines(tx, back);
      });
    };
    await refund(4);
    expect((await levels()).onHand).toEqual([1, 3]);
    await refund(1);
    expect((await levels()).onHand).toEqual([2, 3]);
  });

  const tryAct = (id: string, input: unknown) => client.call<any>("POST", `/api/actions/${id}`, input, auth);

  it("moves what is free in one step, and undoes it", async () => {
    const held = await open(3); // all of the annex
    expect(held.status).toBe(201);
    const refused = await tryAct("inventory.moveStock", { fromLocationId: annex, toLocationId: main, items: [{ variantId, quantity: 1 }] });
    expect(refused.status).toBe(409);
    expect(refused.json.error.details).toEqual({ variantId, available: 0 });
    const stuck = await tryAct("inventory.removeLocation", { locationId: annex, moveStockToLocationId: main });
    expect(stuck.json.error).toMatchObject({ code: "CONFLICT", details: { held: 3 } });
    await sql`update inventory_reservations set expires_at = now() - interval '1 minute' where checkout_session_id = ${held.json.id}`;

    const moved = await tryAct("inventory.moveStock", { fromLocationId: annex, toLocationId: main, items: [{ variantId, quantity: 2 }] });
    expect(moved.status, JSON.stringify(moved.json)).toBe(200);
    expect((await levels()).onHand).toEqual([4, 1]);
    const undone = await client.call<any>("POST", `/api/actions/inventory.moveStock/undo`, { invocationId: moved.json.invocationId }, auth);
    expect(undone.status, JSON.stringify(undone.json)).toBe(200);
    expect((await levels()).onHand).toEqual([2, 3]);
  });

  it("renames, changes the default, and refuses a name that is taken", async () => {
    expect((await tryAct("inventory.renameLocation", { locationId: annex, name: " main " })).status).toBe(409);
    await act("inventory.renameLocation", { locationId: annex, name: "Barn" });
    expect((await tryAct("inventory.removeLocation", { locationId: main })).json.error.message).toMatch(/default/);
    await act("inventory.setDefaultLocation", { locationId: annex });
    const list = await client.call<any>("GET", `/api/locations?siteId=${siteId}`, undefined, auth);
    expect(list.json.items.map((l: any) => [l.name, l.isDefault])).toEqual([["Main", false], ["Barn", true]]);
    await act("inventory.setDefaultLocation", { locationId: main });
  });

  it("removes a location once its stock has somewhere to go, and keeps its history", async () => {
    const orderId = await buy(3); // from the barn
    const before = await sql`select count(*)::int n from inventory_ledger where location_id = ${annex}`;
    await act("inventory.adjust", { variantId, locationId: annex, delta: 4, reason: "test" });
    const asks = await tryAct("inventory.removeLocation", { locationId: annex });
    expect(asks.json.error).toMatchObject({ code: "CONFLICT", details: { units: 4, variants: 1 } });
    expect(await act("inventory.removeLocation", { locationId: annex, moveStockToLocationId: main })).toMatchObject({ unitsMoved: 4, movedToLocationId: main });
    expect((await levels()).onHand).toEqual([6, 0]);
    const [kept] = await sql`select count(*)::int n from inventory_ledger where location_id = ${annex}`;
    expect(kept.n).toBe(before[0].n + 2);

    const list = await client.call<any>("GET", `/api/locations?siteId=${siteId}`, undefined, auth);
    expect(list.json.items.map((l: any) => l.name)).toEqual(["Main"]);
    const matrix = await client.call<any>("GET", `/api/products/${productId}/variants`, undefined, auth);
    expect(matrix.json.variants[0].inventoryLevels.map((l: any) => l.locationId)).toEqual([main]);
    expect((await tryAct("inventory.adjust", { variantId, locationId: annex, delta: 1, reason: "test" })).status).toBe(404);

    // Sold from the barn, returned after it is gone: into the default.
    const { restockRefundLines } = await import("@/lib/commerce/refunds");
    const { db, orderLines } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");
    const [line] = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId));
    expect(line).toMatchObject({ locationId: annex, stockFrom: null });
    const back = { orderLineId: line.id, quantity: 3, subtotalMinor: 0, discountMinor: 0, taxMinor: 0, restock: true, variantId, productId, locationId: line.locationId, stockFrom: line.stockFrom, returnedBefore: 0, addOns: [] };
    await restockRefundLines(db, "test", [back], { type: "system", id: null });
    expect((await levels()).onHand).toEqual([9, 0]);
  });

  it("sells from the default when a location went while an old checkout was still open", async () => {
    const barn = (await act("inventory.createLocation", { siteId, name: "Shed" })).id;
    await act("inventory.moveStock", { fromLocationId: main, toLocationId: barn, items: [{ variantId, quantity: 8 }] });
    const s = await open(4);
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    await sql`update inventory_reservations set expires_at = now() - interval '1 minute' where checkout_session_id = ${s.json.id}`;
    await act("inventory.removeLocation", { locationId: barn, moveStockToLocationId: main });
    const { db } = await import("@/lib/db");
    const { consumeForSession } = await import("@/lib/commerce/reservations");
    await db.transaction((tx) => consumeForSession(tx, s.json.id));
    const rows = await sql`select location_id, sum(available_delta)::int a, sum(committed_delta)::int c from inventory_ledger where variant_id = ${variantId} group by location_id`;
    expect(rows.find((r) => r.location_id === barn)).toMatchObject({ a: 0, c: 0 });
    expect(rows.find((r) => r.location_id === main)).toMatchObject({ a: 5, c: 0 });
  });
});
