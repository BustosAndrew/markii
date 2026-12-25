import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sweepLostPayments } from "@/lib/commerce/lost-payments";
import { gatherFindings } from "@/lib/cron/report";
import { forgetOldRuns, recordRun } from "@/lib/cron/runs";
import type { IntentStatus } from "@/lib/payments/stripe-charges";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Paid orders that could be lost, and the report that says so (D75).
 *
 * The sweep is called directly with a stand-in for Stripe's answer, because a real
 * paid PaymentIntent needs a connected account. It is always limited to this
 * file's own organization. The report is only ever gathered here, never emailed.
 */

const ACCOUNT = "acct_lost_payments";
const cleanup = new Cleanup();
const intents: string[] = [];
const eventIds: string[] = [];
const runIds: number[] = [];
let siteId: number;
let orgId: string;
let productId: number;
let n = 0;

async function checkout(opts: { hoursAgo?: number; status?: string; checkedHoursAgo?: number } = {}) {
  const stamp = `${Date.now()}_${n++}`;
  const id = `cs_lost_${stamp}`;
  const intent = `pi_lost_${stamp}`;
  intents.push(intent);
  const [cart] = await sql`insert into carts (token, site_id, currency, expires_at)
    values (${`lost-${stamp}`}, ${siteId}, 'USD', now() + interval '1 day') returning id`;
  await sql`insert into cart_lines (cart_id, product_id, quantity, unit_price_minor_at_add)
    values (${cart.id}, ${productId}, 1, 1400)`;
  await sql`insert into checkout_sessions
    (id, cart_id, site_id, provider, status, subtotal_minor, total_minor, currency, payment_reference, stripe_account_id,
     expires_at, created_at, payment_checked_at)
    values (${id}, ${cart.id}, ${siteId}, 'stripe', ${opts.status ?? "expired"}, 1400, 1400, 'USD', ${intent}, ${ACCOUNT},
      now(), now() - make_interval(mins => ${Math.round((opts.hoursAgo ?? 2) * 60)}),
      ${opts.checkedHoursAgo === undefined ? null : new Date(Date.now() - opts.checkedHoursAgo * 3_600_000)})`;
  return {
    id,
    intent,
    row: async () => (await sql`select * from checkout_sessions where id = ${id}`)[0],
    orders: async () => sql`select * from orders where payment_reference = ${intent}`,
  };
}

const paid = (amountMinor = 1400): IntentStatus => ({ ok: true, status: "succeeded", amountMinor, currency: "USD", paid: true });
const unpaid: IntentStatus = { ok: true, status: "requires_payment_method", amountMinor: 1400, currency: "USD", paid: false };

/** Answers for one payment, and "not paid" for any other. */
async function sweep(intent: string, answer: IntentStatus) {
  const asked: string[] = [];
  const result = await sweepLostPayments(new Date(), {
    onlyOrgId: orgId,
    read: async (account, id) => {
      expect(account).toBe(ACCOUNT);
      asked.push(id);
      return id === intent ? answer : unpaid;
    },
  });
  return { ...result, asked: asked.includes(intent) };
}

beforeAll(async () => {
  const store = await createTestStore(cleanup, "lost-payments");
  siteId = store.site.id;
  orgId = store.orgId;
  productId = store.products[0].id;
  await sql`update sites set new_order_emails = false where id = ${siteId}`;
  await sql`insert into integrations (id, org_id, provider, status, config)
    values (${`int_lost_${Date.now()}`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: ACCOUNT })})`;
}, 60_000);

afterAll(async () => {
  for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
  for (const id of runIds) await sql`delete from job_runs where id = ${id}`;
  await sql`delete from usage_records where org_id = ${orgId}`;
  for (const intent of intents) await sql`delete from orders where payment_reference = ${intent}`;
  await cleanup.run();
});

describe("checkouts that were paid for and have no order", () => {
  it("makes the order, once", async () => {
    const c = await checkout();
    const first = await sweep(c.intent, paid());
    const [order] = await c.orders();
    expect(first.recovered).toEqual([order.id]);
    expect(order.amount_cents).toBe(1400);
    expect((await c.row()).status).toBe("completed");
    expect(first.problems.join()).toMatch(/was paid for and missing/);

    const second = await sweep(c.intent, paid());
    expect(second.asked).toBe(false);
    expect(await c.orders()).toHaveLength(1);
  });

  it("makes none for a different amount, and flags it once", async () => {
    const c = await checkout();
    expect((await sweep(c.intent, paid(900))).unmatched).toBe(1);
    expect(await c.orders()).toHaveLength(0);
    const flagged = (await c.row()).payment_problem_at;
    expect(flagged).not.toBeNull();
    expect((await sweep(c.intent, paid(900))).asked).toBe(false);

    const payments = (await gatherFindings(new Date())).find((f) => f.title === "Paid, with no order");
    expect(payments?.lines.some((l) => l.includes(c.intent) && l.includes("$14.00"))).toBe(true);
  });

  it("makes none while it is unpaid, and asks less and less often", async () => {
    const c = await checkout({ hoursAgo: 5 });
    expect((await sweep(c.intent, unpaid)).asked).toBe(true);
    expect(await c.orders()).toHaveLength(0);
    expect((await sweep(c.intent, unpaid)).asked).toBe(false);

    // Asked at 1 hour old, so due again from 4. Asked at 4 hours old, so not until 16.
    const due = await checkout({ hoursAgo: 5, checkedHoursAgo: 4 });
    const notDue = await checkout({ hoursAgo: 5, checkedHoursAgo: 1 });
    expect((await sweep(notDue.intent, unpaid)).asked).toBe(false);
    // The sweep above asked about every due checkout, this one included.
    expect((await due.row()).payment_checked_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("leaves a shopper who may still be paying alone, and one from last month", async () => {
    const [fresh, old] = [await checkout({ hoursAgo: 0.2 }), await checkout({ hoursAgo: 24 * 30 })];
    expect((await sweep(fresh.intent, paid())).asked).toBe(false);
    expect((await sweep(old.intent, paid())).asked).toBe(false);
  });

  it("asks again when Stripe did not answer, and not when Stripe has no such payment", async () => {
    const c = await checkout();
    const down = await sweep(c.intent, { ok: false, reason: "Stripe did not answer." });
    expect(down.problems.join()).toMatch(/could not be asked/);
    expect((await c.row()).payment_checked_at).toBeNull();

    expect((await sweep(c.intent, { ok: false, reason: "No such payment_intent", gone: true })).problems).toEqual([]);
    expect((await c.row()).payment_checked_at).not.toBeNull();
  });
});

const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const KEY = process.env.STRIPE_SECRET_KEY ?? "";

describe.skipIf(!SECRET)("a Stripe event whose handling was cut off", () => {
  async function deliver(id: string, object: Record<string, unknown>) {
    const ts = Math.floor(Date.now() / 1000);
    const livemode = !KEY.startsWith("sk_test") && !KEY.startsWith("rk_test");
    const body = JSON.stringify({ id, type: "payment_intent.succeeded", created: ts, livemode, account: ACCOUNT, data: { object } });
    const v1 = createHmac("sha256", SECRET).update(`${ts}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": `t=${ts},v1=${v1}` }, body });
    return { status: res.status, json: await res.json() };
  }
  async function cutOff(minutesAgo: number) {
    const id = `evt_lost_${Date.now()}_${n++}`;
    eventIds.push(id);
    await sql`insert into stripe_webhook_events (id, type, stripe_account, livemode, status, received_at)
      values (${id}, 'payment_intent.succeeded', ${ACCOUNT}, false, 'received', now() - make_interval(mins => ${minutesAgo}))`;
    return id;
  }
  const status = async (id: string) => (await sql`select status from stripe_webhook_events where id = ${id}`)[0].status;

  it("is finished by Stripe's next delivery, and the order is made", async () => {
    const c = await checkout();
    const id = await cutOff(11);
    expect((await gatherFindings(new Date())).some((f) => f.lines.some((l) => l.includes(id)))).toBe(true);

    expect((await deliver(id, { id: c.intent, amount: 1400 })).status).toBe(200);
    expect(await c.orders()).toHaveLength(1);
    expect(await status(id)).toBe("processed");
    expect((await deliver(id, { id: c.intent, amount: 1400 })).json.duplicate).toBe(true);
    expect((await gatherFindings(new Date())).some((f) => f.lines.some((l) => l.includes(id)))).toBe(false);
  });

  it("is not called done while another delivery is still on it", async () => {
    const c = await checkout();
    const id = await cutOff(1);
    expect((await deliver(id, { id: c.intent, amount: 1400 })).status).toBe(503);
    expect(await c.orders()).toHaveLength(0);
  });

  it("reports a payment of ours whose checkout is gone, and not a merchant's own", async () => {
    const [ours, theirs] = [`evt_lost_${Date.now()}_a`, `evt_lost_${Date.now()}_b`];
    eventIds.push(ours, theirs);
    await deliver(ours, { id: "pi_lost_ours", amount: 500, metadata: { markii_session_id: "cs_gone" } });
    await deliver(theirs, { id: "pi_lost_theirs", amount: 500, metadata: {} });
    const lines = (await gatherFindings(new Date())).flatMap((f) => f.lines).join("\n");
    expect(lines).toContain("pi_lost_ours");
    expect(lines).not.toContain("pi_lost_theirs");
  });

  it("flags a payment for the wrong amount straight away", async () => {
    const c = await checkout();
    const id = `evt_lost_${Date.now()}_${n++}`;
    eventIds.push(id);
    expect((await deliver(id, { id: c.intent, amount: 900 })).status).toBe(200);
    expect((await c.row()).payment_problem_at).not.toBeNull();
    expect(await c.orders()).toHaveLength(0);
  });
});

describe("the record of a scheduled job", () => {
  const request = (query = "") => new Request(`https://markii.shop/api/cron/payments${query}`);
  const newest = async () => (await sql`select * from job_runs where job = 'payments' order by id desc limit 1`)[0];

  it("keeps what went wrong, and a crash", async () => {
    await recordRun("payments", request(), async () => 1, () => ["one thing"]);
    const ran = await newest();
    runIds.push(ran.id);
    expect(ran.finished_at).not.toBeNull();
    expect(ran.problems).toEqual(["one thing"]);

    await expect(recordRun("payments", request(), async () => Promise.reject(new Error("boom")), () => [])).rejects.toThrow("boom");
    const crashed = await newest();
    runIds.push(crashed.id);
    expect(crashed.problems).toEqual(["Stopped with an error: boom"]);

    const lines = (await gatherFindings(new Date())).flatMap((f) => f.lines);
    expect(lines).toEqual(expect.arrayContaining(["one thing", "Stopped with an error: boom"]));
  });

  it("does not count a person's retry of one organization as the job having run", async () => {
    const before = (await newest())?.id;
    await recordRun("payments", request("?orgId=x"), async () => 1, () => []);
    expect((await newest())?.id).toBe(before);
  });

  it("forgets runs after 90 days", async () => {
    const [old] = await sql`insert into job_runs (job, started_at, finished_at) values ('payments', now() - interval '91 days', now() - interval '91 days') returning id`;
    runIds.push(old.id);
    await forgetOldRuns(new Date());
    expect(await sql`select id from job_runs where id = ${old.id}`).toHaveLength(0);
  });
});
