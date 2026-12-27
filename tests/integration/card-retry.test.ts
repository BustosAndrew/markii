import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A card that is declined, and a shopper who is slow (D96). Both are charged by
 * Stripe in the end, and both used to be told their checkout had failed.
 *
 * Real test-mode Stripe, on the platform's own test account, paid with Stripe's
 * test cards. The server needs the same test keys and webhook secret. Opt-in,
 * and refuses a live key:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 \
 *     vitest run --project integration card-retry
 */
const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const STRIPE_ON = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test") && SECRET !== "";

describe.skipIf(!STRIPE_ON)("paying by card after something went wrong", () => {
  const shopper = new Client();
  const cleanup = new Cleanup();
  const events: string[] = [];
  let account: string;
  let slug: string;
  let productId: number;

  async function stripe(path: string, body?: Record<string, string>) {
    const res = await fetch(`https://api.stripe.com/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${KEY}`, "Stripe-Version": "2026-07-29.dahlia" },
      body: body ? new URLSearchParams(body) : undefined,
    });
    return res.json();
  }

  const pay = (intent: string, card: "pm_card_visa" | "pm_card_visa_chargeDeclined") =>
    stripe(`/payment_intents/${intent}/confirm`, { payment_method: card, return_url: "https://markii.shop" });

  async function open() {
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId, quantity: 1 });
    await trackCart(cleanup, made.json.token);
    const res = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: made.json.token, rail: "stripe", email: "retry@example.com" });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    cleanup.checkoutSessionIds.push(res.json.id);
    const intent = res.json.payment.paymentIntentId as string;
    return {
      id: res.json.id as string,
      intent,
      complete: () => shopper.post(`/_sites/${slug}/api/checkout/session/${res.json.id}/complete`, { paymentReference: intent }),
      status: async () => (await sql`select status from checkout_sessions where id = ${res.json.id}`)[0].status as string,
    };
  }

  /** Stripe's own event for the payment, signed as Stripe signs it. */
  async function deliver(type: string, intent: string) {
    const id = `evt_retry_${Date.now()}_${events.length}`;
    events.push(id);
    const t = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id, type, created: t, livemode: false, account, data: { object: await stripe(`/payment_intents/${intent}`) } });
    const v1 = createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body,
    });
    expect(res.status, await res.clone().text()).toBe(200);
  }

  beforeAll(async () => {
    account = (await stripe("/account")).id;
    const store = await createTestStore(cleanup, "card-retry");
    slug = store.slug;
    productId = store.products[0].id;
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: true })}, new_order_emails = false where id = ${store.site.id}`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_retry_${Date.now()}`}, ${store.orgId}, 'stripe', 'connected', ${sql.json({ accountId: account, chargesEnabled: "true" })})`;
  }, 60_000);

  afterAll(async () => {
    for (const id of events) await sql`delete from stripe_webhook_events where id = ${id}`;
    await cleanup.run();
  });

  /** Stripe's own sentence, in English, used to reach the shopper (D143). */
  it("says a total is too small for a card in Markii's own words, and holds nothing", async () => {
    const [cheap] = await sql`insert into products (site_id, name, slug, price_cents, currency, stock, enabled)
      select site_id, 'Sticker', 'sticker', 20, 'USD', 5, true from products where id = ${productId} returning id, site_id`;
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId: cheap.id, quantity: 1 });
    await trackCart(cleanup, made.json.token);
    const res = await shopper.post(`/_sites/${slug}/api/checkout/session`, { cartToken: made.json.token, rail: "stripe", email: "small@example.com" });
    expect(res.status, JSON.stringify(res.json)).toBe(409);
    expect(res.json.error.details).toMatchObject({ reason: "amount_too_small" });
    expect(res.json.error.message).toBe("This total is too small to pay by card. Add something else to your cart.");
    expect(await sql`select 1 from checkout_sessions s join carts c on c.id = s.cart_id where c.token = ${made.json.token}`).toHaveLength(0);
  });

  it("gives the order to a shopper whose second card worked", async () => {
    const c = await open();
    expect((await pay(c.intent, "pm_card_visa_chargeDeclined")).error.code).toBe("card_declined");
    await deliver("payment_intent.payment_failed", c.intent);
    expect(await c.status()).toBe("requires_payment");
    expect((await c.complete()).status).toBe(409);

    expect((await pay(c.intent, "pm_card_visa")).status).toBe("succeeded");
    const done = await c.complete();
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);

    await deliver("payment_intent.succeeded", c.intent);
    expect(await sql`select id from orders where payment_reference = ${c.intent}`).toHaveLength(1);
  });

  it.each(["expired", "failed", "requires_payment"])("gives it to one who paid after the checkout ran out (%s)", async (status) => {
    const c = await open();
    await sql`update checkout_sessions set status = ${status}, expires_at = now() - interval '1 minute' where id = ${c.id}`;
    expect((await pay(c.intent, "pm_card_visa")).status).toBe("succeeded");
    const done = await c.complete();
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
  });

  it("still refuses one that ran out and was never paid", async () => {
    const c = await open();
    await sql`update checkout_sessions set expires_at = now() - interval '1 minute' where id = ${c.id}`;
    const late = await c.complete();
    expect(late.status).toBe(409);
    expect(late.json.error.message).toMatch(/expired/);
    // What the cart page reads to say nothing was charged, rather than "wait" (D101).
    expect(late.json.error.details).toEqual({ paymentStatus: "requires_payment_method" });
    expect(await c.status()).toBe("failed");
  });

  /** Klarna, bank payments and the like: the shopper leaves for another page and comes back (D101). */
  it("says where a payment made on another page stands, before and after", async () => {
    const c = await open();
    const left = await stripe(`/payment_intents/${c.intent}/confirm`, {
      "payment_method_data[type]": "amazon_pay",
      return_url: `${BASE_URL}/cart?checkout=${c.id}`,
    });
    expect(left.status, JSON.stringify(left.error)).toBe("requires_action");
    expect(left.next_action.redirect_to_url.return_url).toContain(`checkout=${c.id}`);

    const early = await c.complete();
    expect(early.status).toBe(409);
    expect(early.json.error.details).toEqual({ paymentStatus: "requires_action" });
    expect(await c.status()).toBe("requires_payment");
  });
});
