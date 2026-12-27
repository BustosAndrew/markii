import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { callOffOtherUses } from "@/lib/commerce/discount-holds";
import { carts, db, sites } from "@/lib/db";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";

/**
 * One shopper with several checkouts open on one "once per customer" discount
 * (D99). Each used to be payable, so the code worked in all of them.
 *
 * Real test-mode Stripe, on the platform's own test account. Opt-in, and refuses
 * a live key:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 \
 *     vitest run --project integration discount-holds
 */
const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const STRIPE_ON = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test");

describe.skipIf(!STRIPE_ON)("several checkouts on one limited discount", () => {
  const cleanup = new Cleanup();
  const stripeCustomers: string[] = [];
  let slug: string;
  let siteId: number;
  let mug: number;
  let club: number;

  async function stripe(path: string, body?: Record<string, string>, method = body ? "POST" : "GET") {
    const res = await fetch(`https://api.stripe.com/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${KEY}`, "Stripe-Version": "2026-07-29.dahlia" },
      body: body ? new URLSearchParams(body) : undefined,
    });
    return res.json();
  }
  const statusOf = async (intent: string) => (await stripe(`/payment_intents/${intent}`)).status as string;
  const pay = (intent: string) => stripe(`/payment_intents/${intent}/confirm`, { payment_method: "pm_card_visa", return_url: "https://markii.shop" });

  async function discount(code: string, each: number | null, total: number | null = null) {
    const [d] = await sql`insert into discounts (site_id, code, title, type, currency, percentage_bps, usage_limit_per_customer, usage_limit, renewing_memberships)
      values (${siteId}, ${code}, ${code}, 'percentage', 'USD', 1000, ${each}, ${total}, 'first') returning id`;
    cleanup.discountIds.push(d.id);
    return code;
  }

  async function basket(code: string, opts: { productId?: number; customerId?: number } = {}) {
    const shopper = new Client();
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId: opts.productId ?? mug, quantity: 1 });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const token = made.json.token as string;
    await trackCart(cleanup, token);
    if (opts.customerId) await sql`update carts set customer_id = ${opts.customerId} where token = ${token}`;
    const applied = await shopper.post(`/_sites/${slug}/api/cart/${token}/discount`, { code });
    expect(applied.json.codeResult.applied, JSON.stringify(applied.json.codeResult)).toBe(true);
    const open = async (email: string) => {
      const r = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: token, rail: "stripe", email });
      if (r.json.id) cleanup.checkoutSessionIds.push(r.json.id);
      return { status: r.status, json: r.json, id: r.json.id as string, intent: r.json.payment?.paymentIntentId as string };
    };
    const complete = async (c: { id: string; intent: string }) => {
      const r = await shopper.post(`/_sites/${slug}/api/checkout/session/${c.id}/complete`, { paymentReference: c.intent });
      if (r.json.orderId) await trackOrderCascade(cleanup, r.json.orderId);
      return r;
    };
    return { token, open, complete, subscribe: () => shopper.post(`/_sites/${slug}/api/checkout/subscription`, { cartToken: token }) };
  }

  beforeAll(async () => {
    const account = (await stripe("/account")).id;
    const store = await createTestStore(cleanup, "discount-holds");
    slug = store.slug;
    siteId = store.site.id;
    mug = store.products[0].id;
    club = store.products[2].id;
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Club', 'club') returning id`;
    await sql`update products set grants_tier_id = ${tier.id}, grants_renewal_interval = 'month' where id = ${club}`;
    await sql`update products set stock = 500, price_cents = 2000 where site_id = ${siteId}`;
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: true })}, new_order_emails = false where id = ${siteId}`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_holds_${Date.now()}`}, ${store.orgId}, 'stripe', 'connected', ${sql.json({ accountId: account, chargesEnabled: "true" })})`;
  }, 60_000);
  afterAll(async () => {
    for (const id of stripeCustomers) await stripe(`/customers/${id}`, undefined, "DELETE");
    await cleanup.run();
  });

  it("lets only the newest be paid, and gives back what the older one held", async () => {
    const code = await discount("NEWEST", 1);
    const [first, second, stranger] = [await basket(code), await basket(code), await basket(code)];
    const other = await stranger.open("holds-other@example.com");
    const a = await first.open("holds-1@example.com");
    expect(a.json.discountMinor).toBe(200);
    const b = await second.open("Holds-1@example.com");
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    expect(b.json.discountMinor).toBe(200);

    expect(await statusOf(a.intent)).toBe("canceled");
    expect((await pay(a.intent)).error).toBeTruthy();
    expect((await first.complete(a)).status).toBe(409);
    expect((await sql`select status from checkout_sessions where id = ${a.id}`)[0].status).toBe("expired");
    expect(await statusOf(other.intent), "someone else's").toBe("requires_payment_method");

    expect((await pay(b.intent)).status).toBe("succeeded");
    expect((await second.complete(b)).status).toBe(200);

    const again = await first.open("holds-1@example.com");
    expect(again.json, "used now, so at the full price").toMatchObject({ discountMinor: 0, totalMinor: 2000 });
  });

  it("calls off one that ran out, whose payment could still be made", async () => {
    const code = await discount("RANOUT", 1);
    const [first, second] = [await basket(code), await basket(code)];
    const a = await first.open("holds-2@example.com");
    await sql`update checkout_sessions set status = 'expired', expires_at = now() - interval '1 hour' where id = ${a.id}`;
    expect((await second.open("holds-2@example.com")).status).toBe(201);
    expect(await statusOf(a.intent)).toBe("canceled");
  });

  it("refuses while an older one has been paid and its order is still on the way", async () => {
    const code = await discount("PAIDFIRST", 1);
    const [first, second] = [await basket(code), await basket(code)];
    const a = await first.open("holds-3@example.com");
    expect((await pay(a.intent)).status).toBe("succeeded");
    const b = await second.open("holds-3@example.com");
    expect(b.status).toBe(409);
    expect(b.json.error.message).toMatch(/payment under way with this discount/);
    expect((await first.complete(a)).status).toBe(200);
    expect((await second.open("holds-3@example.com")).json).toMatchObject({ discountMinor: 0 });
  });

  it("calls off no more than it needs to", async () => {
    const code = await discount("TWOEACH", 2);
    const opened = [];
    for (let i = 0; i < 3; i++) opened.push(await (await basket(code)).open("holds-4@example.com"));
    expect(await Promise.all(opened.map((c) => statusOf(c.intent)))).toEqual(["canceled", "requires_payment_method", "requires_payment_method"]);
  });

  it("leaves one that can be paid when several open at the same moment", async () => {
    for (let round = 0; round < 3; round++) {
      const code = await discount(`ATONCE${round}`, 1);
      const carts = await Promise.all([1, 2, 3, 4].map(() => basket(code)));
      const all = await Promise.all(carts.map((c) => c.open(`holds-race-${round}@example.com`)));
      expect(all.map((r) => r.status).filter((s) => s !== 201 && s !== 409)).toEqual([]);
      const opened = all.filter((r) => r.status === 201);
      const payable = (await Promise.all(opened.map((c) => statusOf(c.intent)))).filter((s) => s !== "canceled");
      expect(payable).toHaveLength(1);
    }
  });

  it("counts a membership waiting for its first payment, both ways round", async () => {
    const email = `holds-member-${Date.now()}@markii.shop`;
    const onStripe = await stripe("/customers", { email });
    stripeCustomers.push(onStripe.id);
    const [member] = await sql`insert into customers (site_id, email, stripe_customer_id) values (${siteId}, ${email}, ${onStripe.id}) returning id`;
    const code = await discount("MEMBER", 1);

    const joining = await basket(code, { productId: club, customerId: member.id });
    const sub = await joining.subscribe();
    expect(sub.status, JSON.stringify(sub.json)).toBe(201);
    const a = await (await basket(code)).open(email);
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    expect((await stripe(`/subscriptions/${sub.json.subscriptionId}`)).status).toMatch(/canceled|incomplete_expired/);

    const rejoin = await joining.subscribe();
    expect(rejoin.status, JSON.stringify(rejoin.json)).toBe(201);
    expect(await statusOf(a.intent)).toBe("canceled");
    // Pressing it again carries on with the same one, and does not end it.
    expect((await joining.subscribe()).json.subscriptionId).toBe(rejoin.json.subscriptionId);
  });

  /** A total limit, whoever is buying (D109). */
  const runOut = (id: string) => sql`update checkout_sessions set status = 'expired', expires_at = now() - interval '1 hour' where id = ${id}`;

  it("gives the last use to the next shopper once an abandoned payment is called off", async () => {
    const code = await discount("LASTONE", null, 1);
    const carts = [await basket(code), await basket(code)];
    const a = await carts[0].open("total-1@example.com");
    expect(a.json.discountMinor).toBe(200);
    await runOut(a.id);
    const b = await carts[1].open("total-2@example.com");
    expect(b.json, JSON.stringify(b.json)).toMatchObject({ discountMinor: 200 });
    expect(await statusOf(a.intent)).toBe("canceled");
  });

  it("does not give it out while one that ran out has been paid after all", async () => {
    const code = await discount("PAIDLATE", null, 1);
    const [first, second] = [await basket(code), await basket(code)];
    const a = await first.open("total-3@example.com");
    await runOut(a.id);
    expect((await pay(a.intent)).status).toBe("succeeded");
    const b = await second.open("total-4@example.com");
    expect(b.status).toBe(409);
    expect(b.json.error.message).toMatch(/last uses of this discount/);
    expect((await first.complete(a)).status).toBe(200);
    expect((await second.open("total-4@example.com")).json).toMatchObject({ discountMinor: 0 });
  });

  it("moves with one shopper from one device to another", async () => {
    const code = await discount("MYLAST", null, 1);
    const [phone, laptop] = [await basket(code), await basket(code)];
    const a = await phone.open("total-5@example.com");
    const b = await laptop.open("total-5@example.com");
    expect(b.json, JSON.stringify(b.json)).toMatchObject({ discountMinor: 200 });
    expect(await statusOf(a.intent)).toBe("canceled");
  });

  it("holds one for a membership waiting for its first payment, for as long as a checkout", async () => {
    const email = `holds-total-${Date.now()}@markii.shop`;
    const onStripe = await stripe("/customers", { email });
    stripeCustomers.push(onStripe.id);
    const [member] = await sql`insert into customers (site_id, email, stripe_customer_id) values (${siteId}, ${email}, ${onStripe.id}) returning id`;
    const code = await discount("CLUBLAST", null, 1);
    const sub = await (await basket(code, { productId: club, customerId: member.id })).subscribe();
    expect(sub.status, JSON.stringify(sub.json)).toBe(201);
    const statusNow = async () => (await stripe(`/subscriptions/${sub.json.subscriptionId}`)).status as string;

    const other = await basket(code);
    const refused = await other.open("total-6@example.com");
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);
    expect(await statusNow()).toBe("incomplete");

    // Twenty minutes on. Stripe's own date cannot be moved, so this side's is.
    const [d] = await sql`select id from discounts where site_id = ${siteId} and code = ${code}`;
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
    const [cart] = await db.select().from(carts).where(eq(carts.token, other.token));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 20 * 60_000 });
    try {
      expect((await callOffOtherUses(site, cart, [d.id])).memberships.get(d.id)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
    expect(await statusNow()).toMatch(/canceled|incomplete_expired/);
    expect((await other.open("total-6@example.com")).json).toMatchObject({ discountMinor: 200 });
  });
});
