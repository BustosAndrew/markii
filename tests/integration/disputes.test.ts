import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { sendPlatformMail } from "@/lib/email";
import { recordDispute } from "@/lib/payments/disputes";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Disputes on the order and in the merchant's inbox (§20, D76).
 *
 * `recordDispute` is called directly with a stand-in for the mail, so nothing is
 * sent. The signed event at the end proves the route reaches it.
 */

const ACCOUNT = "acct_disputes_test";
const cleanup = new Cleanup();
const client = new Client();
let orgId: string;
let siteId: number;
let orderId: number;
let intent: string;
let n = 0;
type Mail = Parameters<typeof sendPlatformMail>[0];
let mails: Mail[] = [];
let mailWorks = true;

const send = (async (mail: Mail) => {
  if (!mailWorks) return { sent: false, provider: "resend", reason: "down" };
  mails.push(mail);
  return { sent: true, provider: "resend", id: "m1" };
}) as unknown as typeof sendPlatformMail;

const T0 = Math.floor(Date.now() / 1000);
const DUE = T0 + 9 * 86_400;
const disputeOf = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  status,
  reason: "product_not_received",
  amount: 1400,
  currency: "usd",
  created: T0,
  payment_intent: intent,
  evidence_details: { due_by: DUE },
  ...over,
});
const tell = (id: string, status: string, seconds = 0, over: Record<string, unknown> = {}) =>
  recordDispute(disputeOf(id, status, over), { account: ACCOUNT, eventAt: new Date((T0 + seconds) * 1000), livemode: true }, send);
const row = async (id: string) => (await sql`select * from disputes where id = ${id}`)[0];
const notes = async () =>
  (await sql`select message from order_events where order_id = ${orderId} and type = 'note' order by id`).map((r) => r.message as string);
const newId = () => `dp_test_${Date.now()}_${n++}`;
const read = async () => (await client.get(`/api/orders/${orderId}`)).json;

beforeAll(async () => {
  const { email } = await signUpMerchant(client, "disputes");
  cleanup.merchantEmails.push(email);
  orgId = (await client.get("/api/me")).json.org.id;
  siteId = (await createTestStore(cleanup, "disputes", { orgId })).site.id;
  await sql`insert into integrations (id, org_id, provider, status, config)
    values (${`int_dp_${Date.now()}`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: ACCOUNT })})`;
}, 60_000);

beforeEach(async () => {
  mails = [];
  mailWorks = true;
  intent = `pi_dp_${Date.now()}_${n++}`;
  [{ id: orderId }] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, payment_reference, stripe_account_id, financial_status)
    values (${siteId}, 'success', 1400, 'USD', 'stripe', ${intent}, ${ACCOUNT}, 'paid') returning id`;
});

afterAll(async () => {
  await sql`delete from disputes where org_id = ${orgId}`;
  await sql`delete from usage_records where org_id = ${orgId}`;
  await sql`delete from orders where site_id = ${siteId}`;
  await cleanup.run();
});

describe("a customer's dispute", () => {
  it("is shown on the order with its deadline, and emailed once", async () => {
    const id = newId();
    expect((await tell(id, "needs_response")).changed).toBe(true);
    await tell(id, "needs_response");
    await tell(id, "needs_response", 5);

    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toMatch(/^A customer disputed \$14\.00: reply by /);
    expect(mails[0].text).toContain(`/dashboard/orders/${orderId}`);
    expect((await notes()).filter((m) => m.includes("disputed $14.00"))).toHaveLength(1);

    const order = await read();
    expect(order.disputes).toHaveLength(1);
    expect(order.disputes[0]).toMatchObject({
      id,
      state: "needs_reply",
      inquiry: false,
      amountMinor: 1400,
      replyBy: new Date(DUE * 1000).toISOString(),
      reply: { inMarkii: false, url: `https://dashboard.stripe.com/${ACCOUNT}/payments/${intent}` },
    });
    const list = (await client.get(`/api/orders?siteId=${siteId}`)).json;
    expect(list.items.find((o: { id: number }) => o.id === orderId).dispute).toBe("needs_reply");
  });

  it("follows the bank's question into a chargeback, a reply and a win", async () => {
    const id = newId();
    await tell(id, "warning_needs_response");
    await tell(id, "needs_response", 10);
    expect(mails.map((m) => m.subject.split(":")[0])).toEqual([
      "A customer's bank is asking about $14.00",
      "A customer disputed $14.00",
    ]);
    await tell(id, "under_review", 20);
    expect((await read()).disputes[0]).toMatchObject({ state: "waiting", replyBy: null });
    await tell(id, "won", 30);
    expect((await read()).disputes[0].state).toBe("won");
    expect(mails).toHaveLength(2);
    expect((await notes()).at(-1)).toBe("You won the dispute. $14.00 stays yours.");
  });

  it("is not moved backwards by an event that arrives late", async () => {
    const id = newId();
    await tell(id, "under_review", 20);
    await tell(id, "needs_response", 0);
    expect((await row(id)).status).toBe("under_review");
    await tell(id, "won", 30);
    await tell(id, "under_review", 30);
    expect((await row(id)).status).toBe("won");
    expect(mails).toHaveLength(0);
  });

  it("tries the email again when it could not be sent", async () => {
    const id = newId();
    mailWorks = false;
    await expect(tell(id, "needs_response")).rejects.toThrow(/was not sent: down/);
    expect((await read()).disputes[0].state).toBe("needs_reply");

    mailWorks = true;
    await tell(id, "needs_response");
    expect(mails).toHaveLength(1);
    expect((await notes()).filter((m) => m.includes("disputed"))).toHaveLength(1);
  });

  it("survives two deliveries at once with one email", async () => {
    const id = newId();
    await Promise.all([tell(id, "needs_response"), tell(id, "needs_response", 1)]);
    expect(mails).toHaveLength(1);
    expect((await notes()).filter((m) => m.includes("disputed"))).toHaveLength(1);
  });

  it("says when the bank takes no reply, and keeps a status it has never seen", async () => {
    const [none, odd] = [newId(), newId()];
    await tell(none, "needs_response", 0, { evidence_details: { due_by: 0 } });
    expect((await row(none)).evidence_due_at).toBeNull();
    expect(mails[0].text).not.toMatch(/by \d/);
    await tell(odd, "a_new_status");
    expect((await read()).disputes.find((d: { id: string }) => d.id === odd).state).toBe("open");
  });

  it("never matches another account's payment", async () => {
    const id = newId();
    await sql`update orders set stripe_account_id = 'acct_someone_else' where id = ${orderId}`;
    /** With no order, Stripe is asked whether it was a membership; the test key cannot answer. */
    await tell(id, "needs_response").catch(() => null);
    expect(await row(id)).toBeUndefined();
    expect(mails).toHaveLength(0);
  });

  it("still reaches the merchant after its store was deleted", async () => {
    const id = newId();
    await sql`insert into usage_records (id, org_id, order_id, type, product_class, amount_minor, currency, environment, dedupe_key, occurred_at)
      values (${`ur_${id}`}, ${orgId}, ${orderId}, 'sale', 'physical', 1400, 'USD', 'test', ${`sale:${orderId}:dp`}, now())`;
    await sql`update orders set site_id = null where id = ${orderId}`;
    await tell(id, "needs_response");
    expect(mails).toHaveLength(1);
    expect(mails[0].text).not.toContain(`/dashboard/orders/${orderId}`);
    expect(mails[0].text).toContain(`/dashboard/orders/disputes/${id}`);
    await sql`delete from disputes where id = ${id}`;
    await sql`update orders set site_id = ${siteId} where id = ${orderId}`;
  });
});

const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const KEY = process.env.STRIPE_SECRET_KEY ?? "";

describe.skipIf(!SECRET)("Stripe's own events", () => {
  it.each(["created", "updated", "closed"])("charge.dispute.%s reaches the order", async (kind) => {
    const id = newId();
    const event = `evt_dp_${Date.now()}_${n++}`;
    const status = kind === "closed" ? "won" : "under_review";
    const livemode = !KEY.startsWith("sk_test") && !KEY.startsWith("rk_test");
    const body = JSON.stringify({
      id: event, type: `charge.dispute.${kind}`, created: T0, livemode, account: ACCOUNT, data: { object: disputeOf(id, status) },
    });
    const v1 = createHmac("sha256", SECRET).update(`${T0}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": `t=${T0},v1=${v1}` }, body });
    try {
      expect(res.status).toBe(200);
      expect(await row(id)).toMatchObject({ status, order_id: orderId, org_id: orgId });
    } finally {
      await sql`delete from stripe_webhook_events where id = ${event}`;
    }
  });
});
