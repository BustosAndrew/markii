import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A membership renewal that is not paid (§18.9, D73).
 *
 * Synthetic signed events, for the reason `membership-renewal.test.ts` gives:
 * what matters is which event arrives when. Whether the member was mailed is
 * read from `email_deliveries`, which records an attempt even with no mail
 * service connected.
 */

const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const ACCOUNT = "acct_failure_test";

describe.skipIf(!SECRET)("a membership renewal that is not paid", () => {
  const cleanup = new Cleanup();
  const eventIds: string[] = [];
  let siteId: number;
  let orgId: string;
  let n = 0;

  async function send(type: string, object: Record<string, unknown>, account = ACCOUNT) {
    const id = `evt_fail_${Date.now()}_${n++}`;
    eventIds.push(id);
    const ts = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id, type, created: ts, livemode: false, account, data: { object } });
    const v1 = createHmac("sha256", SECRET).update(`${ts}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${v1}` },
      body,
    });
    expect(res.status).toBe(200);
  }

  const invoice = (id: string, subscription: string) => ({
    id,
    currency: "usd",
    amount_due: 1900,
    amount_remaining: 1900,
    subtotal: 1900,
    total_excluding_tax: 1900,
    hosted_invoice_url: "https://invoice.stripe.com/i/test",
    next_payment_attempt: null,
    parent: { subscription_details: { subscription } },
    lines: { data: [{ period: { start: 1_700_000_000, end: 1_700_000_000 + 30 * 86_400 } }] },
  });

  async function member() {
    const stamp = `${Date.now()}-${n++}`;
    const email = `fail-${stamp}@markii.shop`;
    const subscription = `sub_fail_${stamp}`;
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Gold', ${`gold-${stamp}`}) returning id`;
    const [customer] = await sql`insert into customers (site_id, email) values (${siteId}, ${email}) returning id`;
    const [row] = await sql`insert into customer_memberships
      (customer_id, tier_id, starts_at, ends_at, source, stripe_subscription_id, stripe_account_id)
      values (${customer.id}, ${tier.id}, now() - interval '30 days', now() + interval '1 day', 'purchase', ${subscription}, ${ACCOUNT})
      returning id`;
    return {
      subscription,
      row: async () => (await sql`select * from customer_memberships where id = ${row.id}`)[0],
      mails: async (template: string) =>
        Number((await sql`select count(*) from email_deliveries where to_email = ${email} and template = ${template}`)[0].count),
    };
  }
  /** Mail goes after the answer to Stripe, so an absence is only worth asserting once it has had time. */
  const settle = () => new Promise((r) => setTimeout(r, 1500));

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "renewal-failure");
    siteId = store.site.id;
    orgId = store.orgId;
  }, 60_000);

  afterAll(async () => {
    for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
    await sql`delete from usage_records where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("marks it, tells the member once, and leaves their access alone", async () => {
    const m = await member();
    const before = await m.row();
    await send("invoice.payment_failed", invoice("in_a1", m.subscription));
    await expect.poll(() => m.mails("membership_renewal_failed"), { timeout: 10_000 }).toBe(1);

    const after = await m.row();
    expect(after.renewal_failed_at).not.toBeNull();
    expect(after.renewal_failed_invoice_id).toBe("in_a1");
    expect(after.ends_at).toEqual(before.ends_at);

    // Stripe's next attempts on the same invoice, and the other event it sends for one.
    await send("invoice.payment_failed", invoice("in_a1", m.subscription));
    await send("invoice.payment_action_required", invoice("in_a1", m.subscription));
    await settle();
    expect(await m.mails("membership_renewal_failed")).toBe(1);
  });

  it("clears once paid, and a late failure for that invoice changes nothing", async () => {
    const m = await member();
    await send("invoice.payment_failed", invoice("in_b1", m.subscription));
    await send("invoice.paid", invoice("in_b1", m.subscription));
    expect((await m.row()).renewal_failed_at).toBeNull();
    expect((await m.row()).renewal_failed_invoice_id).toBeNull();

    await send("invoice.payment_failed", invoice("in_b1", m.subscription));
    expect((await m.row()).renewal_failed_at).toBeNull();
  });

  it("says it ended when Stripe gives up, and stops saying it renews", async () => {
    const m = await member();
    await send("invoice.payment_failed", invoice("in_c1", m.subscription));
    await send("customer.subscription.deleted", { id: m.subscription, cancellation_details: { reason: "payment_failed" } });
    await expect.poll(() => m.mails("membership_ended"), { timeout: 10_000 }).toBe(1);
    const row = await m.row();
    expect(row.renewal_canceled_at).not.toBeNull();
    expect(row.revoked_at).toBeNull();
  });

  it("records a cancellation made in Stripe without calling it unpaid", async () => {
    const m = await member();
    await send("customer.subscription.deleted", { id: m.subscription, cancellation_details: { reason: "cancellation_requested" } });
    expect((await m.row()).renewal_canceled_at).not.toBeNull();
    await settle();
    expect(await m.mails("membership_ended")).toBe(0);
  });

  it("ignores another Stripe account naming this subscription", async () => {
    const m = await member();
    await send("invoice.payment_failed", invoice("in_d1", m.subscription), "acct_someone_else");
    await send("customer.subscription.deleted", { id: m.subscription }, "acct_someone_else");
    const row = await m.row();
    expect(row.renewal_failed_at).toBeNull();
    expect(row.renewal_canceled_at).toBeNull();
  });

  it("does not ask a member to pay a store that is offline", async () => {
    const m = await member();
    await sql`update sites set status = 'paused' where id = ${siteId}`;
    try {
      await send("invoice.payment_failed", invoice("in_e1", m.subscription));
      await settle();
      expect((await m.row()).renewal_failed_at).not.toBeNull();
      expect(await m.mails("membership_renewal_failed")).toBe(0);
    } finally {
      await sql`update sites set status = 'live' where id = ${siteId}`;
    }
  });
});
