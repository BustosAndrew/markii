import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** Actions run in this process, so what they send is caught here. */
const mail = vi.hoisted(() => ({ sendMerchantMail: vi.fn(async () => ({ sent: true, provider: "ses", id: "test" })) }));
vi.mock("@/lib/email", async (real) => ({ ...(await real<object>()), ...mail }));

import { invokeAction } from "@/lib/actions";
import { Cleanup, createTestStore, sql } from "./helpers";

/**
 * Erasing a customer (D100). Deleting the record left their details on past
 * orders, timelines, the email log, carts, checkouts and downloads, and a guest
 * could not be erased at all.
 */
describe("erasing a customer", () => {
  const cleanup = new Cleanup();
  let store: Awaited<ReturnType<typeof createTestStore>>;
  let other: Awaited<ReturnType<typeof createTestStore>>;
  let n = 0;

  const run = (id: string, input: unknown, orgId = store.orgId, dryRun = false) =>
    invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId }, dryRun });
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e) => e);
  const address = (name: string) => ({
    name, line1: "12 Secret Lane", line2: "Flat 9", city: "Denver", province: "CO", postalCode: "80299", country: "US", phone: "+13035550188",
  });

  async function customer(email: string, site = store) {
    const [c] = await sql`insert into customers (site_id, email, first_name, phone) values (${site.site.id}, ${email}, 'Zelda', '+13035550188') returning id`;
    await sql`insert into customer_addresses (customer_id, line1, city, country) values (${c.id}, '12 Secret Lane', 'Denver', 'US')`;
    return c.id as number;
  }

  /** A sale and everything that is written beside one. */
  async function order(email: string, opts: { customerId?: number; site?: typeof store; sent?: number; ships?: boolean } = {}) {
    const site = opts.site ?? store;
    const product = site.products[0];
    const who = opts.customerId ?? null;
    const [o] = await sql`insert into orders
      (site_id, product_id, customer_id, status, financial_status, fulfillment_status, amount_cents, subtotal_minor, tax_minor, currency, provider,
       payment_reference, email, shipping_address, shipping_method, agent_user_agent)
      values (${site.site.id}, ${product.id}, ${who}, 'success', 'paid', ${opts.ships ? "unfulfilled" : "not_required"}, 1500, 1400, 100, 'USD', 'stripe',
        ${`pi_erase_${Date.now()}_${n++}`}, ${email}, ${sql.json(address("Zelda Fitz"))}, 'Standard', 'Mozilla/Secret') returning id`;
    cleanup.orderIds.push(o.id);
    await sql`insert into order_lines (order_id, product_id, title, quantity, unit_price_minor, subtotal_minor, total_minor, quantity_fulfilled, requires_shipping)
      values (${o.id}, ${product.id}, 'Mug', 1, 1400, 1400, 1500, ${opts.sent ?? 0}, ${opts.ships ?? false})`;
    const event = (type: string, message: string, data: object) =>
      sql`insert into order_events (order_id, type, message, data, actor_type) values (${o.id}, ${type}, ${message}, ${sql.json(data as never)}, 'system')`;
    await event("email_sent", `Sent "Order confirmed" to ${email}.`, { to: email, template: "order_confirmation" });
    await event("email_failed", `Could not send "Shipped" to typo@else.example: Not verified: typo@else.example`, {
      to: "typo@else.example", reason: "Not verified: typo@else.example", template: "shipping_notice",
    });
    await event("note", `The membership belongs to ${email} and can be used.`, { membershipHeldFor: email });
    await event("note", `Rang ${email.toUpperCase()}, copied in helper@shop.example`, {});
    await event("email_sent", "Told you about this order at owner@shop.example.", { to: "owner@shop.example", template: "new_order" });
    await sql`insert into email_deliveries (org_id, template, to_email, subject, provider, status, reason, order_id)
      values (${site.orgId}, 'order_confirmation', ${email}, 'Order confirmed', 'ses', 'failed', ${`Rejected ${email}`}, ${o.id})`;
    const [cart] = await sql`insert into carts (token, site_id, customer_id, email, shipping_address, status, tax_calculation_id, tax_calculation_fingerprint, expires_at)
      values (${`erase_${Date.now()}_${n++}`}, ${site.site.id}, ${who}, ${email}, ${sql.json(address("Zelda Fitz"))}, 'converted', 'taxcalc_x', 'f', now()) returning id`;
    await sql`insert into checkout_sessions (id, cart_id, site_id, customer_id, email, provider, status, subtotal_minor, total_minor, currency, shipping_address, order_id, expires_at)
      values (${`cs_erase_${Date.now()}_${n++}`}, ${cart.id}, ${site.site.id}, ${who}, ${email}, 'stripe', 'completed', 1400, 1500, 'USD', ${sql.json(address("Zelda Fitz"))}, ${o.id}, now())`;
    return o.id as number;
  }

  async function download(orderId: number, email: string) {
    const [asset] = await sql`insert into digital_assets (org_id, file_name, storage_path, content_type, size_bytes)
      values (${store.orgId}, 'zine.pdf', ${`erase/${Date.now()}_${n++}`}, 'application/pdf', 10) returning id`;
    const [g] = await sql`insert into download_grants (token, order_id, asset_id, email) values (${`g_${Date.now()}_${n++}`}, ${orderId}, ${asset.id}, ${email}) returning id`;
    await sql`insert into download_events (grant_id, org_id, bytes, ip, user_agent) values (${g.id}, ${store.orgId}, 10, '203.0.113.7', 'Mozilla/Secret')`;
    return g.id as number;
  }

  /** Every row about these orders, or in this store's baskets, as text. */
  async function everything(orderId: number): Promise<string> {
    const [r] = await sql`select concat(
      (select json_agg(o) from orders o where o.id = ${orderId}),
      (select json_agg(e) from order_events e where e.order_id = ${orderId}),
      (select json_agg(d) from email_deliveries d where d.order_id = ${orderId}),
      (select json_agg(s) from checkout_sessions s where s.order_id = ${orderId}),
      (select json_agg(c) from carts c join checkout_sessions s on s.cart_id = c.id where s.order_id = ${orderId}),
      (select json_agg(g) from download_grants g where g.order_id = ${orderId}),
      (select json_agg(v) from download_events v join download_grants g on g.id = v.grant_id where g.order_id = ${orderId})) as t`;
    return r.t;
  }
  const HIDDEN = /zelda|fitz|secret|80299|denver|5550188|typo@else|203\.0\.113/i;

  beforeAll(async () => {
    store = await createTestStore(cleanup, "erase");
    other = await createTestStore(cleanup, "erase-other");
  }, 60_000);
  afterAll(() => cleanup.run());

  it("takes a customer's details off everything, and keeps the sale", async () => {
    const id = await customer("zelda.one@example.com");
    const signedIn = await order("zelda.one@example.com", { customerId: id });
    const asGuest = await order("Zelda.One@example.com");
    const elsewhere = await order("zelda.one@example.com", { site: other });
    const neighbour = await order("not.zelda.one@example.com");
    const grant = await download(signedIn, "zelda.one@example.com");
    await run("orders.addNote", { orderId: signedIn, note: "Prefers zelda.one@example.com" });
    await run("orders.resendConfirmation", { orderId: signedIn, to: "typo@else.example" });
    // As an older row was stored, before the action kept the address out of it.
    await sql`update action_invocations set input = input || '{"to":"typo@else.example"}', result = result || '{"to":"typo@else.example"}'
      where org_id = ${store.orgId} and action_id = 'orders.resendConfirmation'`;
    await sql`insert into email_deliveries (org_id, template, to_email, subject, provider, status, provider_message_id) values (${store.orgId}, 'abandoned_cart', 'zelda.one@example.com', 'Your basket', 'ses', 'sent', 'm1')`;
    await sql`insert into email_suppressions (org_id, email, reason) values (${store.orgId}, 'zelda.one@example.com', 'complaint')`;
    const [open] = await sql`insert into carts (token, site_id, email, shipping_address, expires_at)
      values (${`erase_open_${Date.now()}`}, ${store.site.id}, 'zelda.one@example.com', ${sql.json(address("Zelda Fitz"))}, now() + interval '1 day') returning id`;
    const untouched = [await everything(elsewhere), await everything(neighbour)];

    const preview = await run("customers.delete", { customerId: id }, store.orgId, true);
    expect(preview.result).toEqual({ deleted: true, id, renewalsEnded: 0, orders: 2, orderDetails: "removed" });
    expect(await everything(signedIn)).toMatch(HIDDEN);

    const done = await run("customers.delete", { customerId: id });
    expect(done.result).toEqual(preview.result);
    for (const orderId of [signedIn, asGuest]) {
      const left = await everything(orderId);
      expect(left).not.toMatch(HIDDEN);
      // Whose email it was, whatever its case; the merchant's own addresses are still there.
      expect([...new Set(left.match(/[\w.]+@[\w.]+\w/g))].sort()).toEqual(["helper@shop.example", "owner@shop.example"]);
      const [o] = await sql`select * from orders where id = ${orderId}`;
      expect(o).toMatchObject({ customer_id: null, email: null, amount_cents: 1500, tax_minor: 100, shipping_method: "Standard", financial_status: "paid" });
      expect(o.payment_reference).toMatch(/^pi_erase_/);
      expect(o.shipping_address).toEqual({ line1: "", city: "", country: "US", province: "CO" });
    }
    const events = await sql`select message, data from order_events where order_id = ${signedIn} order by id`;
    expect(events.map((e: any) => e.message)).toEqual([
      'Sent "Order confirmed" to the customer.',
      'Could not send "Shipped" to the customer: Not verified: the customer',
      "The membership belongs to the customer and can be used.",
      "Rang the customer, copied in helper@shop.example",
      "Told you about this order at owner@shop.example.",
      "Prefers the customer",
      'Sent "' + (events[6] as any).message.split('"')[1] + '" to the customer.',
      "The customer's details were removed from this order.",
    ]);
    expect((events[0] as any).data).toEqual({ template: "order_confirmation" });
    expect((await sql`select 1 from download_grants where id = ${grant} and revoked_at is null`).length).toBe(1);
    const [cart] = await sql`select email, shipping_address, status from carts where id = ${open.id}`;
    expect(cart).toEqual({ email: null, shipping_address: null, status: "open" });

    // The record, its address book, the loose email and the audit log.
    expect((await sql`select 1 from customers where id = ${id}`).length).toBe(0);
    expect((await sql`select 1 from customer_addresses where customer_id = ${id}`).length).toBe(0);
    expect((await sql`select 1 from email_deliveries where org_id = ${store.orgId} and to_email ilike 'zelda.one%'`).length).toBe(0);
    const [audit] = await sql`select json_agg(a)::text t from action_invocations a where org_id = ${store.orgId}`;
    expect(audit.t).not.toMatch(/zelda|typo@else/i);
    // Still not to be emailed, and nobody else is touched: another store, another address that contains this one.
    expect((await sql`select 1 from email_suppressions where org_id = ${store.orgId} and email = 'zelda.one@example.com'`).length).toBe(1);
    expect([await everything(elsewhere), await everything(neighbour)]).toEqual(untouched);
  });

  it("keeps past orders as they are when asked, and removes the rest", async () => {
    const id = await customer("keep@example.com");
    const orderId = await order("keep@example.com", { customerId: id });
    const grant = await download(orderId, "keep@example.com");
    const { result } = await run("customers.delete", { customerId: id, keepOrderDetails: true });
    expect(result).toMatchObject({ orders: 1, orderDetails: "kept" });
    const [o] = await sql`select customer_id, email, shipping_address from orders where id = ${orderId}`;
    expect(o).toMatchObject({ customer_id: null, email: "keep@example.com", shipping_address: { name: "Zelda Fitz" } });
    expect((await sql`select to_email from email_deliveries where order_id = ${orderId}`)[0].to_email).toBe("keep@example.com");
    expect((await sql`select email, shipping_address from checkout_sessions where order_id = ${orderId}`)[0]).toEqual({ email: null, shipping_address: null });
    expect((await sql`select ip, user_agent from download_events where grant_id = ${grant}`)[0]).toEqual({ ip: null, user_agent: null });
    // And the order can still be cleared later, from its own page.
    expect((await run("customers.eraseByOrder", { orderId })).result).toMatchObject({ customerId: null, orders: 1, orderDetails: "removed" });
    expect(await everything(orderId)).not.toMatch(HIDDEN);
  });

  it("erases a guest from any one of their orders, with the record a membership gave them", async () => {
    const first = await order("guest@example.com");
    const second = await order("GUEST@example.com");
    const id = await customer("guest@example.com");
    const { result } = await run("customers.eraseByOrder", { orderId: second });
    expect(result).toEqual({ customerId: id, renewalsEnded: 0, orders: 2, orderDetails: "removed" });
    expect(await everything(first)).not.toMatch(HIDDEN);
    expect((await sql`select 1 from customers where id = ${id}`).length).toBe(0);
    expect(await refusal(run("customers.eraseByOrder", { orderId: first }))).toMatchObject({ status: 409 });
  });

  it("does not take somebody else's record when a customer typed their address", async () => {
    const buyer = await customer("buyer@example.com");
    const friend = await customer("friend@example.com");
    const orderId = await order("friend@example.com", { customerId: buyer });
    const friends = await order("friend@example.com");
    expect((await run("customers.eraseByOrder", { orderId })).result).toMatchObject({ customerId: buyer, orders: 1 });
    expect((await sql`select 1 from customers where id = ${friend}`).length).toBe(1);
    expect(await everything(friends)).toMatch(HIDDEN);
  });

  it("clears an order that has an address and no email, and nothing else", async () => {
    const orderId = await order("alone@example.com");
    const bystander = await order("bystander@example.com");
    await sql`update orders set email = null where id = ${orderId}`;
    expect((await run("customers.eraseByOrder", { orderId })).result).toEqual({ customerId: null, renewalsEnded: 0, orders: 1, orderDetails: "removed" });
    expect(await everything(bystander)).toMatch(HIDDEN);
    expect((await sql`select shipping_address from orders where id = ${orderId}`)[0].shipping_address.line1).toBe("");
  });

  it("refuses while the details are still needed, and changes nothing", async () => {
    const id = await customer("waiting@example.com");
    const orderId = await order("waiting@example.com", { customerId: id, ships: true });
    const [{ number }] = await sql`select number from orders where id = ${orderId}`;
    const before = await everything(orderId);
    const attempt = (input = {}) => refusal(run("customers.delete", { customerId: id, ...input }));

    expect(await attempt()).toMatchObject({
      status: 409,
      message: `The details on this customer's orders are still needed, so nothing was removed. Order #${number} still has items to send.`,
      details: { reason: "details_still_needed", waiting: [{ orderId, why: "to_send" }] },
    });
    expect(await everything(orderId)).toBe(before);
    expect((await sql`select 1 from customers where id = ${id}`).length).toBe(1);

    await sql`update order_lines set quantity_fulfilled = 1 where order_id = ${orderId}`;
    await sql`insert into owed_licence_keys (org_id, order_id, order_line_id, product_id, units)
      select ${store.orgId}, ${orderId}, id, product_id, 1 from order_lines where order_id = ${orderId}`;
    expect((await attempt()).details.waiting).toEqual([{ orderId, why: "keys_owed" }]);
    await sql`delete from owed_licence_keys where order_id = ${orderId}`;

    const dispute = `dp_erase_${Date.now()}`;
    await sql`insert into disputes (id, org_id, site_id, order_id, stripe_account_id, payment_reference, status, reason, amount_minor, currency, livemode, opened_at, last_event_at)
      values (${dispute}, ${store.orgId}, ${store.site.id}, ${orderId}, 'acct_x', 'pi_x', 'needs_response', 'fraudulent', 1500, 'USD', false, now(), now())`;
    expect((await attempt()).details.waiting).toEqual([{ orderId, why: "dispute" }]);

    // Paying at this moment: the receipt would have nowhere to go, whatever is kept.
    const [cart] = await sql`insert into carts (token, site_id, email, expires_at) values (${`erase_live_${Date.now()}`}, ${store.site.id}, 'waiting@example.com', now() + interval '1 day') returning id`;
    const live = `cs_live_${Date.now()}`;
    await sql`insert into checkout_sessions (id, cart_id, site_id, email, provider, status, subtotal_minor, total_minor, currency, expires_at)
      values (${live}, ${cart.id}, ${store.site.id}, 'Waiting@example.com', 'stripe', 'requires_payment', 1, 1, 'USD', now() + interval '10 minutes')`;
    expect(await attempt({ keepOrderDetails: true })).toMatchObject({ status: 409, details: { reason: "checking_out" }, message: expect.stringContaining("10 minutes") });
    await sql`update checkout_sessions set expires_at = now() - interval '1 minute' where id = ${live}`;

    // A dispute that is over asks for nothing more.
    await sql`update disputes set status = 'won' where id = ${dispute}`;
    expect((await run("customers.delete", { customerId: id })).result).toMatchObject({ orders: 1, orderDetails: "removed" });
    expect((await sql`select email from checkout_sessions where id = ${live}`)[0].email).toBeNull();
  });

  it("answers another account as if the order did not exist, and only a person may do it", async () => {
    const orderId = await order("theirs@example.com");
    expect(await refusal(run("customers.eraseByOrder", { orderId }, other.orgId))).toMatchObject({ status: 404 });
    const token = invokeAction("customers.eraseByOrder", { orderId }, { actor: { type: "token", id: "t", orgId: store.orgId, permissions: ["commerce.write"] } as never });
    expect((await refusal(token)).status).toBe(403);
    expect(await everything(orderId)).toMatch(HIDDEN);
  });

  it("no longer keeps where a receipt was sent again to in the audit log", async () => {
    const orderId = await order("audit@example.com");
    const { result, invocationId } = await run("orders.resendConfirmation", { orderId, to: "new@example.com" });
    expect(result.to).toBe("new@example.com");
    const [row] = await sql`select input, result from action_invocations where id = ${invocationId}`;
    expect(row).toEqual({ input: { orderId }, result: { orderId, queued: true } });
  });
});
