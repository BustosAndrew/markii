import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type recordSaleTax, type reverseRefundTax, retryTaxFilings } from "@/lib/commerce/tax-filing";
import type { sendPlatformMail } from "@/lib/email";
import type { StripeTaxFailure } from "@/lib/payments/stripe-tax";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Sales and refunds missing from a merchant's Stripe Tax report, recorded later
 * (D121). Stripe and the email are stand-ins, and every run is limited to this
 * file's own organization. What Stripe itself answers is in `stripe-tax.test.ts`.
 */

const cleanup = new Cleanup();
const HOUR = 3_600_000;
const DAY = 24;
/** Midnight UTC, where the hourly and daily limits start counting: from any other time, two runs an hour apart can fall on different days. */
const NOW = Math.floor(Date.now() / (DAY * HOUR)) * DAY * HOUR;
let siteId: number;
let orgId: string;
let answer: StripeTaxFailure | null = null;
let tried: string[] = [];
let mail: { subject: string; text: string }[] = [];

const down: StripeTaxFailure = { ok: false, code: "unavailable", reason: "Stripe did not answer in time." };
const refused: StripeTaxFailure = { ok: false, code: "unavailable", refused: true, reason: "No such calculation" };

const record = (async (id: number) => {
  tried.push(`sale:${id}`);
  if (answer) return answer;
  await sql`update orders set tax_transaction_id = ${`tax_${id}`} where id = ${id}`;
  return { ok: true };
}) as typeof recordSaleTax;
const reverse = (async (id: number) => {
  tried.push(`refund:${id}`);
  if (answer) return answer;
  await sql`update refunds set tax_reversal_id = ${`tax_r${id}`} where id = ${id}`;
  return { ok: true };
}) as typeof reverseRefundTax;
const tell = (async (m: Parameters<typeof sendPlatformMail>[0]) => {
  mail.push({ subject: m.subject, text: m.text! });
  return { sent: true, provider: "resend", id: "y" };
}) as typeof sendPlatformMail;

const ago = (hours: number) => new Date(NOW - hours * HOUR);

async function sale(hoursAgo: number, over: { calculation?: string | null; filed?: string | null; status?: string; financial?: string } = {}) {
  const [o] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, financial_status, tax_transaction_id, created_at)
    values (${siteId}, ${over.status ?? "success"}, 1400, 'USD', 'stripe', ${over.financial ?? "paid"}, ${over.filed ?? null}, ${ago(hoursAgo)}) returning id`;
  const [cart] = await sql`insert into carts (site_id, token, currency, expires_at) values (${siteId}, ${`tax-${o.id}`}, 'USD', now() + interval '1 day') returning id`;
  await sql`insert into checkout_sessions (id, site_id, cart_id, order_id, provider, status, currency, subtotal_minor, total_minor, tax_calculation_id, expires_at)
    values (${`cs_tax_${o.id}`}, ${siteId}, ${cart.id}, ${o.id}, 'stripe', 'completed', 'USD', 1400, 1400, ${over.calculation === undefined ? `taxcalc_${o.id}` : over.calculation}, now())`;
  return o.id as number;
}
async function refund(orderId: number, hoursAgo: number, reversal: string | null = null) {
  const [r] = await sql`insert into refunds (order_id, amount_minor, net_sales_minor, currency, rail, actor_type, tax_reversal_id, created_at)
    values (${orderId}, 500, 500, 'USD', 'stripe', 'user', ${reversal}, ${ago(hoursAgo)}) returning id`;
  return r.id as number;
}
const run = (laterHours = 0) =>
  retryTaxFilings(new Date(NOW + laterHours * HOUR), { onlyOrgId: orgId, record, reverse, tell });
const notes = async (id: number) =>
  (await sql`select message, visibility from order_events where order_id = ${id} order by id`).map((e) => e.message as string);

beforeAll(async () => {
  const store = await createTestStore(cleanup, "tax-filing");
  siteId = store.site.id;
  orgId = store.orgId;
}, 60_000);
const empty = async () => {
  await sql`delete from checkout_sessions where site_id = ${siteId}`;
  await sql`delete from carts where site_id = ${siteId}`;
  await sql`delete from orders where site_id = ${siteId}`;
};
beforeEach(async () => {
  [tried, mail, answer] = [[], [], null];
  await empty();
  await sql`delete from rate_limit_counters where key like 'tax-filing:%' or key = ${`tax-alert:${orgId}`}`;
  await sql`update organizations set suspended_at = null where id = ${orgId}`;
});
afterAll(async () => {
  await empty();
  await cleanup.run();
});

describe("sales missing from the Stripe Tax report", () => {
  it("records a missing sale and a missing refund, once", async () => {
    const missing = await sale(2);
    const filed = await sale(3, { filed: "tax_x" });
    const back = await refund(filed, 2);
    expect(await run()).toEqual({ due: 2, recorded: 2, failed: 0, told: 0, problems: [] });
    expect(tried.sort()).toEqual([`refund:${back}`, `sale:${missing}`]);
    expect((await run(1)).due).toBe(0);
    // Nobody was told it was missing, so nobody needs telling it is there.
    expect(await notes(missing)).toEqual([]);
  });

  it("records a refund only once its sale is recorded", async () => {
    const id = await sale(3);
    const back = await refund(id, 2);
    await run();
    expect(tried).toEqual([`sale:${id}`]);
    await run(1);
    expect(tried).toEqual([`sale:${id}`, `refund:${back}`]);
  });

  it("leaves alone what has nothing to record, or no longer can be", async () => {
    await sale(2, { calculation: null });
    await sale(2, { filed: "tax_x" });
    await sale(2, { status: "pending" });
    await sale(2, { financial: "refunded" });
    await sale(0.1); // Checkout may still be recording it.
    await sale(90 * DAY); // Stripe has dropped the calculation.
    await refund(await sale(3, { filed: "tax_y" }), 2, "tax_r");
    // Recorded on another deployment, before it was brought here.
    await refund(await sale(3, { filed: "tax_z", calculation: null }), 2);
    expect((await run()).due).toBe(0);
  });

  it("tries again every hour on the first day, then once a day", async () => {
    answer = refused;
    await sale(2);
    await run();
    await run();
    expect(tried).toHaveLength(1);
    await run(1);
    expect(tried).toHaveLength(2);
    await run(30);
    await run(31);
    expect(tried).toHaveLength(3);
  });

  it("tells the merchant after a day, once, and says so when it is recorded", async () => {
    answer = refused;
    const [old, fresh] = [await sale(2 * DAY), await sale(2)];
    const first = await run();
    expect(first).toMatchObject({ due: 2, failed: 2, told: 1 });
    expect(first.problems[0]).toMatch(/1 sale or refund is not on its Stripe Tax report after a day.*No such calculation/);
    expect(mail).toHaveLength(1);
    expect(mail[0].text).toContain(`/dashboard/orders/${old}`);
    expect(mail[0].text).not.toContain(`/dashboard/orders/${fresh}`);
    expect(await notes(old)).toHaveLength(1);
    expect(await notes(fresh)).toEqual([]);

    expect(await run(25)).toMatchObject({ failed: 2, told: 1 });
    expect(mail[1].text).not.toContain(`/dashboard/orders/${old}`);

    answer = null;
    await run(50);
    expect((await notes(old)).at(-1)).toMatch(/now on your Stripe Tax report/);
  });

  it("stops trying an account whose every sale fails, and still names all of them", async () => {
    answer = { ok: false, code: "configuration_required", reason: "The Stripe account this was paid on is not connected to Markii." };
    for (let i = 0; i < 8; i++) await sale(3 * DAY);
    expect(await run()).toMatchObject({ due: 8, failed: 5, told: 1 });
    expect(mail[0].subject).toBe("8 sales are missing from your Stripe Tax report");
    expect(mail[0].text).toContain("Check your Stripe connection");
  });

  it("stops the run when Stripe is not answering", async () => {
    answer = down;
    for (let i = 0; i < 7; i++) await sale(2);
    const done = await run();
    expect(done).toMatchObject({ failed: 5, told: 0 });
    expect(done.problems).toEqual(["Stopped after Stripe did not answer 5 times in a row."]);
  });

  it("does not email a suspended account, and goes on trying for it", async () => {
    answer = refused;
    await sale(2 * DAY);
    await sql`update organizations set suspended_at = now() where id = ${orgId}`;
    expect(await run()).toMatchObject({ failed: 1, told: 0 });
    expect(mail).toEqual([]);
  });

  it("runs only for the scheduler", async () => {
    expect((await fetch(`${BASE_URL}/api/cron/tax-filing`)).status).toBe(401);
  });
});
