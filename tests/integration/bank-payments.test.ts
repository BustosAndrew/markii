import { createHash, createHmac, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import { sweepLostPayments } from "@/lib/commerce/lost-payments";
import { keepForPendingPayment, tellAboutPendingPayments } from "@/lib/commerce/pending-payments";
import { sweepExpiredReservations } from "@/lib/commerce/reservations";
import type { sendMerchantMail, sendPlatformMail } from "@/lib/email";
import type { IntentStatus } from "@/lib/payments/stripe-charges";
import { Cleanup, Client, createTestStore, sql, trackCart } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Bank payments that take days (D169). Stripe's answer is a stand-in; the checkout,
 * its hold and its order are real. The last block pays with Stripe's own test bank
 * accounts, which take about 15 seconds instead of days:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm test:integration tests/integration/bank-payments.test.ts
 */

const ACCOUNT = `acct_bank_${Date.now()}`;
const DAY = 86_400_000;
const cleanup = new Cleanup();
const client = new Client();
const intents: string[] = [];
const eventIds: string[] = [];
let slug: string;
let siteId: number;
let orgId: string;
let productId: number;
let variantId: number;
let token: string;
let shopper: { to: string; subject: string; html: string; template: string }[] = [];
let merchant: { to: string | string[]; subject: string; text?: string }[] = [];
let n = 0;

const at = (path: string) => `/_sites/${slug}/api${path}`;
const send = {
  sendShopper: (async (_org: string, m: (typeof shopper)[number]) => (shopper.push(m), { sent: true, provider: "ses", id: "x" })) as unknown as typeof sendMerchantMail,
  sendMerchant: (async (m: (typeof merchant)[number]) => (merchant.push(m), { sent: true, provider: "resend", id: "y" })) as unknown as typeof sendPlatformMail,
};
const answer = (status: string): IntentStatus => ({ ok: true, status, amountMinor: 2000, currency: "USD", paid: status === "succeeded" });
/** Stripe's answer for one payment. Any other checkout these tests left behind is simply not paid. */
async function sweep(intent: string, status: string, now = new Date()) {
  let asked = 0;
  const read = async (_account: string, id: string) => (id === intent ? (asked++, answer(status)) : answer("requires_payment_method"));
  return { ...(await sweepLostPayments(now, { onlyOrgId: orgId, read })), asked };
}
const tell = (now = new Date()) => tellAboutPendingPayments(now, { onlyOrgId: orgId, ...send });
const later = (ms: number) => new Date(Date.now() + ms);

const buy = async () => {
  const c = await client.post(at("/cart"), { productId, variantId, quantity: 1 });
  await trackCart(cleanup, c.json.token);
  const s = await client.post(at("/checkout/session"), { cartToken: c.json.token, rail: "x402", email: "shopper@example.com" });
  if (s.json.id) cleanup.checkoutSessionIds.push(s.json.id);
  return { status: s.status, id: s.json.id as string, cart: c.json.token as string };
};
/** Opened for real, then handed to card, as if its shopper had just finished on their bank's page. */
async function paidByBank() {
  const { id, cart, status } = await buy();
  expect(status).toBe(201);
  const intent = `pi_bank_${Date.now()}_${n++}`;
  intents.push(intent);
  await sql`update checkout_sessions set provider = 'stripe', payment_reference = ${intent}, stripe_account_id = ${ACCOUNT} where id = ${id}`;
  return {
    id,
    cart,
    intent,
    row: async () => (await sql`select * from checkout_sessions where id = ${id}`)[0],
    holds: async () => (await sql`select status, expires_at from inventory_reservations where checkout_session_id = ${id}`).map((h) => h.status),
    orders: async () => sql`select * from orders where payment_reference = ${intent}`,
  };
}

beforeAll(async () => {
  const store = await createTestStore(cleanup, "bank-payments");
  ({ slug, orgId } = store);
  siteId = store.site.id;
  productId = store.products[0].id;
  const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Shelf', true) returning id`;
  cleanup.locationIds.push(loc.id);
  await sql`insert into integrations (id, org_id, provider, status, config)
    values (${`int_bank_${Date.now()}`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: ACCOUNT })})`;
  token = `mk_live_${randomBytes(24).toString("base64url")}`;
  await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix, store_ids)
    values (${`tok_bank_${Date.now()}`}, ${orgId}, 'bank', 'administrator', ${createHash("sha256").update(token).digest("hex")}, ${token.slice(0, 12)}, '"all"'::jsonb)`;
}, 60_000);
/** One left, and nobody else after it. */
beforeEach(async () => {
  [shopper, merchant] = [[], []];
  await sql`update checkout_sessions set payment_pending_at = null, status = 'failed' where site_id = ${siteId} and status <> 'completed'`;
  await sql`delete from rate_limit_counters where key = ${`bank-payment-mail:site:${siteId}`}`;
  const [v] = await sql`insert into variants (product_id, title, option_values, price_minor, requires_shipping, inventory_policy)
    values (${productId}, ${`v${n}`}, ${sql.json({ Test: `v${n++}` })}, 2000, false, 'deny') returning id`;
  variantId = v.id;
  cleanup.variantIds.push(v.id);
  await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
    select ${variantId}, id, 1, 'test seed', 'system' from locations where site_id = ${siteId}`;
});
afterAll(async () => {
  for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
  await sql`delete from usage_records where org_id = ${orgId}`;
  for (const i of intents) await sql`delete from orders where payment_reference = ${i}`;
  await cleanup.run();
});

describe("a payment that is on its way", () => {
  it("keeps the last one until it ends, and is not an order", async () => {
    const c = await paidByBank();
    expect(await keepForPendingPayment(c.id)).toBe(true);
    const row = await c.row();
    expect(row).toMatchObject({ status: "processing" });
    expect(row.expires_at.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    expect(await c.orders()).toHaveLength(0);

    // Its fifteen minutes are long over, and the job that gives expired holds back has run.
    await sweepExpiredReservations(later(3_600_000));
    expect(await c.holds()).toEqual(["held"]);
    expect((await buy()).status).toBe(409);
  });

  it("takes back a hold that had already been given up", async () => {
    const c = await paidByBank();
    await sweepExpiredReservations(later(3_600_000));
    expect(await c.holds()).toEqual(["released"]);
    await keepForPendingPayment(c.id);
    expect(await c.holds()).toEqual(["held"]);
    const [level] = await sql`select sum(committed_delta)::int as committed from inventory_ledger where variant_id = ${variantId}`;
    expect(level.committed).toBe(1);
  });

  it("is asked about every hour, however old it is", async () => {
    const c = await paidByBank();
    await sql`update checkout_sessions set created_at = now() - interval '40 days' where id = ${c.id}`;
    await keepForPendingPayment(c.id);
    expect((await sweep(c.intent, "processing")).asked).toBe(1);
    expect((await sweep(c.intent, "processing")).asked).toBe(0);
    expect((await sweep(c.intent, "processing", later(3_600_000))).asked).toBe(1);
    expect(await c.holds()).toEqual(["held"]);
  });

  it("is told to the shopper and the merchant once, and only when it is taking a while", async () => {
    const c = await paidByBank();
    await keepForPendingPayment(c.id);
    expect((await tell()).told).toBe(0);
    expect(await tell(later(11 * 60_000))).toEqual({ told: 1, problems: [] });
    expect(shopper).toMatchObject([{ to: "shopper@example.com", template: "payment_on_its_way" }]);
    expect(merchant).toHaveLength(1);
    expect(merchant[0].subject).toContain("A bank payment is on its way: $20.00");
    expect((await tell(later(DAY))).told).toBe(0);
  });

  it("is listed for the merchant, and not for anyone else", async () => {
    const c = await paidByBank();
    await keepForPendingPayment(c.id);
    const get = (path: string) => fetch(`${BASE_URL}/api/orders/pending-payments${path}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());
    expect(await get("")).toMatchObject({
      total: 1,
      items: [{ id: c.id, store: { id: siteId }, email: "shopper@example.com", amountMinor: 2000, currency: "USD", items: [{ quantity: 1 }] }],
    });
    expect((await get("?siteId=1")).total).toBe(0);
    await sql`update api_tokens set store_ids = '[1]'::jsonb where org_id = ${orgId}`;
    expect((await get("")).total).toBe(0);
    await sql`update api_tokens set store_ids = '"all"'::jsonb where org_id = ${orgId}`;
  });

  it("keeps the shopper from being erased while their money is moving", async () => {
    const c = await paidByBank();
    await keepForPendingPayment(c.id);
    const [customer] = await sql`insert into customers (site_id, email) values (${siteId}, 'shopper@example.com')
      on conflict do nothing returning id`;
    const id = customer?.id ?? (await sql`select id from customers where site_id = ${siteId} and email = 'shopper@example.com'`)[0].id;
    const erase = invokeAction("customers.delete", { customerId: id }, { actor: { type: "system", id: "test", orgId } });
    await expect(erase).rejects.toMatchObject({ status: 409, details: { reason: "payment_on_its_way" } });
  });
});

describe("how it ends", () => {
  it("makes the order when the money arrives", async () => {
    const c = await paidByBank();
    await keepForPendingPayment(c.id);
    const done = await sweep(c.intent, "succeeded");
    const [order] = await c.orders();
    expect(done.recovered).toEqual([order.id]);
    expect(order.number).toBeGreaterThanOrEqual(1001);
    expect((await c.row()).status).toBe("completed");
    expect(await c.holds()).not.toContain("held");
    expect((await sweep(c.intent, "succeeded", later(DAY))).asked).toBe(0);
    expect(await c.orders()).toHaveLength(1);
  });

  it("puts the item back on sale when the bank says no, and the cart can be paid again", async () => {
    const c = await paidByBank();
    await sql`update carts set expires_at = now() + interval '1 hour' where token = ${c.cart}`;
    await keepForPendingPayment(c.id);
    expect((await sweep(c.intent, "requires_payment_method")).failed).toBe(1);
    expect(await c.row()).toMatchObject({ status: "failed", payment_pending_at: null });
    expect(await c.holds()).toEqual(["released"]);
    const [cart] = await sql`select expires_at from carts where token = ${c.cart}`;
    expect(cart.expires_at.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    expect((await sweep(c.intent, "requires_payment_method", later(3_600_000))).failed).toBe(0);
    expect((await buy()).status).toBe(201);
  });

  it.skipIf(!process.env.STRIPE_CONNECT_WEBHOOK_SECRET)("hears of a cancelled one from Stripe's own event", async () => {
    const c = await paidByBank();
    await keepForPendingPayment(c.id);
    const id = `evt_bank_${Date.now()}`;
    eventIds.push(id);
    const ts = Math.floor(Date.now() / 1000);
    const key = process.env.STRIPE_SECRET_KEY ?? "";
    const livemode = !key.startsWith("sk_test") && !key.startsWith("rk_test");
    const body = JSON.stringify({ id, type: "payment_intent.canceled", created: ts, livemode, account: ACCOUNT, data: { object: { id: c.intent } } });
    const v1 = createHmac("sha256", process.env.STRIPE_CONNECT_WEBHOOK_SECRET!).update(`${ts}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": `t=${ts},v1=${v1}` }, body });
    expect(res.status).toBe(200);
    expect(await c.holds()).toEqual(["released"]);
    expect((await c.row()).status).toBe("failed");
  });
});

const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const REAL = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test") && !!process.env.STRIPE_CONNECT_WEBHOOK_SECRET;

describe.skipIf(!REAL)("a real test bank account", () => {
  const stripe = async (path: string, body?: Record<string, string>) =>
    (
      await fetch(`https://api.stripe.com/v1${path}`, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Bearer ${KEY}`, "Stripe-Version": "2026-07-29.dahlia" },
        body: body ? new URLSearchParams(body) : undefined,
      })
    ).json();

  async function deliver(type: string, intent: string, account: string) {
    const id = `evt_bank_${Date.now()}_${n++}`;
    eventIds.push(id);
    const ts = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id, type, created: ts, livemode: false, account, data: { object: await stripe(`/payment_intents/${intent}`) } });
    const v1 = createHmac("sha256", process.env.STRIPE_CONNECT_WEBHOOK_SECRET!).update(`${ts}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": `t=${ts},v1=${v1}` }, body });
    expect(res.status, await res.clone().text()).toBe(200);
  }

  it.each([
    ["pm_usBankAccount_success", "succeeded"],
    ["pm_usBankAccount_insufficientFunds", "requires_payment_method"],
  ])("%s keeps its item until Stripe says %s", async (bank, end) => {
    const account = (await stripe("/account")).id as string;
    const c = await paidByBank();
    const made = await stripe("/payment_intents", { amount: "2000", currency: "usd", "payment_method_types[]": "us_bank_account" });
    intents.push(made.id);
    await sql`update integrations set config = ${sql.json({ accountId: account })} where org_id = ${orgId}`;
    await sql`update checkout_sessions set payment_reference = ${made.id}, stripe_account_id = ${account} where id = ${c.id}`;
    const accepted = await stripe(`/payment_intents/${made.id}/confirm`, {
      payment_method: bank,
      return_url: "https://markii.shop",
      "mandate_data[customer_acceptance][type]": "online",
      "mandate_data[customer_acceptance][online][ip_address]": "203.0.113.5",
      "mandate_data[customer_acceptance][online][user_agent]": "test",
    });
    expect(accepted.status, JSON.stringify(accepted.error)).toBe("processing");

    // What the shopper's own page asks as soon as they come back from paying.
    const asked = await client.post(at(`/checkout/session/${c.id}/complete`), { paymentReference: made.id });
    expect(asked.status, JSON.stringify(asked.json)).toBe(409);
    expect(asked.json.error.details).toMatchObject({ paymentStatus: "processing" });
    expect((await c.row()).payment_pending_at).not.toBeNull();
    // An event about an earlier attempt must not end the one the bank accepted.
    await deliver("payment_intent.payment_failed", made.id, account);
    expect(await c.holds()).toEqual(["held"]);

    await expect.poll(async () => (await stripe(`/payment_intents/${made.id}`)).status, { timeout: 60_000, interval: 2_000 }).toBe(end);
    const orders = () => sql`select number from orders where payment_reference = ${made.id}`;
    if (end === "succeeded") {
      expect((await sweepLostPayments(later(3_600_000), { onlyOrgId: orgId })).recovered).toHaveLength(1);
      expect(await orders()).toHaveLength(1);
    } else {
      await deliver("payment_intent.payment_failed", made.id, account);
      expect(await c.row()).toMatchObject({ status: "failed", payment_pending_at: null });
      expect(await c.holds()).toEqual(["released"]);
      expect(await orders()).toHaveLength(0);
    }
  }, 90_000);
});
