import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** Actions run in this process, so what they send is caught here. */
const mail = vi.hoisted(() => ({ sendMerchantMail: vi.fn(async () => ({ sent: true, provider: "ses", id: "test" })) }));
vi.mock("@/lib/email", async (real) => ({ ...(await real<object>()), ...mail }));

import { invokeAction } from "@/lib/actions";
import { undoInvocation } from "@/lib/actions/undo";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * Correcting what was shipped (D98). A shipment recorded as "cancelled" or
 * "pending" still counted its units as sent, and nothing entered could be put
 * right afterwards.
 */
describe("shipments", () => {
  const cleanup = new Cleanup();
  let slug: string;
  let orgId: string;
  let mug: any;

  const actAs = (org: string, id: string, input: unknown, dryRun = false) =>
    invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId: org }, dryRun });
  const act = (id: string, input: unknown, dryRun = false) => actAs(orgId, id, input, dryRun).then((r) => r.result);

  async function buy(quantity: number) {
    const shopper = new Client();
    const cart = await shopper.post(`/_sites/${slug}/api/cart`, { productId: mug.id, quantity });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    const session = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: cart.json.token, rail: "x402", email: "ship@example.com" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);
    const paid = await shopper.post(`/_sites/${slug}/api/checkout/session/${session.json.id}/complete`, {
      paymentReference: `0xship${Date.now().toString(16)}${Math.floor(Math.random() * 1e9).toString(16)}`,
    });
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    await trackOrderCascade(cleanup, paid.json.orderId);
    // Sold as goods that ship, without needing an address and a delivery option to buy them.
    await sql`update order_lines set requires_shipping = true where order_id = ${paid.json.orderId}`;
    await sql`update orders set fulfillment_status = 'unfulfilled' where id = ${paid.json.orderId}`;
    return paid.json.orderId as number;
  }
  const lineOf = async (orderId: number) => (await sql`select id from order_lines where order_id = ${orderId}`)[0].id as number;
  const ship = async (orderId: number, quantity: number, extra = {}) =>
    act("orders.fulfill", { orderId, lines: [{ orderLineId: await lineOf(orderId), quantity }], ...extra });
  const state = async (orderId: number) => {
    const [o] = await sql`select o.fulfillment_status status, l.quantity_fulfilled sent from orders o join order_lines l on l.order_id = o.id where o.id = ${orderId}`;
    return { status: o.status, sent: o.sent };
  };
  const shipment = async (id: number) => (await sql`select * from fulfillments where id = ${id}`)[0];

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "shipments");
    ({ slug, orgId } = store);
    [mug] = store.products;
    await sql`update sites set new_order_emails = false where id = ${store.site.id}`;
    await sql`update products set stock = 500 where site_id = ${store.site.id}`;
  }, 60_000);
  afterAll(() => cleanup.run());

  it("refuses to record as sent something that was not", async () => {
    const orderId = await buy(2);
    for (const status of ["pending", "cancelled"]) await expect(ship(orderId, 2, { status })).rejects.toThrow();
    expect(await state(orderId)).toEqual({ status: "unfulfilled", sent: 0 });
    await ship(orderId, 2, { status: "delivered" });
    expect(await state(orderId)).toEqual({ status: "fulfilled", sent: 2 });
  });

  it("corrects only the fields given, clears with null, and records what changed", async () => {
    const orderId = await buy(1);
    const { fulfillmentId } = await ship(orderId, 1, { trackingNumber: "WRONG", carrier: "UPS" });
    const done = await actAs(orgId, "orders.updateShipment", { fulfillmentId, trackingNumber: "RIGHT", trackingUrl: "https://track.example.com/RIGHT" });
    expect(done.result).toMatchObject({ changed: ["trackingNumber", "trackingUrl"], emailQueued: false });
    expect(done.diff).toContainEqual(expect.objectContaining({ entity: "fulfillment", path: "trackingNumber", before: "WRONG", after: "RIGHT" }));
    expect(await shipment(fulfillmentId)).toMatchObject({ tracking_number: "RIGHT", carrier: "UPS", status: "shipped" });

    const undo = await actAs(orgId, "orders.updateShipment", { fulfillmentId, trackingNumber: "TYPO", trackingUrl: null });
    await undoInvocation(undo.invocationId!, { actor: { type: "system", id: "test", orgId } });
    expect(await shipment(fulfillmentId)).toMatchObject({ tracking_number: "RIGHT", tracking_url: "https://track.example.com/RIGHT" });

    await act("orders.updateShipment", { fulfillmentId, carrier: null, status: "delivered" });
    expect(await shipment(fulfillmentId)).toMatchObject({ tracking_number: "RIGHT", carrier: null, status: "delivered" });
    expect(await state(orderId)).toEqual({ status: "fulfilled", sent: 1 });
    const events = await sql`select message from order_events where order_id = ${orderId} and type = 'fulfillment_updated' order by id`;
    expect(events[0].message).toContain("tracking number WRONG → RIGHT");

    await expect(act("orders.updateShipment", { fulfillmentId })).rejects.toThrow(/No changes/);
    await expect(act("orders.updateShipment", { fulfillmentId, trackingUrl: "javascript:alert(1)" })).rejects.toThrow();
  });

  it("emails the details as they now stand, only when asked, and says the customer was told", async () => {
    const { fulfillmentId } = await ship(await buy(1), 1, { trackingNumber: "WRONG" });
    mail.sendMerchantMail.mockClear();
    await act("orders.updateShipment", { fulfillmentId, trackingNumber: "RIGHT" });
    expect(mail.sendMerchantMail).not.toHaveBeenCalled();
    expect((await shipment(fulfillmentId)).notified_customer).toBe(false);

    expect((await act("orders.updateShipment", { fulfillmentId, notifyCustomer: true })).emailQueued).toBe(true);
    expect(mail.sendMerchantMail).toHaveBeenCalledTimes(1);
    const sent = (mail.sendMerchantMail.mock.calls as any)[0][1];
    expect(sent).toMatchObject({ to: "ship@example.com", template: "shipping_notice" });
    expect(sent.text).toContain("RIGHT");
    expect(sent.text).not.toContain("WRONG");
    expect((await shipment(fulfillmentId)).notified_customer).toBe(true);

    const told = await ship(await buy(1), 1, { notifyCustomer: true });
    expect((await shipment(told.fulfillmentId)).notified_customer).toBe(true);
  });

  it("puts a cancelled shipment's units back to waiting, once, and lets them ship again", async () => {
    const orderId = await buy(3);
    const first = await ship(orderId, 1);
    const wrong = await ship(orderId, 2);
    expect((await act("orders.cancelShipment", { fulfillmentId: wrong.fulfillmentId }, true)).fulfillmentStatus).toBe("partially_fulfilled");
    expect(await state(orderId)).toEqual({ status: "fulfilled", sent: 3 });

    await act("orders.cancelShipment", { fulfillmentId: wrong.fulfillmentId, reason: "Wrong box" });
    expect(await state(orderId)).toEqual({ status: "partially_fulfilled", sent: 1 });
    await expect(act("orders.cancelShipment", { fulfillmentId: wrong.fulfillmentId })).rejects.toThrow(/was cancelled/);
    await expect(act("orders.updateShipment", { fulfillmentId: wrong.fulfillmentId, carrier: "DHL" })).rejects.toThrow(/was cancelled/);

    await ship(orderId, 2);
    expect(await state(orderId)).toEqual({ status: "fulfilled", sent: 3 });
    expect((await shipment(first.fulfillmentId)).status).toBe("shipped");
  });

  it("takes the units back once when two people cancel at the same moment", async () => {
    const orderId = await buy(3);
    await ship(orderId, 1);
    const { fulfillmentId } = await ship(orderId, 1);
    const both = await Promise.allSettled([1, 2].map(() => act("orders.cancelShipment", { fulfillmentId })));
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await state(orderId)).toEqual({ status: "partially_fulfilled", sent: 1 });
  });

  it("leaves refunded units out of what is waiting, and a cancelled order's shipments alone", async () => {
    const orderId = await buy(2);
    const { fulfillmentId } = await ship(orderId, 2);
    await act("orders.refund", { orderId, lines: [{ orderLineId: await lineOf(orderId), quantity: 1 }] });
    await act("orders.cancelShipment", { fulfillmentId });
    await expect(ship(orderId, 2)).rejects.toThrow();
    await ship(orderId, 1);
    expect((await state(orderId)).status).toBe("fulfilled");

    const cancelled = await buy(1);
    const sent = await ship(cancelled, 1);
    await sql`update orders set cancelled_at = now() where id = ${cancelled}`;
    await expect(act("orders.cancelShipment", { fulfillmentId: sent.fulfillmentId })).rejects.toThrow(/order was cancelled/);
  });

  it("answers another merchant's shipment as one that does not exist", async () => {
    const other = await createTestStore(cleanup, "shipments-other");
    const { fulfillmentId } = await ship(await buy(1), 1);
    for (const id of ["orders.updateShipment", "orders.cancelShipment"]) {
      await expect(actAs(other.orgId, id, { fulfillmentId, ...(id.endsWith("updateShipment") ? { carrier: "X" } : {}) })).rejects.toThrow(/Shipment not found/);
    }
    expect((await shipment(fulfillmentId)).status).toBe("shipped");
  });
});
