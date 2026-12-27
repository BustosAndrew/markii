import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * A discount's total limit (D109). Every checkout open when it ran out could still
 * be paid with it, so ten uses could become thirty. An open checkout now counts as
 * a use until it closes. The card half, which asks Stripe, is in `discount-holds`.
 */
describe("a discount with a limited number of uses", () => {
  const cleanup = new Cleanup();
  let slug: string;
  let siteId: number;
  let mug: number;

  async function discount(name: string | null, total: number, bps = 1000) {
    const [d] = await sql`insert into discounts (site_id, code, title, type, currency, percentage_bps, usage_limit)
      values (${siteId}, ${name}, ${name ?? "Automatic"}, 'percentage', 'USD', ${bps}, ${total}) returning id`;
    cleanup.discountIds.push(d.id);
    return d.id as number;
  }
  const uses = async (id: number) => (await sql`select count(*)::int n from discount_redemptions where discount_id = ${id}`)[0].n as number;

  async function basket(code?: string) {
    const shopper = new Client();
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId: mug, quantity: 1 });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const token = made.json.token as string;
    await trackCart(cleanup, token);
    const apply = (c: string) => shopper.post(`/_sites/${slug}/api/cart/${token}/discount`, { code: c });
    if (code) expect((await apply(code)).status).toBe(200);
    const open = async (email = `${randomUUID().slice(0, 8)}@example.com`) => {
      const r = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: token, rail: "x402", email });
      if (r.json.id) cleanup.checkoutSessionIds.push(r.json.id);
      return r;
    };
    const complete = async (id: string) => {
      const paid = await shopper.post(`/_sites/${slug}/api/checkout/session/${id}/complete`, { paymentReference: `0xtotal${randomUUID().replaceAll("-", "")}` });
      expect(paid.status, JSON.stringify(paid.json)).toBe(200);
      await trackOrderCascade(cleanup, paid.json.orderId);
    };
    return { apply, open, complete, look: async () => (await shopper.get(`/_sites/${slug}/api/cart/${token}`)).json };
  }
  const runOut = (id: string) => sql`update checkout_sessions set expires_at = now() - interval '1 minute' where id = ${id}`;

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "total-limit");
    slug = store.slug;
    siteId = store.site.id;
    mug = store.products[0].id;
    await sql`update sites set new_order_emails = false where id = ${siteId}`;
    await sql`update products set stock = 500, price_cents = 1000 where id = ${mug}`;
  }, 60_000);
  afterAll(() => cleanup.run());

  it("holds the last use for whoever is checking out, and gives it back if they do not pay", async () => {
    const id = await discount("LAST", 1);
    const [first, second, third] = [await basket("LAST"), await basket("LAST"), await basket()];
    const a = await first.open("a@example.com");
    expect(a.json).toMatchObject({ discountMinor: 100, totalMinor: 900 });

    const typed = await third.apply("LAST");
    expect(typed.status).toBe(422);
    expect(typed.json.codeResult.reason).toMatchObject({ code: "usage_limit_held", message: expect.stringMatching(/Try again in a few minutes/) });
    expect(await second.look(), "it had the code first, but not the checkout").toMatchObject({ totalMinor: 1000, rejectedCodes: [{ code: "LAST" }] });
    // Their own cart still shows it, and opening checkout again keeps it.
    expect((await first.look()).totalMinor).toBe(900);
    const again = await first.open("a@example.com");
    expect(again.json).toMatchObject({ discountMinor: 100 });

    await runOut(a.json.id);
    await runOut(again.json.id);
    const b = await second.open("b@example.com");
    expect(b.json, JSON.stringify(b.json)).toMatchObject({ discountMinor: 100 });
    await second.complete(b.json.id);
    expect(await uses(id)).toBe(1);
    expect((await third.apply("LAST")).json.codeResult.reason.code).toBe("usage_limit_reached");
  });

  it("gives out exactly as many as there are when everyone checks out at once", async () => {
    const id = await discount("RUSH", 2);
    const carts = await Promise.all(Array.from({ length: 6 }, () => basket("RUSH")));
    const all = await Promise.all(carts.map((c) => c.open()));
    // Refused, or priced without it: never a third with it.
    expect(all.map((r) => r.status).filter((s) => s !== 201 && s !== 409)).toEqual([]);
    const won = all.flatMap((r, i) => (r.status === 201 && r.json.discountMinor === 100 ? [{ cart: carts[i], id: r.json.id }] : []));
    expect(won).toHaveLength(2);
    for (const w of won) await w.cart.complete(w.id);
    expect(await uses(id)).toBe(2);
  });

  it("never stops a sale over a discount nobody typed", async () => {
    const id = await discount(null, 1);
    try {
      expect((await (await basket()).open()).json.discountMinor).toBe(100);
      const next = await (await basket()).open();
      expect(next.status, JSON.stringify(next.json)).toBe(201);
      expect(next.json).toMatchObject({ discountMinor: 0, totalMinor: 1000 });
    } finally {
      await sql`update discounts set enabled = false where id = ${id}`;
    }
  });

  it("counts a free order against someone else's open checkout", async () => {
    await discount("FREEONE", 1, 10_000);
    const [first, second] = [await basket("FREEONE"), await basket("FREEONE")];
    const placed = await Promise.all([first.open(), second.open()]);
    for (const r of placed) if (r.json.orderId) await trackOrderCascade(cleanup, r.json.orderId);
    expect(placed.filter((r) => r.status === 201 && r.json.totalMinor === 0)).toHaveLength(1);
  });
});
