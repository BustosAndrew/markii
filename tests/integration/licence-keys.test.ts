import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import { settleWaitingOrders } from "@/lib/commerce/licence-keys";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Who holds which licence key (D97). Refunding one of several took back all of
 * them, a key taken back went to the next buyer, and an order the pool could not
 * cover was never given its keys.
 */
describe("licence keys", () => {
  const cleanup = new Cleanup();
  let slug: string;
  let siteId: number;
  let orgId: string;
  let app: any;
  let extra: any;

  const act = (id: string, input: unknown, dryRun = false) =>
    invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId }, dryRun }).then((r) => r.result);
  const load = (...keys: string[]) => act("delivery.addLicenceKeys", { productId: app.id, keys });

  async function buy(quantity = 1, productId = app.id) {
    const shopper = new Client();
    const cart = await shopper.post(`/_sites/${slug}/api/cart`, { productId, quantity });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    const session = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: cart.json.token, rail: "x402", email: "keys@example.com" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);
    const paid = await shopper.post(`/_sites/${slug}/api/checkout/session/${session.json.id}/complete`, {
      paymentReference: `0xkeys${Date.now().toString(16)}${Math.floor(Math.random() * 1e9).toString(16)}`,
    });
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    await trackOrderCascade(cleanup, paid.json.orderId);
    return { id: paid.json.orderId as number, delivery: paid.json.delivery };
  }
  const lineOf = async (orderId: number) => (await sql`select id from order_lines where order_id = ${orderId}`)[0].id as number;
  const refund = async (orderId: number, quantity: number, licenceKeyIds?: number[]) =>
    act("orders.refund", { orderId, lines: [{ orderLineId: await lineOf(orderId), quantity }], ...(licenceKeyIds ? { licenceKeyIds } : {}) });
  /** Keys the customer still has. */
  const heldBy = async (orderId: number) =>
    (await sql`select key from licence_keys where order_id = ${orderId} and revoked_at is null order by id`).map((k) => k.key);
  const idOf = async (key: string) => (await sql`select id from licence_keys where org_id = ${orgId} and key = ${key}`)[0].id as number;
  const owedTo = async (orderId: number) =>
    (await sql`select coalesce(sum(units), 0)::int n from owed_licence_keys where order_id = ${orderId}`)[0].n as number;
  const free = async () =>
    (await sql`select key from licence_keys where product_id = ${app.id} and assigned_at is null and revoked_at is null order by id`).map((k) => k.key);

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "licence-keys");
    ({ slug, orgId } = store);
    siteId = store.site.id;
    [app, extra] = store.products;
    await sql`update sites set new_order_emails = false where id = ${siteId}`;
    await sql`update products set stock = 500 where site_id = ${siteId}`;
  }, 60_000);
  afterEach(async () => {
    await sql`delete from owed_licence_keys where org_id = ${orgId}`;
    await sql`delete from licence_keys where org_id = ${orgId}`;
  });
  afterAll(() => cleanup.run());

  it("takes back one key per unit refunded, the last given out first", async () => {
    await load("A1", "A2", "A3");
    const order = await buy(3);
    expect(order.delivery.licenceKeys.map((k: any) => k.key)).toEqual(["A1", "A2", "A3"]);

    expect((await refund(order.id, 1)).licenceKeyIdsTakenBack).toEqual([await idOf("A3")]);
    expect(await heldBy(order.id)).toEqual(["A1", "A2"]);
    await refund(order.id, 2);
    expect(await heldBy(order.id)).toEqual([]);
  });

  it("takes back the keys the merchant chose, and refuses a wrong choice before refunding anything", async () => {
    await load("B1", "B2", "B3");
    const order = await buy(3);
    const other = await idOf("B2");
    await expect(refund(order.id, 1, [await idOf("B1"), other])).rejects.toThrow(/takes back 1/);
    await expect(refund(order.id, 1, [999_999_999])).rejects.toThrow(/not one the customer holds/);
    expect(await sql`select 1 from refunds where order_id = ${order.id}`).toHaveLength(0);

    await refund(order.id, 1, [await idOf("B1")]);
    expect(await heldBy(order.id)).toEqual(["B2", "B3"]);
  });

  it("does not sell a key that was taken back until the merchant says so", async () => {
    await load("C1");
    const first = await buy();
    const key = await idOf("C1");
    await expect(act("delivery.resellLicenceKey", { licenceKeyId: key })).rejects.toThrow(/taken back/);
    await refund(first.id, 1);

    const second = await buy();
    expect(second.delivery).toMatchObject({ licenceKeys: [], licenceKeysOwed: 1 });

    // Someone is waiting, so it goes to them rather than back on sale.
    expect(await act("delivery.resellLicenceKey", { licenceKeyId: key })).toMatchObject({ available: 0, ordersGivenKeys: [second.id] });
    expect(await heldBy(first.id)).toEqual([]);
    expect(await heldBy(second.id)).toEqual(["C1"]);
  });

  it("gives new keys to the orders owed them, oldest first, and emails each", async () => {
    await load("D1");
    const [a, b, c] = [await buy(2), await buy(1), await buy(1)];
    expect(a.delivery).toMatchObject({ licenceKeys: [{ key: "D1" }], licenceKeysOwed: 1 });

    expect((await act("delivery.addLicenceKeys", { productId: app.id, keys: ["D2"] }, true)).ordersGivenKeys).toEqual([a.id]);
    expect(await owedTo(a.id), "a dry run changes nothing").toBe(1);

    expect(await load("D2", "D3")).toMatchObject({ added: 2, available: 0, ordersGivenKeys: [a.id, b.id] });
    expect(await heldBy(a.id)).toEqual(["D1", "D2"]);
    expect(await heldBy(b.id)).toEqual(["D3"]);
    expect([await owedTo(a.id), await owedTo(b.id), await owedTo(c.id)]).toEqual([0, 0, 1]);
    const mail = await sql`select order_id from email_deliveries where org_id = ${orgId} and template = 'licence_keys' and order_id >= ${a.id} order by order_id`;
    expect(mail.map((m) => m.order_id)).toEqual([a.id, b.id]);
  });

  it("refunding a unit that was still owed leaves the customer's key alone", async () => {
    await load("E1");
    const order = await buy(2);
    expect(await refund(order.id, 1)).toMatchObject({ licenceKeyIdsTakenBack: [], licenceKeysNoLongerOwed: 1 });
    expect(await heldBy(order.id)).toEqual(["E1"]);
    expect((await load("E2")).ordersGivenKeys).toEqual([]);
    expect(await free()).toEqual(["E2"]);
  });

  it("stops waiting once the merchant says they sent it, and not twice", async () => {
    await load("F1");
    await buy();
    const order = await buy();
    expect(await act("delivery.markOwedKeysSent", { orderId: order.id })).toMatchObject({ markedSent: 1 });
    await expect(act("delivery.markOwedKeysSent", { orderId: order.id })).rejects.toThrow(/not owed/);
    expect((await load("F2")).ordersGivenKeys).toEqual([]);
  });

  it("will not delete a product customers are owed a key for", async () => {
    await load("G1");
    const [sold, waiting] = [await buy(), await buy()];
    await refund(sold.id, 1);
    await expect(act("catalog.deleteProduct", { productId: app.id }, true)).rejects.toThrow(/have not been given/);
    await act("delivery.markOwedKeysSent", { orderId: waiting.id });
    // Its one sold key was refunded, so nobody would lose anything.
    expect((await act("catalog.deleteProduct", { productId: app.id }, true)).deleted).toBe(true);
  });

  it("owes nothing for a product that has never had keys", async () => {
    const order = await buy(2, extra.id);
    expect(order.delivery.licenceKeysOwed).toBe(0);
    expect((await act("delivery.addLicenceKeys", { productId: extra.id, keys: ["H1"] })).ordersGivenKeys).toEqual([]);
  });

  it("gives a freed key to a waiting order on the hourly run", async () => {
    await load("I1");
    await buy();
    const order = await buy();
    await sql`insert into licence_keys (org_id, product_id, key) values (${orgId}, ${app.id}, 'I2')`;
    expect(await settleWaitingOrders(orgId)).toEqual([order.id]);
    expect(await settleWaitingOrders(orgId)).toEqual([]);
    expect(await heldBy(order.id)).toEqual(["I2"]);
  });

  it("leaves nobody waiting beside a free key when sales, refunds and new keys land together", { repeats: 4, timeout: 120_000 }, async () => {
    await sql`delete from owed_licence_keys where product_id = ${app.id}`;
    await sql`delete from licence_keys where product_id = ${app.id}`;
    await load("J0");
    const early = await buy(3); // One key, two owed.
    const [orders] = await Promise.all([
      Promise.all(Array.from({ length: 8 }, () => buy())),
      load(...Array.from({ length: 4 }, (_, i) => `J-a${i}`)),
      load(...Array.from({ length: 4 }, (_, i) => `J-b${i}`)),
      refund(early.id, 1),
    ]);
    const [{ owed }] = await sql`select coalesce(sum(units), 0)::int owed from owed_licence_keys where product_id = ${app.id}`;
    // 9 keys for 8 + 2 units: one short. The refund may have taken back a key instead of an owed unit.
    const [{ back }] = await sql`select count(*)::int back from licence_keys where product_id = ${app.id} and revoked_at is not null`;
    expect(await free()).toEqual([]);
    expect(owed).toBe(1 + back);
    const held = (await Promise.all([early, ...orders].map((o) => heldBy(o.id)))).flat();
    expect(new Set(held).size, "no key twice").toBe(held.length);
    expect(held).toHaveLength(9 - back);
  });
});
