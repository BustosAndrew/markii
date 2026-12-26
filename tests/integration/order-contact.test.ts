import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Actions run in this process, so what they send is caught here. */
const mail = vi.hoisted(() => ({
  sendMerchantMail: vi.fn<(orgId: string, m: { to: string; template: string }) => Promise<object>>(async () => ({ sent: true, provider: "ses", id: "test" })),
}));
vi.mock("@/lib/email/index", async (real) => ({ ...(await real<object>()), ...mail }));

import { invokeAction } from "@/lib/actions";
import { Cleanup, createTestStore, sql } from "./helpers";

/** Correcting the email or delivery address on an order (D103). Guests' memberships are in `guest-memberships.test.ts`. */
describe("correcting an order's email and delivery address", () => {
  const cleanup = new Cleanup();
  let store: Awaited<ReturnType<typeof createTestStore>>;
  let other: typeof store;
  let n = 0;

  const run = (id: string, input: object, opts: { orgId?: string; dryRun?: boolean } = {}) =>
    invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId: opts.orgId ?? store.orgId }, dryRun: opts.dryRun });
  const change = (orderId: number, input: object) => run("orders.updateContact", { orderId, ...input });
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e) => ({ status: e.status, message: e.message as string }));
  const home = { name: "Zelda Fitz", line1: "12 Secret Lane", line2: null, city: "Denver", province: "CO", postalCode: "80299", country: "US", phone: null };

  async function order(opts: { email?: string | null; ships?: boolean; fulfilled?: number; status?: string; cancelled?: boolean; customerId?: number } = {}) {
    const to = opts.email === undefined ? "typo@else.example" : opts.email;
    const ships = opts.ships ?? true;
    const [o] = await sql`insert into orders
      (site_id, product_id, customer_id, status, financial_status, fulfillment_status, amount_cents, subtotal_minor, tax_minor, currency, provider, payment_reference, email,
       shipping_address, shipping_method, cancelled_at)
      values (${store.site.id}, ${store.products[0].id}, ${opts.customerId ?? null}, ${opts.status ?? "success"}, 'paid', ${ships ? "unfulfilled" : "not_required"}, 1500, 1400, 100, 'USD',
        'stripe', ${`pi_contact_${Date.now()}_${n++}`}, ${to}, ${sql.json(home)}, 'Standard', ${opts.cancelled ? new Date() : null}) returning id`;
    cleanup.orderIds.push(o.id);
    await sql`insert into order_lines (order_id, product_id, title, quantity, unit_price_minor, subtotal_minor, total_minor, quantity_fulfilled, requires_shipping)
      values (${o.id}, ${store.products[0].id}, 'Mug', 1, 1400, 1400, 1500, ${opts.fulfilled ?? 0}, ${ships})`;
    return o.id as number;
  }
  async function download(orderId: number, to: string) {
    const [asset] = await sql`insert into digital_assets (org_id, file_name, storage_path, content_type, size_bytes)
      values (${store.orgId}, 'zine.pdf', ${`contact/${Date.now()}_${n++}`}, 'application/pdf', 10) returning id`;
    await sql`insert into download_grants (token, order_id, asset_id, email) values (${`g_${Date.now()}_${n++}`}, ${orderId}, ${asset.id}, ${to})`;
  }
  const row = async (id: number) => (await sql`select * from orders where id = ${id}`)[0];
  const events = (id: number) => sql`select * from order_events where order_id = ${id} order by id`;

  beforeAll(async () => {
    store = await createTestStore(cleanup, "contact");
    other = await createTestStore(cleanup, "contact-other");
  });
  beforeEach(() => mail.sendMerchantMail.mockClear());
  afterAll(() => cleanup.run());

  it("changes the email, and sends the receipt and downloads to it", async () => {
    const id = await order({ ships: false });
    await download(id, "typo@else.example");
    const { result, invocationId } = await change(id, { email: " Zelda@Right.example ", sendReceipt: true });
    expect(result).toMatchObject({ changed: ["email"], receiptQueued: true, membershipsMoved: [], membershipsStayed: [] });

    expect((await row(id)).email).toBe("zelda@right.example");
    expect((await sql`select email from download_grants where order_id = ${id}`)[0].email).toBe("zelda@right.example");
    expect(mail.sendMerchantMail.mock.calls.map(([, m]) => [m.to, m.template])).toEqual([
      ["zelda@right.example", "order_confirmation"],
      ["zelda@right.example", "digital_delivery"],
    ]);
    const said = await events(id);
    expect(said[0].message).toBe("Changed the email address from typo@else.example to zelda@right.example.");
    expect(said.filter((e) => e.type === "email_sent").map((e) => e.actor_label)).toEqual(["system:test", "system:test"]);

    // The audit log says what was done, and holds neither address.
    const [audit] = await sql`select concat(input, result, diff) as text from action_invocations where id = ${invocationId}`;
    expect(audit.text).toContain("email");
    expect(audit.text).not.toMatch(/else\.example|right\.example/);
  });

  it("changes the delivery address, keeps what was charged, and says so", async () => {
    const id = await order();
    const { result } = await change(id, { shippingAddress: { ...home, line1: " 9 Right Road ", province: "california", postalCode: "94110", city: "San Francisco" } });
    expect(result).toMatchObject({ changed: ["shippingAddress"], placeChanged: true, receiptQueued: false });
    expect(await row(id)).toMatchObject({
      shipping_address: { ...home, line1: "9 Right Road", province: "CA", postalCode: "94110", city: "San Francisco" },
      amount_cents: 1500, tax_minor: 100, shipping_method: "Standard", email: "typo@else.example",
    });
    const [said] = await events(id);
    expect(said.message).toBe("Changed the delivery address. The tax and delivery charged were not worked out again.");
    expect(mail.sendMerchantMail).not.toHaveBeenCalled();

    // A flat number in the same place changes nothing that was charged.
    const again = { ...home, line1: "9 Right Road", line2: "Flat 2", province: "CA", postalCode: "94110", city: "San Francisco" };
    expect((await change(id, { shippingAddress: again })).result.placeChanged).toBe(false);
    expect(await refusal(change(id, { shippingAddress: again }))).toMatchObject({ status: 400 });
  });

  it("refuses an address nothing will be sent to, or that nothing could be sent to", async () => {
    const to = { ...home, line1: "9 Right Road" };
    expect(await refusal(change(await order({ fulfilled: 1 }), { shippingAddress: to }))).toMatchObject({ status: 409, message: expect.stringContaining("still to be sent") });
    expect(await refusal(change(await order({ ships: false }), { shippingAddress: to }))).toMatchObject({ status: 409 });
    expect(await refusal(change(await order({ cancelled: true }), { shippingAddress: to }))).toMatchObject({ status: 409, message: expect.stringContaining("cancelled") });
    expect(await refusal(change(await order({ status: "failed" }), { shippingAddress: to }))).toMatchObject({ status: 409, message: expect.stringContaining("not paid") });
    const id = await order();
    expect(await refusal(change(id, { shippingAddress: { ...to, name: " ", province: "Narnia", postalCode: "" } }))).toMatchObject({
      status: 400, message: expect.stringContaining("name, state, postal code"),
    });
    expect(await refusal(change(id, { shippingAddress: { ...to, country: "ZZ", province: null } }))).toMatchObject({ status: 400, message: expect.stringContaining("country") });
    expect(await refusal(change(id, {}))).toMatchObject({ status: 400 });
    expect((await row(id)).shipping_address).toEqual(home);
    expect(await events(id)).toHaveLength(0);
  });

  it("adds an email to an order that had none, and on a cancelled one changes it without a receipt", async () => {
    const none = await order({ email: null });
    expect(await refusal(change(none, { sendReceipt: true }))).toMatchObject({ status: 400 });
    await change(none, { email: "found@right.example", sendReceipt: true });
    expect(mail.sendMerchantMail.mock.calls.map(([, m]) => m.to)).toEqual(["found@right.example"]);

    const gone = await order({ cancelled: true });
    expect(await refusal(change(gone, { email: "found@right.example", sendReceipt: true }))).toMatchObject({ status: 409 });
    expect((await row(gone)).email).toBe("typo@else.example");
    await change(gone, { email: "found@right.example" });
    expect((await row(gone)).email).toBe("found@right.example");
  });

  it("changes and sends nothing on a dry run, or for another organization", async () => {
    const id = await order();
    expect((await run("orders.updateContact", { orderId: id, email: "a@right.example", sendReceipt: true }, { dryRun: true })).result.changed).toEqual(["email"]);
    expect(await refusal(run("orders.updateContact", { orderId: id, email: "a@right.example" }, { orgId: other.orgId }))).toMatchObject({ status: 404 });
    expect((await row(id)).email).toBe("typo@else.example");
    expect(mail.sendMerchantMail).not.toHaveBeenCalled();
  });

  it("leaves neither address behind when the customer is erased, and takes no new one after", async () => {
    const id = await order({ ships: false });
    const [cart] = await sql`insert into carts (token, site_id, email, shipping_address, status, expires_at)
      values (${`contact_${Date.now()}`}, ${store.site.id}, 'typo@else.example', ${sql.json(home)}, 'converted', now()) returning id`;
    cleanup.cartIds.push(cart.id);
    await sql`insert into checkout_sessions (id, cart_id, site_id, email, provider, status, subtotal_minor, total_minor, currency, shipping_address, order_id, expires_at)
      values (${`cs_contact_${Date.now()}`}, ${cart.id}, ${store.site.id}, 'typo@else.example', 'stripe', 'completed', 1400, 1500, 'USD', ${sql.json(home)}, ${id}, now())`;
    await run("orders.addNote", { orderId: id, note: "Rang about typo@else.example, copied in helper@shop.example" });
    await change(id, { email: "zelda@right.example" });

    await run("customers.eraseByOrder", { orderId: id });
    const [left] = await sql`select concat(
      (select string_agg(row_to_json(e)::text, '') from order_events e where e.order_id = ${id}),
      (select row_to_json(o)::text from orders o where o.id = ${id}),
      (select row_to_json(c)::text from carts c where c.id = ${cart.id}),
      (select string_agg(row_to_json(s)::text, '') from checkout_sessions s where s.order_id = ${id})) as text`;
    expect(left.text).not.toMatch(/else\.example|right\.example|Secret Lane|Zelda/i);
    expect(left.text).toContain("helper@shop.example");
    expect(await refusal(change(id, { email: "zelda@right.example" }))).toMatchObject({ status: 409, message: expect.stringContaining("erased") });
  });
});
