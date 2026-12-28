import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { sendPlatformMail } from "@/lib/email";
import { recordFailedRefund, recordOutsideRefund } from "@/lib/payments/refund-alerts";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/** Refunds the merchant has to act on (D84). Called directly with a stand-in for the mail, so nothing is sent. */

const cleanup = new Cleanup();
let siteId: number;
let orderId: number;
let number: number;
let intent: string;
let n = 0;
type Mail = Parameters<typeof sendPlatformMail>[0];
let mails: Mail[] = [];
let outcome: Awaited<ReturnType<typeof sendPlatformMail>>;
const send = (async (mail: Mail) => {
  if (outcome.sent) mails.push(mail);
  return outcome;
}) as typeof sendPlatformMail;

const refunded = (amount: number, livemode = true) =>
  recordOutsideRefund({ id: "ch_1", payment_intent: intent, amount_refunded: amount, currency: "usd" }, { livemode }, send);
const events = (type: string) =>
  sql`select message, data from order_events where order_id = ${orderId} and type = ${type} order by id`;

beforeAll(async () => {
  siteId = (await createTestStore(cleanup, "refund-alerts")).site.id;
}, 60_000);
beforeEach(async () => {
  mails = [];
  outcome = { sent: true, provider: "resend", id: "m1" };
  intent = `pi_ra_${Date.now()}_${n++}`;
  [{ id: orderId, number }] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, payment_reference, financial_status)
    values (${siteId}, 'success', 5000, 'USD', 'stripe', ${intent}, 'paid') returning id, number`;
});
afterAll(async () => {
  await sql`delete from orders where site_id = ${siteId}`;
  await cleanup.run();
});

describe("a refund made in Stripe", () => {
  it("is noted and emailed once, however often Stripe says so", async () => {
    await refunded(1250);
    expect((await refunded(1250)).detail).toMatch(/Flagged 1250/);
    const notes = await events("note");
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toMatch(/^\$12\.50 was refunded in Stripe and is not recorded here\./);
    expect(notes[0].data.unrecordedMinor).toBe(1250);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe(`Record a $12.50 refund: order #${number} on Test Store refund-alerts`);
    expect(mails[0].text).toContain(`/dashboard/orders/${orderId}`);
    expect(mails[0].text).not.toContain("test payment");
  });

  it("is told again when more is refunded, for the whole unrecorded amount", async () => {
    await refunded(1250);
    await refunded(2000);
    expect(mails.map((m) => m.subject.split(":")[0])).toEqual(["Record a $12.50 refund", "Record a $20.00 refund"]);
  });

  it("says nothing about a refund made in Markii", async () => {
    await sql`update orders set refunded_minor = 1250 where id = ${orderId}`;
    expect((await refunded(1250)).changed).toBe(false);
    expect(mails).toHaveLength(0);
    expect(await events("note")).toHaveLength(0);
  });

  it("emails on the next delivery when the first email failed, without a second note", async () => {
    outcome = { sent: false, provider: "resend", reason: "down" };
    await expect(refunded(1250)).rejects.toThrow(/was not sent: down/);
    outcome = { sent: true, provider: "resend", id: "m2" };
    await refunded(1250);
    expect(mails).toHaveLength(1);
    expect(await events("note")).toHaveLength(1);
  });

  it("does not make Stripe retry where there is no mail at all, and marks a test payment", async () => {
    outcome = { sent: false, provider: "none", reason: "not configured" };
    await refunded(1250);
    expect(await events("note")).toHaveLength(1);
    outcome = { sent: true, provider: "resend", id: "m3" };
    await refunded(2000, false);
    expect(mails[0].text).toContain("This was a test payment.");
  });
});

describe("a refund that did not reach the customer", () => {
  it("is noted and emailed once, with Stripe's reason in words", async () => {
    const id = `re_ra_${Date.now()}`;
    await sql`insert into refunds (order_id, amount_minor, net_sales_minor, currency, rail, method, processor_reference, actor_type)
      values (${orderId}, 1250, 1250, 'USD', 'stripe', 'processor', ${id}, 'system')`;
    const update = (status: string) => recordFailedRefund({ id, status, failure_reason: "expired_or_canceled_card" }, { livemode: true }, send);
    expect((await update("succeeded")).changed).toBe(false);
    await update("failed");
    await update("failed");
    const notes = await events("note");
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toMatch(/^The \$12\.50 refund did not reach the customer \(Stripe's reason: expired or canceled card\)/);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toMatch(/^A \$12\.50 refund did not go through: order #/);
  });

  it("ignores one Markii never recorded", async () => {
    expect((await recordFailedRefund({ id: "re_unknown", status: "failed" }, { livemode: true }, send)).changed).toBe(false);
    expect(mails).toHaveLength(0);
  });
});

const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const KEY = process.env.STRIPE_SECRET_KEY ?? "";

describe.skipIf(!SECRET)("Stripe's own events", () => {
  const refundId = `re_event_${Date.now()}`;
  it.each([
    ["charge.refunded", "outside:1250", () => ({ id: "ch_1", payment_intent: intent, amount_refunded: 1250, currency: "usd" })],
    ["charge.refund.updated", `failed:${refundId}`, () => ({ id: refundId, status: "failed" })],
  ])("%s reaches the order", async (type, key, object) => {
    await sql`insert into refunds (order_id, amount_minor, net_sales_minor, currency, rail, method, processor_reference, actor_type)
      values (${orderId}, 1250, 1250, 'USD', 'stripe', 'processor', ${refundId}, 'system')`;
    // Already told, so a server with real mail sends none.
    await sql`insert into order_events (order_id, type, message, data, actor_type)
      values (${orderId}, 'email_sent', 'Told', ${sql.json({ refundAlert: key })}, 'system')`;
    const [event, at] = [`evt_ra_${Date.now()}_${n++}`, Math.floor(Date.now() / 1000)];
    const livemode = !KEY.startsWith("sk_test") && !KEY.startsWith("rk_test");
    const body = JSON.stringify({ id: event, type, created: at, livemode, account: "acct_refund_alerts", data: { object: object() } });
    const v1 = createHmac("sha256", SECRET).update(`${at}.${body}`, "utf8").digest("hex");
    try {
      const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": `t=${at},v1=${v1}` }, body });
      expect(res.status).toBe(200);
      const notes = await events("note");
      expect(notes).toHaveLength(1);
      expect(notes[0].data.refundAlert).toBe(key);
    } finally {
      await sql`delete from stripe_webhook_events where id = ${event}`;
      await sql`delete from refunds where processor_reference = ${refundId}`;
    }
  });
});
