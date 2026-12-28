import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invokeAction } from "@/lib/actions";
import { mirrorCancellation, mirrorSubscription } from "@/lib/billing/mirror";
import { addOnLookupKey, priceLookupKey, type BillingInterval } from "@/lib/billing/price-catalog";
import { addOnOnSale, retrieveSubscription } from "@/lib/billing/stripe-billing";
import { db, disputes, type PublicPlanId } from "@/lib/db";
import { recordDispute } from "@/lib/payments/disputes";
import { sweepDisputeReminders } from "@/lib/payments/dispute-reminders";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Chargeback Assist (§17, §20, D166): the reminders, the win rates, and paying for them.
 *
 * The last block buys it for real in Stripe's test mode, declined card included:
 *
 *   pnpm stripe:prices --apply      (once, with the test key)
 *   MARKII_STRIPE_TESTS=1 pnpm test:integration tests/integration/chargeback-assist.test.ts
 */

const cleanup = new Cleanup();
const stamp = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const REAL = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test");
const realFetch = globalThis.fetch;
const tokens: Record<string, string> = {};
let orgId: string;
let siteId: number;
let otherSite: number;
let orderId: number;
let n = 0;

const actor = () => ({ type: "system" as const, id: "test", orgId });
const org = async () => (await sql`select * from organizations where id = ${orgId}`)[0];
const has = (yes: boolean) => sql`update organizations set add_on_chargeback_assist = ${yes}, plan_id = 'starter' where id = ${orgId}`;
const get = async (path: string, as = "administrator") => {
  const res = await realFetch(`${BASE_URL}${path}`, { headers: { authorization: `Bearer ${tokens[as]}` } });
  return { status: res.status, json: await res.json() };
};

async function dispute(over: { status?: string; dueIn?: number; reason?: string; replied?: boolean | null; site?: number; order?: number | null; livemode?: boolean; openedDaysAgo?: number } = {}) {
  const id = `dp_as${stamp}x${n++}`;
  const opened = new Date(Date.now() - (over.openedDaysAgo ?? 10) * DAY);
  await sql`insert into disputes (id, org_id, site_id, order_id, stripe_account_id, payment_reference, status, reason, amount_minor, currency, evidence_due_at, livemode, opened_at, last_event_at, replied)
    values (${id}, ${orgId}, ${over.site ?? siteId}, ${over.order === undefined ? orderId : over.order}, 'acct_as', ${`pi_${id}`}, ${over.status ?? "needs_response"},
      ${over.reason ?? "fraudulent"}, 1400, 'USD', ${over.dueIn === undefined ? null : new Date(Date.now() + over.dueIn)}, ${over.livemode ?? true}, ${opened}, ${opened}, ${over.replied ?? null})`;
  return id;
}

beforeAll(async () => {
  const made = await createTestStore(cleanup, "assist");
  orgId = made.orgId;
  siteId = made.site.id;
  otherSite = (await createTestStore(cleanup, "assist-two", { orgId })).site.id;
  await sql`update organizations set billing_email = ${`assist-${orgId}@example.com`} where id = ${orgId}`;
  await sql`insert into integrations (id, org_id, provider, status, config)
    values (${`int_as_${stamp}`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: "acct_as" })})`;
  [{ id: orderId }] = await sql`insert into orders (site_id, status, amount_cents, currency, provider, financial_status, email)
    values (${siteId}, 'success', 1400, 'USD', 'stripe', 'paid', 'ada@example.com') returning id`;
  for (const [name, stores] of [["administrator", "all"], ["scoped", [siteId]]] as const) {
    const plain = `mk_live_${randomBytes(24).toString("base64url")}`;
    tokens[name] = plain;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix, store_ids)
      values (${`tok_as_${name}_${stamp}`}, ${orgId}, ${name}, 'administrator', ${createHash("sha256").update(plain).digest("hex")}, ${plain.slice(0, 12)}, ${sql.json(stores as never)})`;
  }
}, 60_000);
beforeEach(() => sql`delete from disputes where org_id = ${orgId}`);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => cleanup.run());

describe("reminders", () => {
  /** What Stripe says of each dispute. Unlisted: it does not answer. */
  let live: Record<string, { status?: string; sent?: number; drafted?: boolean }>;
  type Mail = { to: string; subject: string; text: string };

  async function run(result: object = { sent: true, provider: "resend", id: "x" }, now?: Date): Promise<Mail[]> {
    const send = vi.fn<(m: Mail) => Promise<object>>(async () => result);
    await sweepDisputeReminders({ send: send as never, now });
    return send.mock.calls.map(([m]) => m).filter((m) => m.to === `assist-${orgId}@example.com`);
  }

  beforeEach(async () => {
    await has(true);
    live = {};
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_stand_in");
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (!url.hostname.endsWith("stripe.com")) return realFetch(input, init);
      const d = live[url.pathname.split("/").pop()!];
      if (!d) throw new TypeError("fetch failed");
      return Response.json({
        id: "dp", status: d.status ?? "needs_response", reason: "fraudulent", evidence: {},
        evidence_details: { has_evidence: d.drafted ?? false, submission_count: d.sent ?? 0 },
      });
    });
  });

  it("sends one email for everything due, soonest first, once", async () => {
    const soon = await dispute({ dueIn: 20 * HOUR });
    const later = await dispute({ dueIn: 60 * HOUR, order: null });
    await dispute({ dueIn: 5 * DAY });
    await dispute({ dueIn: 20 * HOUR, status: "under_review" });
    live = { [soon]: { drafted: true }, [later]: {} };

    const [mail, ...rest] = await run();
    expect(rest).toHaveLength(0);
    expect(mail.subject).toMatch(/^2 disputes need a reply/);
    const [{ number }] = await sql`select number from orders where id = ${orderId}`;
    expect(mail.text).toContain(`order #${number}`);
    expect(mail.text.indexOf(`order #${number}`)).toBeLessThan(mail.text.indexOf("a membership"));
    expect(mail.text).toContain("You saved a draft, but it has not been sent.");
    expect(mail.text).toContain("Nothing has been written yet.");
    expect(await run()).toHaveLength(0);

    const events = await sql`select data from order_events where order_id = ${orderId} and type = 'email_sent'`;
    expect(events.map((e) => e.data.dispute)).toEqual([soon]);
    // Two days on, only the second one has a reminder left.
    const [next] = await run(undefined, new Date(Date.now() + 40 * HOUR));
    expect(next.subject).toMatch(/^Reply by/);
    expect(next.text).toContain(`/dashboard/orders/disputes/${later}`);
  });

  it("does not chase a merchant who has replied in Stripe, and does when Stripe is silent", async () => {
    const answered = await dispute({ dueIn: 20 * HOUR });
    live[answered] = { sent: 1 };
    expect(await run()).toHaveLength(0);
    await dispute({ dueIn: 20 * HOUR });
    const [mail] = await run();
    expect(mail.subject).toMatch(/^Reply by/);
    expect(mail.text).not.toMatch(/draft|Nothing has been written/);
  });

  it("tries again when the email did not go", async () => {
    await dispute({ dueIn: 20 * HOUR });
    expect(await run({ sent: false, provider: "resend", reason: "down" })).toHaveLength(1);
    expect(await run()).toHaveLength(1);
    expect(await run()).toHaveLength(0);
  });

  it("sends once when two runs overlap", async () => {
    await dispute({ dueIn: 20 * HOUR });
    expect((await Promise.all([run(), run(), run()])).flat()).toHaveLength(1);
  });

  it("is for accounts that have the add-on, by buying it or by their plan", async () => {
    await dispute({ dueIn: 20 * HOUR });
    await has(false);
    expect(await run()).toHaveLength(0);
    await sql`update organizations set plan_id = 'scale' where id = ${orgId}`;
    expect(await run()).toHaveLength(1);
  });
});

describe("win rates", () => {
  it("are refused without the add-on", async () => {
    await has(false);
    const res = await get("/api/disputes/results");
    expect(res.status).toBe(403);
    expect(res.json.error).toMatchObject({ code: "ADD_ON_REQUIRED", details: { addOn: "chargebackAssist" } });
  });

  it("count the last 12 months' real disputes, in the stores the caller has", async () => {
    await has(true);
    await dispute({ status: "won", replied: true });
    await dispute({ status: "lost", replied: false });
    await dispute({ status: "lost", replied: true, site: otherSite, order: null });
    await dispute({ status: "won", replied: true, livemode: false });
    await dispute({ status: "won", replied: true, openedDaysAgo: 400 });
    await dispute({ dueIn: 5 * DAY });

    const all = await get("/api/disputes/results");
    expect(all.json).toMatchObject({ won: 1, lost: 2, replied: { won: 1, lost: 1 }, unanswered: 1, open: 1 });
    expect((await get("/api/disputes/results", "scoped")).json).toMatchObject({ won: 1, lost: 1 });
    expect((await get(`/api/disputes/results?siteId=${otherSite}`)).json).toMatchObject({ won: 0, lost: 1 });
    expect((await get("/api/disputes/results?siteId=x")).status).toBe(400);
  });

  it("learn from Stripe's events whether a reply was sent", async () => {
    const id = await dispute({ dueIn: 9 * DAY });
    const at = (h: number) => new Date(Date.now() - h * HOUR);
    const event = (status: string, submission_count: number, eventAt: Date) =>
      recordDispute(
        { id, status, reason: "fraudulent", amount: 1400, currency: "usd", payment_intent: "pi_as", evidence_details: { due_by: null, submission_count } },
        { account: "acct_as", eventAt, livemode: true },
        (async () => ({ sent: true, provider: "resend", id: "x" })) as never,
      );
    const replied = async () => (await db.select().from(disputes).where(eq(disputes.id, id)))[0].replied;
    await event("needs_response", 0, at(3));
    expect(await replied()).toBe(false);
    await event("under_review", 1, at(2));
    expect(await replied()).toBe(true);
  });
});

describe("the add-on route", () => {
  it("says why it cannot be bought, and what a plan includes", async () => {
    await has(false);
    await sql`update organizations set stripe_subscription_id = null, subscription_status = null where id = ${orgId}`;
    const none = await get("/api/billing/addons/chargebackAssist");
    expect(none.json).toMatchObject({ entitled: false, pricing: { monthlyPriceMinor: 1999, renewalMinor: 1999 }, availability: { code: "plan_needed" } });
    await sql`update organizations set plan_id = 'scale' where id = ${orgId}`;
    const scale = await get("/api/billing/addons/chargebackAssist");
    expect(scale.json).toMatchObject({ entitled: true, includedInPlan: true, purchased: false, availability: { code: "included" } });
    await expect(invokeAction("billing.buyAddOn", { addOn: "chargebackAssist", confirm: true }, { actor: actor() })).rejects.toMatchObject({ status: 409, details: { reason: "included" } });
    await has(false);
    await expect(invokeAction("billing.removeAddOn", { addOn: "chargebackAssist" }, { actor: actor() })).rejects.toMatchObject({ status: 409 });
  });
});

describe.skipIf(!REAL)("bought in Stripe's test mode", () => {
  let customerId = "";
  let subscriptionId = "";
  const stripe = async (path: string, form?: Record<string, string>, method = form ? "POST" : "GET") => {
    const res = await realFetch(`https://api.stripe.com/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${KEY}`, "Stripe-Version": "2026-07-29.dahlia" },
      body: form ? new URLSearchParams(form) : undefined,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`Stripe ${path}: ${json.error?.message}`);
    return json;
  };
  const keys = async () =>
    (await stripe(`/subscriptions/${subscriptionId}`)).items.data.map((i: { price: { lookup_key: string } }) => i.price.lookup_key).sort();
  const invoices = async () => (await stripe(`/invoices?customer=${customerId}&limit=20`)).data as { status: string; amount_paid: number }[];
  const buy = (confirm = true) => invokeAction<{ confirmed: boolean; charging: boolean; preview?: { amountDueMinor: number }; renewal?: { amountMinor: number } }>("billing.buyAddOn", { addOn: "chargebackAssist", confirm }, { actor: actor() });
  const plan = (planId: PublicPlanId, interval: BillingInterval, confirm: boolean) =>
    invokeAction<{ preview?: { lines: { description: string }[] } }>("billing.changePlan", { planId, interval, confirm }, { actor: actor() });
  const card = async (token: string) => {
    const { id } = await stripe(`/payment_methods/${token}/attach`, { customer: customerId });
    await stripe(`/customers/${customerId}`, { "invoice_settings[default_payment_method]": id });
  };

  beforeAll(async () => {
    customerId = (await stripe("/customers", { name: "Integration test" })).id;
    await card("pm_card_visa");
    const price = (await stripe(`/prices?lookup_keys[]=${priceLookupKey("growth", "month")}&active=true`)).data[0].id;
    subscriptionId = (await stripe("/subscriptions", { customer: customerId, "items[0][price]": price })).id;
    await sql`update organizations set stripe_customer_id = ${customerId}, stripe_subscription_id = ${subscriptionId}, subscription_status = 'active', subscription_interval = 'month', plan_id = 'growth', add_on_chargeback_assist = false where id = ${orgId}`;
  }, 60_000);
  afterAll(async () => {
    if (customerId) await stripe(`/customers/${customerId}`, undefined, "DELETE");
  });

  it("is on sale, and changes nothing when the card is refused", async () => {
    expect(await addOnOnSale("chargebackAssist", "month")).toBe(true);
    await card("pm_card_chargeCustomerFail");
    await expect(buy()).rejects.toMatchObject({ status: 409, details: { reason: "card_refused" } });
    expect(await keys()).toEqual([priceLookupKey("growth", "month")]);
    expect((await org()).add_on_chargeback_assist).toBe(false);
    expect((await stripe(`/subscriptions/${subscriptionId}`)).status).toBe("active");
    await card("pm_card_visa");
  }, 60_000);

  it("charges what the preview said, once, however often it is clicked", async () => {
    const { result: offer } = await buy(false);
    expect(offer).toMatchObject({ confirmed: false, renewal: { amountMinor: 1999 } });
    expect(offer!.preview!.amountDueMinor).toBeGreaterThan(1950);
    expect(await keys()).toHaveLength(1);

    const before = (await invoices()).length;
    const both = await Promise.all([buy(), buy()]);
    expect(both.map((r) => r.result!.charging).sort()).toEqual([false, true]);
    expect(await keys()).toEqual([addOnLookupKey("chargebackAssist", "month"), priceLookupKey("growth", "month")].sort());
    const after = await invoices();
    expect(after).toHaveLength(before + 1);
    expect(after[0].status).toBe("paid");
    expect(Math.abs(after[0].amount_paid - offer!.preview!.amountDueMinor)).toBeLessThanOrEqual(1);
    expect(await org()).toMatchObject({ add_on_chargeback_assist: true, plan_id: "growth" });
  }, 60_000);

  it("goes yearly with the plan, and stops being charged for on a plan that includes it", async () => {
    await plan("growth", "year", false);
    await plan("growth", "year", true);
    expect(await keys()).toEqual([addOnLookupKey("chargebackAssist", "year"), priceLookupKey("growth", "year")].sort());
    expect(await org()).toMatchObject({ add_on_chargeback_assist: true, plan_id: "growth", subscription_interval: "year" });
    await plan("scale", "year", true);
    expect(await keys()).toEqual([priceLookupKey("scale", "year")]);
    expect(await org()).toMatchObject({ add_on_chargeback_assist: false, plan_id: "scale" });
  }, 90_000);

  it("can be taken off, and ends with the plan", async () => {
    await plan("starter", "month", true);
    await buy();
    await invokeAction("billing.removeAddOn", { addOn: "chargebackAssist" }, { actor: actor() });
    expect(await keys()).toEqual([priceLookupKey("starter", "month")]);
    expect((await org()).add_on_chargeback_assist).toBe(false);

    await buy();
    const read = await retrieveSubscription(subscriptionId);
    if (!read.ok) throw new Error(read.message);
    await mirrorSubscription(db, orgId, { ...read.snapshot, status: "unpaid" });
    expect((await org()).add_on_chargeback_assist).toBe(false);
    await mirrorSubscription(db, orgId, read.snapshot);
    expect((await org()).add_on_chargeback_assist).toBe(true);
    await mirrorCancellation(db, orgId, subscriptionId);
    expect((await org()).add_on_chargeback_assist).toBe(false);
  }, 90_000);
});
