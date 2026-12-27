import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sweepFirstChargeReminders } from "@/lib/commerce/first-charge-reminders";
import { confirmJoining, sweepJoinConfirmations } from "@/lib/commerce/join-confirmations";
import type { NextCharge } from "@/lib/commerce/membership-billing";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * The email a week before a member who started free, or at a lower first price, is
 * first charged in full (D116), and the one that confirms joining (D117).
 *
 * Mail and Stripe's answer are stand-ins, so nothing is sent, and the sweep is
 * limited to this file's own organization. What Stripe really answers is checked in
 * `membership-discounts.test.ts`.
 */

const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const ACCOUNT = "acct_reminder_test";
const DAY = 86_400_000;
/**
 * "Once in six hours" and "once in 30 days" are counted in fixed windows of UTC time, not from the first try. So
 * these start where a window does: taken from the clock as it is, two runs an hour apart fell in different windows
 * at some times of day, and this file failed on them.
 */
const START = Math.floor(Date.now() / DAY) * DAY;
const CHARGE_AT = new Date(Math.ceil(START / (30 * DAY) + 1) * 30 * DAY);

const cleanup = new Cleanup();
const eventIds: string[] = [];
let siteId: number;
let orgId: string;
let n = 0;
let works = true;
let mails: { to: string; subject: string; text: string }[] = [];
let warned: { email: string; chargeAt: Date }[] = [];
let unconfirmed: string[] = [];
let asked = 0;
/** What Stripe would say, by subscription. */
const stripeSays = new Map<string, NextCharge>();

const due = (at = CHARGE_AT, over: { free?: boolean; dueMinor?: number; paidMinor?: number } = {}): NextCharge => ({
  state: "due", at, totalMinor: 2053, dueMinor: over.dueMinor ?? 2053, currency: "USD", interval: "month",
  free: over.free ?? true, joined: { at: new Date(START), paidMinor: over.paidMinor ?? 0 },
});

const standIns: NonNullable<Parameters<typeof sweepFirstChargeReminders>[1]> = {
    send: async (_org, m) => {
      if (!works) return { sent: false, provider: "ses", reason: "SES is down" };
      mails.push({ to: String(m.to), subject: m.subject, text: m.text! });
      return { sent: true, provider: "ses", id: "x" };
    },
    tell: async (row, problem) => {
      if (problem.kind === "not_reminded") warned.push({ email: row.email, chargeAt: problem.chargeAt });
      if (problem.kind === "not_confirmed") unconfirmed.push(row.email);
    },
    read: async (_account, subscription) => {
      asked++;
      const charge = stripeSays.get(subscription);
      return charge ? { ok: true, charge } : { ok: false, code: "unavailable", message: "Stripe is down." };
    },
  };
/** As if it were this many days before the first charge. Negative is after it. */
const run = (daysBefore: number) =>
  sweepFirstChargeReminders(new Date(CHARGE_AT.getTime() - daysBefore * DAY), { onlyOrgId: orgId, ...standIns });
/** The hourly job, this long after they joined. */
const later = (hours: number) => sweepJoinConfirmations(new Date(START + hours * 3_600_000), { onlyOrgId: orgId, ...standIns });

async function member(charge: NextCharge | null = due()) {
  const stamp = `${START}-${n++}`;
  const email = `remind-${stamp}@markii.shop`;
  const subscription = `sub_remind_${stamp}`;
  const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Gold', ${`gold-${stamp}`}) returning id`;
  const [customer] = await sql`insert into customers (site_id, email) values (${siteId}, ${email}) returning id`;
  const [row] = await sql`insert into customer_memberships
    (customer_id, tier_id, ends_at, source, stripe_subscription_id, stripe_account_id, first_charge_at)
    values (${customer.id}, ${tier.id}, ${CHARGE_AT}, 'purchase', ${subscription}, ${ACCOUNT}, ${CHARGE_AT}) returning id`;
  if (charge) stripeSays.set(subscription, charge);
  return {
    id: row.id as number,
    email,
    subscription,
    set: (column: string, value: Date | null) => sql`update customer_memberships set ${sql(column)} = ${value} where id = ${row.id}`,
    row: async () => (await sql`select * from customer_memberships where id = ${row.id}`)[0],
  };
}

async function deliver(type: string, invoice: Record<string, unknown>) {
  const id = `evt_remind_${randomUUID()}`;
  eventIds.push(id);
  const ts = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ id, type, created: ts, livemode: false, account: ACCOUNT, data: { object: invoice } });
  const v1 = createHmac("sha256", SECRET).update(`${ts}.${body}`, "utf8").digest("hex");
  const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${v1}` },
    body,
  });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  const store = await createTestStore(cleanup, "membership-reminders");
  siteId = store.site.id;
  orgId = store.orgId;
}, 60_000);
beforeEach(async () => {
  [mails, warned, unconfirmed, works, asked] = [[], [], [], true, 0];
  stripeSays.clear();
  await sql`delete from customer_memberships where stripe_account_id = ${ACCOUNT}`;
  await sql`delete from rate_limit_counters where key like 'first-charge%' or key like 'member-joined%'`;
  await sql`delete from email_suppressions where org_id = ${orgId}`;
  await sql`update sites set status = 'live' where id = ${siteId}`;
});
afterAll(async () => {
  for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
  await sql`delete from usage_records where org_id = ${orgId}`;
  await sql`delete from rate_limit_counters where key like 'first-charge%' or key like 'member-joined%'`;
  await cleanup.run();
});

describe("the reminder before a member's first payment", () => {
  it("goes once, seven days ahead, with Stripe's amount and date", async () => {
    const m = await member();
    expect((await run(8)).due).toBe(0);
    expect(await run(7)).toMatchObject({ due: 1, sent: 1, failed: 0, problems: [] });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(m.email);
    expect(mails[0].text).toContain("$20.53");
    expect(mails[0].text).toMatch(/\/account/);
    for (const days of [6, 3, 0.1]) expect((await run(days)).sent).toBe(0);
    expect(mails).toHaveLength(1);
  });

  it("says the price is going up to one who paid less to join, and nothing to one whose credit covers it", async () => {
    const [lower, credit] = [await member(due(CHARGE_AT, { free: false })), await member(due(CHARGE_AT, { free: false, dueMinor: 0 }))];
    expect(await run(7)).toMatchObject({ due: 2, sent: 1, problems: [] });
    expect(mails.map((m) => m.to)).toEqual([lower.email]);
    expect(mails[0].subject).toContain("price goes up");
    expect(mails[0].text).not.toMatch(/free/i);
    expect((await credit.row()).first_charge_reminded_at).toBeNull();
  });

  it("goes to nobody who will not be charged", async () => {
    const [cancelled, revoked, neverFree, stopping] = [await member(), await member(), await member(), await member({ state: "none" })];
    await cancelled.set("renewal_canceled_at", new Date());
    await revoked.set("revoked_at", new Date());
    await neverFree.set("first_charge_at", null);
    expect(await run(7)).toMatchObject({ due: 1, sent: 0, problems: [] });
    // Cancelled in Stripe, and then not: still asked about while there is time.
    stripeSays.set(stopping.subscription, due());
    expect((await run(6)).sent).toBe(1);
    expect(mails.map((m) => m.to)).toEqual([stopping.email]);
  });

  it("tries again after a failure, and tells the merchant once when time runs short", async () => {
    const m = await member();
    works = false;
    expect(await run(7)).toMatchObject({ sent: 0, failed: 1 });
    // The next hour leaves it: one try every six.
    await run(6.95);
    expect(asked).toBe(1);
    await run(5);
    expect(warned).toHaveLength(0);
    await run(2.9);
    await run(2);
    expect(warned).toEqual([{ email: m.email, chargeAt: CHARGE_AT }]);
    works = true;
    expect((await run(1)).sent).toBe(1);
  });

  it("never writes to a suppressed address, and says so to the merchant at once", async () => {
    const m = await member();
    await sql`insert into email_suppressions (org_id, email, reason) values (${orgId}, ${m.email}, 'bounce')`;
    await run(7);
    await run(6);
    expect(mails).toHaveLength(0);
    expect(warned).toHaveLength(1);
  });

  it("says nothing while the store is offline, and gives the new date when it is back", async () => {
    const m = await member();
    expect((await run(7)).sent).toBe(1);
    await sql`update sites set status = 'paused' where id = ${siteId}`;
    expect((await run(-3)).sent).toBe(0);
    expect(asked).toBe(1);

    // That charge was voided, so the first one is now a month later.
    await sql`update sites set status = 'live' where id = ${siteId}`;
    const later = new Date(CHARGE_AT.getTime() + 30 * DAY);
    stripeSays.set(m.subscription, due(later));
    expect((await run(-4)).sent).toBe(0);
    expect((await m.row()).first_charge_at).toEqual(later);
    expect((await run(-22)).due).toBe(0);
    expect((await run(-23)).sent).toBe(1);
    expect(mails).toHaveLength(2);
    expect(mails[1].subject).not.toBe(mails[0].subject);
  });

  it("stops looking once Stripe says it was charged, and keeps looking when Stripe cannot say", async () => {
    const [charged, unknown] = [await member({ state: "past" }), await member(null)];
    const result = await run(-3);
    expect(result).toMatchObject({ due: 2, sent: 0, failed: 1 });
    expect(result.problems[0]).toContain("Stripe is down");
    expect((await charged.row()).first_charge_at).toBeNull();
    expect((await unknown.row()).first_charge_at).not.toBeNull();
  });

  it.skipIf(!SECRET)("is over once the first payment is taken or fails, and not before", async () => {
    const [paid, failed, free] = [await member(), await member(), await member()];
    const end = Math.floor(CHARGE_AT.getTime() / 1000) + 30 * 86_400;
    const invoice = (m: { subscription: string }, total: number) => ({
      id: `in_${randomUUID()}`,
      currency: "usd",
      total,
      subtotal: 1900,
      total_excluding_tax: total,
      amount_paid: total,
      amount_due: total,
      parent: { subscription_details: { subscription: m.subscription } },
      lines: { data: [{ period: { start: end - 30 * 86_400, end } }] },
    });
    await deliver("invoice.paid", invoice(paid, 1900));
    await deliver("invoice.payment_failed", invoice(failed, 1900));
    await deliver("invoice.paid", invoice(free, 0));
    expect((await paid.row()).first_charge_at).toBeNull();
    expect((await failed.row()).first_charge_at).toBeNull();
    expect((await free.row()).first_charge_at).toEqual(new Date(end * 1000));
  });

  it("answers only the scheduler", async () => {
    expect((await fetch(`${BASE_URL}/api/cron/membership-reminders`)).status).toBeGreaterThanOrEqual(401);
  });
});

describe("the email that confirms joining", () => {
  const joinedNow = async (charge?: NextCharge | null) => {
    const m = await member(charge === undefined ? due(CHARGE_AT, { free: false, paidMinor: 1000 }) : charge);
    await m.set("join_mail_due_at", new Date(START));
    return m;
  };
  const owed = async (m: { row: () => Promise<Record<string, unknown>> }) => (await m.row()).join_mail_due_at !== null;

  it("goes once, with what was paid and what comes next", async () => {
    const m = await joinedNow();
    expect(await confirmJoining(m.id, new Date(START), standIns)).toEqual({ result: "sent" });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(m.email);
    expect(mails[0].text).toContain("You paid $10.00");
    expect(mails[0].text).toContain("$20.53");
    expect(mails[0].text).toMatch(/\/account/);
    expect(await owed(m)).toBe(false);
    expect((await later(2)).due).toBe(0);
  });

  it("is not sent twice when the webhook and the job meet", async () => {
    const m = await joinedNow();
    const at = new Date(START + 3_600_000);
    await Promise.all([confirmJoining(m.id, at, standIns), confirmJoining(m.id, at, standIns)]);
    expect(mails).toHaveLength(1);
  });

  it("is tried again after a failure, and the merchant told once after four hours", async () => {
    const m = await joinedNow();
    works = false;
    expect((await confirmJoining(m.id, new Date(START), standIns)).result).toBe("failed");
    expect((await later(0.1)).due).toBe(0);
    for (const h of [1, 2, 3]) expect((await later(h)).failed).toBe(1);
    expect(unconfirmed).toHaveLength(0);
    for (const h of [4, 5, 6]) await later(h);
    expect(unconfirmed).toEqual([m.email]);
    works = true;
    expect((await later(7)).sent).toBe(1);
    expect(await owed(m)).toBe(false);
  });

  it("gives up after three days, and at once on someone who has already stopped it", async () => {
    const [old, stopped, stopping] = [await joinedNow(null), await joinedNow(), await joinedNow({ state: "none" })];
    await stopped.set("renewal_canceled_at", new Date());
    expect(await later(1)).toMatchObject({ due: 3, sent: 0, failed: 1 });
    expect([await owed(old), await owed(stopped), await owed(stopping)]).toEqual([true, false, false]);
    await later(73);
    expect(await owed(old)).toBe(false);
    expect(mails).toHaveLength(0);
  });

  it("waits for a store that is offline, and never writes to a suppressed address", async () => {
    const m = await joinedNow();
    await sql`update sites set status = 'paused' where id = ${siteId}`;
    await later(1);
    expect(asked).toBe(0);
    expect(await owed(m)).toBe(true);
    await sql`update sites set status = 'live' where id = ${siteId}`;
    await sql`insert into email_suppressions (org_id, email, reason) values (${orgId}, ${m.email}, 'bounce')`;
    await later(2);
    expect(mails).toHaveLength(0);
    expect(unconfirmed).toEqual([m.email]);
    expect(await owed(m)).toBe(false);
  });
});
