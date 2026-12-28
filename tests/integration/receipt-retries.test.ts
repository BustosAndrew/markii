import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { sendMerchantMail, sendPlatformMail } from "@/lib/email";
import { retryReceipts } from "@/lib/email/receipt-retries";
import { recordReturned } from "@/lib/email/undelivered";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Order emails that never left, sent again (D85). Both kinds of mail are stand-ins,
 * so nothing is sent, and the sweep is limited to this file's own organization.
 */

const cleanup = new Cleanup();
const HOUR = 3_600_000;
let siteId: number;
let orgId: string;
let productId: number;
let works = true;
let shopper: { orderId: number; template: string }[] = [];
let merchant: { subject: string; text: string }[] = [];

/** Writes to the delivery log as the real one does. */
const send = (async (org: string, m: Parameters<typeof sendMerchantMail>[1]) => {
  shopper.push({ orderId: m.orderId!, template: m.template });
  await deliver(m.orderId!, m.template, works ? "sent" : "failed");
  return works ? { sent: true, provider: "ses", id: "x" } : { sent: false, provider: "ses", reason: "SES is down" };
}) as typeof sendMerchantMail;
const tell = (async (m: Parameters<typeof sendPlatformMail>[0]) => {
  merchant.push({ subject: m.subject, text: m.text! });
  return { sent: true, provider: "resend", id: "y" };
}) as typeof sendPlatformMail;

const deliver = (orderId: number, template: string, status: string, hoursAgo = 0) =>
  sql`insert into email_deliveries (org_id, template, to_email, subject, provider, status, reason, provider_message_id, order_id, created_at)
    values (${orgId}, ${template}, 'buyer@example.com', 's', 'ses', ${status}, ${status === "sent" ? null : "SES is down"}, ${randomUUID()}, ${orderId},
      ${new Date(Date.now() - hoursAgo * HOUR)})`;
async function order(hoursAgo: number, over: { email?: string | null; status?: string; financial?: string } = {}) {
  const [row] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, financial_status, email, created_at)
    values (${siteId}, ${over.status ?? "success"}, 1400, 'USD', 'stripe', ${over.financial ?? "paid"},
      ${over.email === undefined ? "buyer@example.com" : over.email}, ${new Date(Date.now() - hoursAgo * HOUR)}) returning id`;
  return row.id as number;
}
/** `later` moves the clock on, past the claim an earlier run took. */
const run = (later = 0) => retryReceipts(new Date(Date.now() + later * HOUR), { onlyOrgId: orgId, send, tell });
const notes = (id: number) => sql`select type, message from order_events where order_id = ${id} order by id`;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "receipt-retries");
  siteId = store.site.id;
  orgId = store.orgId;
  productId = store.products[0].id;
}, 60_000);
beforeEach(async () => {
  [shopper, merchant, works] = [[], [], true];
  await sql`delete from email_deliveries where org_id = ${orgId}`;
  await sql`delete from orders where site_id = ${siteId}`;
  await sql`delete from rate_limit_counters where key like 'receipt-%' or key like 'undelivered-%'`;
  await sql`update organizations set suspended_at = null where id = ${orgId}`;
});
afterAll(async () => {
  await sql`delete from email_deliveries where org_id = ${orgId}`;
  await sql`delete from orders where site_id = ${siteId}`;
  await cleanup.run();
});

describe("order emails that did not go out", () => {
  it("sends one that failed and one that was never tried, once", async () => {
    const [failed, never] = [await order(1), await order(2)];
    await deliver(failed, "order_confirmation", "failed", 1);
    expect(await run()).toMatchObject({ due: 2, sent: 2, failed: 0, told: 0, problems: [] });
    expect(shopper.map((s) => s.orderId).sort()).toEqual([failed, never].sort());
    expect((await notes(failed)).map((e) => e.type)).toEqual(["email_sent"]);
    expect((await run(1)).due).toBe(0);
  });

  it("leaves alone what it must not send", async () => {
    for (const status of ["sent", "bounced", "complained", "suppressed", "not_configured"]) {
      await deliver(await order(1), "order_confirmation", status, 1);
    }
    const resentByHand = await order(2);
    await deliver(resentByHand, "order_confirmation", "sent", 2);
    await deliver(resentByHand, "order_confirmation", "failed", 1);
    const imported = await order(2);
    await sql`insert into order_events (order_id, type, message, data, actor_type)
      values (${imported}, 'email_sent', 'Sent', ${sql.json({ template: "order_confirmation" })}, 'system')`;
    await order(0.1); // Checkout may still be sending it.
    await order(80); // Too old.
    await order(1, { email: null });
    await order(1, { status: "pending" });
    await order(1, { financial: "refunded" });
    expect(await run()).toMatchObject({ due: 0, sent: 0 });
    expect(shopper).toEqual([]);
  });

  it("waits longer after each failure, and does not crowd the order's timeline", async () => {
    works = false;
    const id = await order(2);
    await deliver(id, "order_confirmation", "failed", 1.5);
    // Tried at half an hour old, so due from one hour.
    expect(await run()).toMatchObject({ due: 1, failed: 1 });
    // Tried at two hours old, so not due at three, and due at four.
    expect((await run(1)).due).toBe(0);
    expect((await run(2.1)).due).toBe(1);
    expect((await notes(id)).filter((e) => e.type === "email_failed")).toHaveLength(0);
  });

  it("lets only one of two runs at once send it", async () => {
    await order(1);
    // The first is stopped in the middle of sending while the second runs from start to end.
    let reached!: () => void;
    let release!: () => void;
    const sending = new Promise<void>((done) => (reached = done));
    const held = new Promise<void>((done) => (release = done));
    const slow = (async (...args: Parameters<typeof sendMerchantMail>) => {
      reached();
      await held;
      return send(...args);
    }) as typeof sendMerchantMail;
    const first = retryReceipts(new Date(), { onlyOrgId: orgId, send: slow, tell });
    await sending;
    expect(await run()).toMatchObject({ due: 1, sent: 0 });
    release();
    expect((await first).sent).toBe(1);
    expect(shopper).toHaveLength(1);
  });

  it("sends the download links alone when only they are missing, and never once withdrawn", async () => {
    const id = await order(1);
    await deliver(id, "order_confirmation", "sent", 1);
    const key = `KEY-${randomUUID()}`;
    await sql`insert into licence_keys (org_id, product_id, key, order_id, assigned_at)
      values (${orgId}, ${productId}, ${key}, ${id}, ${new Date(Date.now() - HOUR)})`;
    expect(await run()).toMatchObject({ sent: 1 });
    expect(shopper).toEqual([{ orderId: id, template: "digital_delivery" }]);

    // Given a key it was owed an hour ago (D97), long after the order: counted from then, and once.
    const owedOne = await order(200);
    await sql`update licence_keys set order_id = ${owedOne} where key = ${key}`;
    await deliver(owedOne, "licence_keys", "failed", 1);
    expect(await run()).toMatchObject({ due: 1, sent: 1 });
    expect(shopper.at(-1)).toEqual({ orderId: owedOne, template: "licence_keys" });
    expect((await run(1)).due).toBe(0);
    await sql`delete from licence_keys where key = ${key}`;
  });

  it("stops when the provider is down, and tells the merchant once after four hours", async () => {
    works = false;
    const ids = [];
    for (let i = 0; i < 7; i++) ids.push(await order(5));
    const recent = await order(1);
    const first = await run();
    expect(first.failed).toBe(5);
    expect(first.told).toBe(1);
    expect(first.problems.join()).toMatch(/failed in a row.*7 order emails not sent after 4 hours/s);
    expect(merchant).toHaveLength(1);
    expect(merchant[0].subject).toMatch(/^7 customers have not had their order emails: Test Store/);
    for (const id of ids) expect(merchant[0].text).toMatch(new RegExp(`Order #\\d+: receipt: \\S+/orders/${id}\\s`));
    expect(merchant[0].text).not.toMatch(new RegExp(`/orders/${recent}\\s`));
    await run(1);
    expect(merchant).toHaveLength(1);
  });

  it("waits while the store is over its daily limit, and says so", async () => {
    const id = await order(5);
    await deliver(id, "order_confirmation", "capped", 5);
    for (let i = 0; i < 100; i++) await deliver(await order(100), "order_confirmation", "sent", 6);
    expect(await run()).toMatchObject({ due: 1, sent: 0, failed: 0, told: 1 });
    expect(merchant[0].text).toContain("reached the number of emails it can send in a day");
    // The day's emails have aged out.
    expect((await run(20)).sent).toBe(1);
  });

  it("sends nothing for a suspended account", async () => {
    await order(5);
    await sql`update organizations set suspended_at = now() where id = ${orgId}`;
    expect(await run()).toMatchObject({ due: 0, told: 0 });
  });
});

describe("GET /api/cron/receipts", () => {
  it("needs the cron secret", async () => {
    expect((await fetch(`${BASE_URL}/api/cron/receipts`)).status).toBe(401);
    // The search keeps this run out of the job history.
    const ok = await fetch(`${BASE_URL}/api/cron/receipts?test=1`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ failed: 0, problems: [] });
  });
});

describe("order emails that came back (D147)", () => {
  const bounced = async (id: number, template = "order_confirmation") => {
    const [d] = await sql`select provider_message_id from email_deliveries where order_id = ${id} and template = ${template} order by id desc limit 1`;
    await recordReturned(d.provider_message_id, { reason: "bounce", detail: "550 no such user buyer@example.com" });
    return d.provider_message_id as string;
  };

  it("says so on the order once, however often it is delivered", async () => {
    const id = await order(1);
    await deliver(id, "order_confirmation", "sent", 1);
    const message = await bounced(id);
    await recordReturned(message, { reason: "bounce" });
    await recordReturned("unknown", { reason: "bounce" });
    expect((await notes(id)).map((e) => e.type)).toEqual(["email_failed"]);
    expect((await notes(id))[0].message).toBe('"s" did not reach buyer@example.com. Their mail server sent it back.');
    expect((await sql`select status, reason from email_deliveries where order_id = ${id}`)[0]).toEqual({ status: "bounced", reason: "550 no such user buyer@example.com" });
  });

  it("emails the merchant once, with every order in it", async () => {
    const [a, b] = [await order(1), await order(2)];
    for (const t of ["order_confirmation", "digital_delivery"]) {
      await deliver(a, t, "sent", 1);
      await bounced(a, t);
    }
    // Not sent at all, because earlier mail to the same address came back.
    await deliver(b, "order_confirmation", "suppressed", 1);
    expect(await run()).toMatchObject({ told: 1, problems: [] });
    expect(merchant).toHaveLength(1);
    expect(merchant[0].subject).toMatch(/^Your order emails are not reaching 2 customers/);
    for (const id of [a, b]) expect(merchant[0].text).toMatch(new RegExp(`Order #\\d+: \\S+/orders/${id}\\s`));
    expect((await run(1)).told).toBe(0);

    // Another email to the same address is old news. A corrected address that bounces too is not.
    await deliver(a, "shipping_notice", "suppressed");
    expect((await run(2)).told).toBe(0);
    await sql`update orders set email = 'second@example.com' where id = ${a}`;
    expect((await run(3)).told).toBe(0);
    await deliver(a, "order_confirmation", "sent");
    await sql`update email_deliveries set to_email = 'second@example.com' where id = (select max(id) from email_deliveries where order_id = ${a})`;
    await bounced(a);
    expect((await run(4)).told).toBe(1);
    expect(merchant[1].subject).toMatch(/not reaching a customer/);
  });

  it("stays quiet when there is nothing left to put right", async () => {
    const fixed = await order(3);
    await deliver(fixed, "order_confirmation", "bounced", 3);
    await deliver(fixed, "order_confirmation", "sent", 1);
    const refunded = await order(1, { financial: "refunded" });
    await deliver(refunded, "order_confirmation", "bounced", 1);
    const spam = await order(1);
    await deliver(spam, "order_confirmation", "complained", 1);
    const old = await order(100);
    await deliver(old, "order_confirmation", "bounced", 80);
    expect((await run()).told).toBe(0);
  });

  it("tries again when the merchant could not be told", async () => {
    const id = await order(1);
    await deliver(id, "order_confirmation", "bounced", 1);
    const down = (async () => ({ sent: false, provider: "resend", reason: "down" })) as unknown as typeof sendPlatformMail;
    const failed = await retryReceipts(new Date(), { onlyOrgId: orgId, send, tell: down });
    expect(failed.told).toBe(0);
    expect(failed.problems).toHaveLength(1);
    expect((await run(1)).told).toBe(1);
  });
});
