import { createHash, createHmac, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * A membership renewal that is not paid (§18.9, D73), and the days of grace a
 * merchant gives it (D74).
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
  let slug: string;
  let gatedProductId: number;
  const token = `mk_live_${randomBytes(16).toString("hex")}`;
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
      email,
      tierId: tier.id as number,
      subscription,
      /** Moves the end of the paid period, in days from now. */
      paidTo: (days: number) =>
        sql`update customer_memberships set ends_at = now() + make_interval(hours => ${Math.round(days * 24)}) where id = ${row.id}`,
      row: async () => (await sql`select * from customer_memberships where id = ${row.id}`)[0],
      mails: async (template: string) =>
        Number((await sql`select count(*) from email_deliveries where to_email = ${email} and template = ${template}`)[0].count),
    };
  }
  /** As the merchant, through the same action the Memberships screen uses. */
  async function merchant(path: string, body?: unknown) {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  }
  const setGrace = (tierId: number, graceDays: number) =>
    merchant("/api/actions/memberships.updateTier", { tierId, graceDays });
  const activeMembers = async (tierId: number) =>
    (await merchant(`/api/memberships/tiers?siteId=${siteId}`)).json.items.find((t: { id: number }) => t.id === tierId)
      .activeMemberCount;

  /** Mail goes after the answer to Stripe, so an absence is only worth asserting once it has had time. */
  const settle = () => new Promise((r) => setTimeout(r, 1500));

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "renewal-failure");
    siteId = store.site.id;
    orgId = store.orgId;
    slug = store.slug;
    gatedProductId = store.products[0].id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${token.slice(8, 24)}`}, ${orgId}, 'grace test', 'commerce_manager',
              ${createHash("sha256").update(token, "utf8").digest("hex")}, 'mk_live_grace')`;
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

  it("keeps access for the days the merchant chose, and changes at once when they do", async () => {
    const m = await member();
    await send("invoice.payment_failed", invoice("in_f1", m.subscription));
    await m.paidTo(-2);
    expect(await activeMembers(m.tierId)).toBe(1); // 3 days unless changed

    const shorter = await setGrace(m.tierId, 1);
    expect(shorter.status).toBe(200);
    expect(await activeMembers(m.tierId)).toBe(0);

    expect((await merchant(`/api/actions/memberships.updateTier/undo`, { invocationId: shorter.json.invocationId })).status).toBe(200);
    expect(await activeMembers(m.tierId)).toBe(1);

    expect((await setGrace(m.tierId, 31)).status).toBe(400);
    expect((await setGrace(m.tierId, -1)).status).toBe(400);
  });

  it("does not lock a paying member out before Stripe has charged them", async () => {
    const m = await member();
    await setGrace(m.tierId, 0);
    await m.paidTo(-1 / 24);
    expect(await activeMembers(m.tierId)).toBe(1);
    await send("invoice.payment_failed", invoice("in_g1", m.subscription));
    expect(await activeMembers(m.tierId)).toBe(0);
  });

  it("ends the grace when Stripe gives up", async () => {
    const m = await member();
    await send("invoice.payment_failed", invoice("in_h1", m.subscription));
    await m.paidTo(-1);
    expect(await activeMembers(m.tierId)).toBe(1);
    await send("customer.subscription.deleted", { id: m.subscription, cancellation_details: { reason: "payment_failed" } });
    expect(await activeMembers(m.tierId)).toBe(0);
  });

  it("does not add the days of grace on top of the period once it is paid", async () => {
    const days = async (m: Awaited<ReturnType<typeof member>>) =>
      (new Date((await m.row()).ends_at).getTime() - Date.now()) / 86_400_000;

    const late = await member();
    await send("invoice.payment_failed", invoice("in_i1", late.subscription));
    await late.paidTo(-2);
    await send("invoice.paid", invoice("in_i1", late.subscription));
    expect(await days(late)).toBeCloseTo(28, 1);

    // Past the grace, access had stopped, so the period starts the day they pay.
    const lapsed = await member();
    await send("invoice.payment_failed", invoice("in_i2", lapsed.subscription));
    await lapsed.paidTo(-5);
    await send("invoice.paid", invoice("in_i2", lapsed.subscription));
    expect(await days(lapsed)).toBeCloseTo(30, 1);
  });

  it("lets the shopper buy members' products during the grace, and not after", async () => {
    const m = await member();
    await sql`update products set requires_tier_id = ${m.tierId} where id = ${gatedProductId}`;
    const password = `Sh!${Date.now()}bB9`;
    const made = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
        authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: m.email, password, email_confirm: true, app_metadata: { user_kind: "customer" } }),
    });
    expect(made.ok).toBe(true);
    cleanup.shopperEmails.push(m.email);
    const shopper = new Client();
    expect((await shopper.post(`/_sites/${slug}/api/auth/sign-in`, { email: m.email, password })).status).toBeLessThan(400);
    const add = () => shopper.post(`/_sites/${slug}/api/cart`, { productId: gatedProductId, quantity: 1 });
    const mine = async () => (await shopper.get(`/_sites/${slug}/api/account/memberships`)).json.memberships[0];

    await send("invoice.payment_failed", invoice("in_j1", m.subscription));
    await m.paidTo(-1);
    const during = await mine();
    expect(during.status).toBe("active");
    expect(Date.parse(during.accessEndsAt) - Date.parse(during.endsAt)).toBe(3 * 86_400_000);
    expect((await add()).status).toBeLessThan(300);

    await setGrace(m.tierId, 0);
    expect((await mine()).status).toBe("expired");
    const after = await add();
    expect(after.status).toBe(409);
    expect(JSON.stringify(after.json)).toMatch(/Gold/);
  });
});
