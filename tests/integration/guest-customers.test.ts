import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import { ordersByCustomer } from "@/lib/commerce/customer-list";
import { orderIdsOf } from "@/lib/commerce/guest-customers";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/** People who bought without signing in are on the customer list, with their orders (D113). */
describe("guests on the customer list", () => {
  const cleanup = new Cleanup();
  let store: Awaited<ReturnType<typeof createTestStore>>;
  let siteId: number;
  let n = 0;

  const act = (id: string, input: object) =>
    invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId: store.orgId }, dryRun: false });
  const people = (email: string) => sql`select * from customers where site_id = ${siteId} and email = ${email}`;
  const person = (values: object) =>
    sql`insert into customers ${sql({ site_id: siteId, ...values } as any)} returning id`.then(([r]) => r.id as number);

  /** Through the storefront, as a shopper who is not signed in. */
  async function buy(email: string) {
    const shopper = new Client();
    const at = `/_sites/${store.slug}/api`;
    const made = await shopper.post(`${at}/cart`, { productId: store.products[0].id, quantity: 1 });
    await trackCart(cleanup, made.json.token);
    await shopper.post(`${at}/cart/${made.json.token}/discount`, { code: "GUESTFREE" });
    const placed = await shopper.post(`${at}/checkout/session`, { cartToken: made.json.token, email });
    expect(placed.json.orderId, JSON.stringify(placed.json)).toBeTruthy();
    await trackOrderCascade(cleanup, placed.json.orderId);
    return placed.json.orderId as number;
  }
  /** Written straight to the database: an amount, a currency and a date are the point. */
  async function order(opts: { email?: string | null; customerId?: number; amount?: number; refunded?: number; currency?: string; status?: string; at?: string }) {
    const [o] = await sql`insert into orders (site_id, product_id, customer_id, status, financial_status, amount_cents, refunded_minor, currency, provider, payment_reference, email, created_at)
      values (${siteId}, ${store.products[0].id}, ${opts.customerId ?? null}, ${opts.status ?? "success"}, 'paid', ${opts.amount ?? 1000}, ${opts.refunded ?? 0},
        ${opts.currency ?? "USD"}, 'stripe', ${`pi_guest_${Date.now()}_${n++}`}, ${opts.email ?? null}, ${opts.at ?? new Date().toISOString()}) returning id`;
    cleanup.orderIds.push(o.id);
    return o.id as number;
  }

  beforeAll(async () => {
    store = await createTestStore(cleanup, "guests");
    siteId = store.site.id;
    await sql`update sites set new_order_emails = false where id = ${siteId}`;
    const [d] = await sql`insert into discounts (site_id, code, title, type, currency, percentage_bps) values (${siteId}, 'GUESTFREE', 'Free', 'percentage', 'USD', 10000) returning id`;
    cleanup.discountIds.push(d.id);
  }, 60_000);
  afterAll(() => cleanup.run());

  it("adds a guest once, whatever the case of their address, and leaves the order a guest's", async () => {
    const first = await buy("Greta@Guest.example");
    const second = await buy("greta@guest.example");
    const found = await people("greta@guest.example");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ auth_user_id: null, accepts_marketing: false, marketing_consent_at: null, first_name: null });
    expect((await sql`select customer_id from orders where id in (${first}, ${second})`).map((o) => o.customer_id)).toEqual([null, null]);
    expect((await ordersByCustomer([found[0].id])).get(found[0].id)?.ordersCount).toBe(2);
    expect((await orderIdsOf(found[0].id)).map((o) => o.id).sort()).toEqual([first, second].sort());
  });

  it("adds up what one person spent signed in and as a guest, and nobody else's", async () => {
    const id = await person({ email: "both@guest.example" });
    const a = await order({ customerId: id, email: "both@guest.example", amount: 1000 });
    const b = await order({ email: "BOTH@guest.example", amount: 2500, refunded: 500 });
    const c = await order({ email: "both@guest.example", amount: 700, currency: "EUR" });
    // Signed in as somebody else, and typed this address; and never paid.
    await order({ customerId: await person({ email: "else@guest.example" }), email: "both@guest.example" });
    await order({ email: "both@guest.example", status: "failed" });

    expect((await ordersByCustomer([id])).get(id)).toEqual({
      ordersCount: 3,
      spent: [{ currency: "EUR", minor: 700 }, { currency: "USD", minor: 3000 }],
    });
    expect((await orderIdsOf(id)).map((o) => o.id)).toEqual(expect.arrayContaining([a, b, c]));
  });

  it("follows a corrected address, and takes the mistyped one off the list", async () => {
    const id = await buy("typo@guest.example");
    await act("orders.updateContact", { orderId: id, email: "typo2@guest.example" });
    await act("orders.updateContact", { orderId: id, email: "right@guest.example" });
    expect(await people("typo@guest.example")).toHaveLength(0);
    expect(await people("typo2@guest.example")).toHaveLength(0);
    expect(await people("right@guest.example")).toHaveLength(1);
  });

  it("keeps the old address when it is on another order, or the merchant wrote on it", async () => {
    const one = await buy("two@guest.example");
    await buy("two@guest.example");
    await act("orders.updateContact", { orderId: one, email: "moved@guest.example" });
    expect(await people("two@guest.example")).toHaveLength(1);

    const noted = await buy("noted@guest.example");
    await sql`update customers set note = 'Called on Monday' where site_id = ${siteId} and email = 'noted@guest.example'`;
    await act("orders.updateContact", { orderId: noted, email: "moved@guest.example" });
    expect(await people("noted@guest.example")).toHaveLength(1);
  });

  it("does not lose a guest's orders when the merchant changes the customer's address", async () => {
    await buy("before@guest.example");
    const [before] = await people("before@guest.example");
    await act("customers.update", { customerId: before.id, email: "after@guest.example" });
    const [left] = await people("before@guest.example");
    expect((await ordersByCustomer([left.id])).get(left.id)?.ordersCount).toBe(1);
    expect((await people("after@guest.example"))[0].id).toBe(before.id);
  });

  it("lists past guests when the migration runs, except from before somebody was erased", async () => {
    const statement = readFileSync("drizzle/0080_guest_customers_link_indexes.sql", "utf8").split("--> statement-breakpoint").pop()!;
    await order({ email: "Past@guest.example", at: "2026-03-02T00:00:00Z" });
    await order({ email: "past@guest.example", at: "2026-02-01T00:00:00Z" });
    await order({ email: "never-paid@guest.example", status: "failed" });
    const known = await person({ email: "known@guest.example", note: "kept" });
    await order({ email: "known@guest.example" });
    const old = await createTestStore(cleanup, "guests-erased");
    await sql`insert into action_invocations (id, action_id, actor_type, org_id, risk_tier, input, ok) values (${`inv_guest_${Date.now()}`}, 'customers.delete', 'user', ${old.orgId}, 'high', '{}', true)`;
    const mine = siteId;
    siteId = old.site.id;
    await order({ email: "erased@guest.example", at: "2026-03-01T00:00:00Z" });
    await order({ email: "since@guest.example", at: "2099-01-01T00:00:00Z" });
    siteId = mine;

    await sql.unsafe(statement);
    await sql.unsafe(statement);
    const past = await people("past@guest.example");
    expect(past).toHaveLength(1);
    expect(new Date(past[0].created_at).toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(await people("never-paid@guest.example")).toHaveLength(0);
    expect((await people("known@guest.example")).map((p) => [p.id, p.note])).toEqual([[known, "kept"]]);
    expect((await sql`select email from customers where site_id = ${old.site.id}`).map((c) => c.email)).toEqual(["since@guest.example"]);
    await sql`delete from action_invocations where org_id = ${old.orgId}`;
  });

  it("takes a guest off the list when they are erased", async () => {
    const id = await buy("gone@guest.example");
    await sql`update order_lines set quantity_fulfilled = quantity where order_id = ${id}`;
    await act("customers.eraseByOrder", { orderId: id });
    expect(await people("gone@guest.example")).toHaveLength(0);
    expect((await sql`select email from orders where id = ${id}`)[0].email).toBeNull();
  });
});
