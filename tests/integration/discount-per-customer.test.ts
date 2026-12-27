import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { usesBy } from "@/lib/commerce/discounts";
import { db } from "@/lib/db";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * "Once per customer" for shoppers who never sign in (D99). It was only ever
 * checked for a signed-in one, so a guest could use such a code on every paid
 * order.
 */
describe("a discount limited per customer", () => {
  const cleanup = new Cleanup();
  let slug: string;
  let siteId: number;
  let mug: any;

  async function discount(name: string | null, each: number | null) {
    const [d] = await sql`insert into discounts (site_id, code, title, type, currency, percentage_bps, usage_limit_per_customer)
      values (${siteId}, ${name}, ${name ?? "Automatic"}, 'percentage', 'USD', 1000, ${each}) returning id`;
    cleanup.discountIds.push(d.id);
    return d.id as number;
  }

  async function basket(opts: { code?: string } = {}) {
    const shopper = new Client();
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId: mug.id, quantity: 1 });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const token = made.json.token as string;
    await trackCart(cleanup, token);
    const apply = (code: string) => shopper.post(`/_sites/${slug}/api/cart/${token}/discount`, { code });
    if (opts.code) expect((await apply(opts.code)).status).toBe(200);
    const open = async (email?: string) => {
      const r = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: token, rail: "x402", ...(email ? { email } : {}) });
      if (r.json.id) cleanup.checkoutSessionIds.push(r.json.id);
      return r;
    };
    const buy = async (email: string) => {
      const session = await open(email);
      expect(session.status, JSON.stringify(session.json)).toBe(201);
      const paid = await shopper.post(`/_sites/${slug}/api/checkout/session/${session.json.id}/complete`, {
        paymentReference: `0xeach${Date.now().toString(16)}${Math.floor(Math.random() * 1e9).toString(16)}`,
      });
      expect(paid.status, JSON.stringify(paid.json)).toBe(200);
      await trackOrderCascade(cleanup, paid.json.orderId);
      return { orderId: paid.json.orderId as number, session: session.json };
    };
    return {
      apply,
      open,
      buy,
      look: async () => (await shopper.get(`/_sites/${slug}/api/cart/${token}`)).json,
      setEmail: (email: string) => shopper.patch(`/_sites/${slug}/api/cart/${token}`, { email }),
    };
  }

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "per-customer");
    slug = store.slug;
    siteId = store.site.id;
    [mug] = store.products;
    await sql`update sites set new_order_emails = false where id = ${siteId}`;
    await sql`update products set stock = 500, price_cents = 1000 where id = ${mug.id}`;
  }, 60_000);
  afterAll(() => cleanup.run());

  it("holds a guest to it by email address, and shows the new total before charging it", async () => {
    await discount("ONCE", 1);
    expect((await (await basket({ code: "ONCE" })).buy("guest@example.com")).session.totalMinor).toBe(900);

    const again = await basket({ code: "ONCE" });
    expect((await again.look()).totalMinor, "nobody knows who it is yet").toBe(900);
    const refused = await again.open("Guest@Example.com");
    expect(refused.status).toBe(409);
    expect(refused.json.error.message).toMatch(/already used this discount/);

    const cart = await again.look();
    expect(cart.totalMinor).toBe(1000);
    expect(cart.rejectedCodes).toMatchObject([{ code: "ONCE", reason: { code: "customer_limit_reached" } }]);
    expect((await again.buy("guest@example.com")).session, "agreed to at the full price").toMatchObject({ totalMinor: 1000, discountMinor: 0 });

    expect((await (await basket({ code: "ONCE" })).buy("someone-else@example.com")).session.totalMinor).toBe(900);
  });

  it("says so as the code is typed, once the address is known", async () => {
    await discount("ONCETYPED", 1);
    await (await basket({ code: "ONCETYPED" })).buy("typed@example.com");
    const next = await basket();
    await next.setEmail("typed@example.com");
    const r = await next.apply("ONCETYPED");
    expect(r.status).toBe(422);
    expect(r.json.codeResult.reason.code).toBe("customer_limit_reached");
  });

  it("allows as many as the merchant said, and any number without a limit", async () => {
    await discount("TWICE", 2);
    await discount("ALWAYS", null);
    for (const code of ["TWICE", "TWICE", "ALWAYS", "ALWAYS", "ALWAYS"]) {
      expect((await (await basket({ code })).buy("regular@example.com")).session.totalMinor).toBe(900);
    }
    expect((await (await basket({ code: "TWICE" })).open("regular@example.com")).status).toBe(409);
  });

  it("asks for an email address before giving one away", async () => {
    await discount("NEEDSEMAIL", 1);
    const cart = await basket({ code: "NEEDSEMAIL" });
    const r = await cart.open();
    expect(r.status).toBe(409);
    expect(r.json.error.message).toMatch(/email address/);
    expect((await cart.open("given@example.com")).status).toBe(201);
  });

  it("covers a discount nobody types a code for", async () => {
    const id = await discount(null, 1);
    try {
      await (await basket()).buy("auto@example.com");
      const again = await basket();
      expect((await again.look()).totalMinor).toBe(900);
      expect((await again.open("auto@example.com")).status).toBe(409);
      expect((await again.open("auto@example.com")).json.totalMinor).toBe(1000);
    } finally {
      await sql`update discounts set enabled = false where id = ${id}`;
    }
  });

  it("knows one person by their account or their address, whichever they used", async () => {
    const id = await discount("ONEPERSON", 1);
    const d = { id, siteId };
    const { orderId } = await (await basket({ code: "ONEPERSON" })).buy("joined@example.com");
    const [member] = await sql`insert into customers (site_id, email) values (${siteId}, 'joined@example.com')
      on conflict (site_id, email) do update set updated_at = now() returning id`;
    const [other] = await sql`insert into customers (site_id, email) values (${siteId}, 'other@example.com') returning id`;

    expect(await usesBy(db, d, { customerId: member.id, email: null }), "a guest who joined afterwards").toBe(1);
    expect(await usesBy(db, d, { customerId: other.id, email: null })).toBe(0);
    expect(await usesBy(db, d, { customerId: null, email: null })).toBe(0);

    // Used while signed in, sent to another address.
    await sql`update discount_redemptions set customer_id = ${member.id} where order_id = ${orderId}`;
    await sql`update orders set email = 'gift@example.com' where id = ${orderId}`;
    expect(await usesBy(db, d, { customerId: null, email: "Joined@example.com" }), "a member who is signed out").toBe(1);
    expect(await usesBy(db, d, { customerId: null, email: "gift@example.com" })).toBe(1);
    expect(await usesBy(db, d, { customerId: other.id, email: "other@example.com" })).toBe(0);
  });
});
