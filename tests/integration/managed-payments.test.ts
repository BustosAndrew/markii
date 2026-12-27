import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Markii Payments (D56): the Stripe account Markii opens for a merchant, and an
 * org that can therefore hold two accounts.
 *
 * The first block needs no Stripe network. The second creates real test-mode
 * accounts and one real test charge, so it is opt-in like the other Stripe
 * files, and refuses a live key:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 \
 *     vitest run --project integration managed-payments
 *
 * **Not covered:** a merchant completing Stripe's verification. Stripe collects
 * that itself on these accounts, in its own frames, so no API call can do it.
 */

const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const CONNECT_SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const STRIPE_ON =
  process.env.MARKII_STRIPE_TESTS === "1" && (KEY.startsWith("sk_test") || KEY.startsWith("rk_test"));
if (!STRIPE_ON) {
  console.log("\n  managed-payments: the Stripe half is SKIPPED. Set MARKII_STRIPE_TESTS=1 with a test key.\n");
}

const merchant = new Client();
const cleanup = new Cleanup();
let orgId: string;
let siteId: number;
const eventIds: string[] = [];

const stripeRow = async () =>
  (await sql`select status, config from integrations where org_id = ${orgId} and provider = 'stripe'`)[0];

async function setStripe(status: string, config: Record<string, string>) {
  await sql`insert into integrations (id, org_id, provider, status, config)
    values (${`int_mp_${Date.now()}`}, ${orgId}, 'stripe', ${status}, ${sql.json(config)})
    on conflict (org_id, provider) do update set status = ${status}, config = ${sql.json(config)}`;
}

async function accountUpdated(accountId: string, chargesEnabled: boolean) {
  const id = `evt_mp_${Date.now()}_${Math.floor(Math.random() * 10_000)}`;
  eventIds.push(id);
  const body = JSON.stringify({
    id,
    type: "account.updated",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    account: accountId,
    data: {
      object: {
        id: accountId,
        charges_enabled: chargesEnabled,
        payouts_enabled: chargesEnabled,
        requirements: { currently_due: chargesEnabled ? [] : ["external_account"] },
      },
    },
  });
  const ts = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", CONNECT_SECRET).update(`${ts}.${body}`, "utf8").digest("hex");
  const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${v1}` },
    body,
  });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  const { email } = await signUpMerchant(merchant, "managedpay");
  cleanup.merchantEmails.push(email);
  orgId = (await merchant.get("/api/me")).json.org.id;
  siteId = (await createTestStore(cleanup, "managedpay", { orgId })).site.id;
}, 180_000);

afterAll(async () => {
  for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
  await sql`delete from integrations where org_id = ${orgId}`;
  await cleanup.run();
}, 120_000);

describe("rails", () => {
  /** A dry run skips step-up and human approval, so it must change nothing. It changed the wallet. */
  it("a dry run of a wallet change leaves the payout wallet alone", async () => {
    const wallet = `0x${"a".repeat(40)}`;
    const real = await merchant.invoke("payments.connectRail", { rail: "x402", config: { walletAddress: wallet } });
    expect(real.status).toBe(200);

    const dry = await merchant.invoke(
      "payments.connectRail",
      { rail: "x402", config: { walletAddress: `0x${"b".repeat(40)}` } },
      { dryRun: true },
    );
    expect(dry.status).toBe(200);
    expect(dry.json.diff[0]).toMatchObject({ path: "walletAddress", after: `0x${"b".repeat(40)}` });

    const [row] = await sql`select config from integrations where org_id = ${orgId} and provider = 'x402'`;
    expect(row.config.walletAddress).toBe(wallet);
  });

  it.skipIf(!CONNECT_SECRET)("news about the unused account never switches cards off", async () => {
    const own = `acct_own_${Date.now()}`;
    const managed = `acct_mgd_${Date.now()}`;
    await setStripe("connected", { accountId: own, chargesEnabled: "true", managedAccountId: managed });

    await accountUpdated(managed, false);
    const stripe = (await merchant.get("/api/payments")).json.rails.find((r: any) => r.rail === "stripe");
    expect(stripe).toMatchObject({
      accountId: own,
      mode: "connect_standard",
      canAcceptPayments: true,
      managed: { accountId: managed, active: false, chargesEnabled: false, requirementsDue: ["external_account"] },
    });

    await accountUpdated(own, false);
    expect((await stripeRow()).config).toMatchObject({ chargesEnabled: "false", chargesOffSince: expect.any(String) });
    await accountUpdated(own, true);
    expect((await stripeRow()).config.chargesEnabled).toBe("true");
    expect((await stripeRow()).config).not.toHaveProperty("chargesOffSince");
  });

  it("a disconnect stops card payments and keeps the account that may hold a balance", async () => {
    await setStripe("connected", { accountId: "acct_m", managedAccountId: "acct_m", chargesEnabled: "true" });
    expect((await merchant.invoke("payments.disconnectRail", { rail: "stripe" })).status).toBe(200);
    const row = await stripeRow();
    expect(row.status).toBe("not_connected");
    expect(row.config).toEqual({ managedAccountId: "acct_m" });
  });
});

async function hold(kind: "trial" | "suspended" | null) {
  await sql`update organizations set
    free_trial_ends_at = now() + ${kind === "trial" ? "-1 day" : "20 days"}::interval,
    suspended_at = ${kind === "suspended" ? new Date() : null}
    where id = ${orgId}`;
}

/** A seller's payouts and dispute deadlines do not wait for Markii's bill. */
describe("an account on hold", () => {
  afterAll(() => hold(null));

  it("still reaches Stripe's screens when the hold is an unpaid plan, and nothing else in payments", async () => {
    await hold("trial");
    const screens = await merchant.invoke("payments.openManagedSession", {});
    // Past the gate: it refuses for having no account (409), or no Stripe keys (503).
    expect([409, 503]).toContain(screens.status);

    const change = await merchant.invoke("payments.useManagedAccount", {});
    expect(change.status).toBe(402);
    expect(change.json.error.code).toBe("TRIAL_ENDED");
  });

  it("does not when Markii suspended it", async () => {
    await hold("suspended");
    const screens = await merchant.invoke("payments.openManagedSession", {});
    expect(screens.status).toBe(403);
    expect(screens.json.error.code).toBe("ACCOUNT_SUSPENDED");
  });
});

describe.skipIf(!STRIPE_ON)("against real Stripe (test mode)", () => {
  const opened: string[] = [];

  async function stripe<T = any>(
    path: string,
    init: { method?: string; form?: Record<string, string>; account?: string } = {},
  ): Promise<T> {
    const res = await fetch(`https://api.stripe.com/v1${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${KEY}`,
        ...(init.account ? { "Stripe-Account": init.account } : {}),
        ...(init.form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: init.form ? new URLSearchParams(init.form).toString() : undefined,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`Stripe ${path} -> ${res.status}: ${json?.error?.message}`);
    return json as T;
  }

  beforeAll(async () => {
    await sql`delete from integrations where org_id = ${orgId} and provider = 'stripe'`;
  });

  afterAll(async () => {
    for (const id of opened) {
      await stripe(`/accounts/${id}`, { method: "DELETE" }).catch((e) => console.warn(`left ${id}: ${e.message}`));
    }
  }, 60_000);

  it("a dry run opens nothing", async () => {
    const dry = await merchant.invoke("payments.openManagedAccount", { country: "US" }, { dryRun: true });
    expect(dry.status).toBe(200);
    expect(await stripeRow()).toBeUndefined();
  });

  it("opens an account whose losses are Stripe's, and does not claim it can take cards", async () => {
    const res = await merchant.invoke("payments.openManagedAccount", { country: "US" });
    expect(res.json.error ?? null).toBeNull();
    const id = res.json.result.managed.accountId as string;
    opened.push(id);
    expect(res.json.result).toMatchObject({ status: "connected", mode: "managed", chargesEnabled: false });

    const account = await stripe(`/accounts/${id}`);
    expect(account.controller).toMatchObject({
      fees: { payer: "account" },
      losses: { payments: "stripe" },
      requirement_collection: "stripe",
      stripe_dashboard: { type: "express" },
    });
    expect(account.metadata.markii_org_id).toBe(orgId);

    const again = await merchant.invoke("payments.openManagedAccount", { country: "US" });
    expect(again.json.result.managed.accountId).toBe(id);
  });

  it("opens Stripe's screens, even after the trial ends, and keeps the secret out of the audit log", async () => {
    await hold("trial");
    const res = await merchant.invoke("payments.openManagedSession", {});
    await hold(null);
    expect(res.json.error ?? null).toBeNull();
    expect(res.json.result.clientSecret).toMatch(/^accs_secret_/);
    const [audit] = await sql`select result from action_invocations
      where org_id = ${orgId} and action_id = 'payments.openManagedSession' order by occurred_at desc limit 1`;
    expect(JSON.stringify(audit.result)).not.toContain("accs_secret_");
  });

  it("refuses to swap a working account for one Stripe has not verified", async () => {
    const { config } = await stripeRow();
    await setStripe("connected", { ...config, accountId: "acct_own_working", chargesEnabled: "true" });
    const res = await merchant.invoke("payments.useManagedAccount", {});
    expect(res.status).toBe(409);
    expect((await stripeRow()).config.accountId).toBe("acct_own_working");
  });

  /**
   * The order was paid on one account and the store has since moved to another.
   * Before payments recorded their account, this asked the *new* account to
   * refund a charge it never took, and Stripe answered "No such payment_intent".
   */
  it("refunds an order on the account that took it, after the store has moved", async () => {
    /**
     * An account already verified in this test-mode platform. One cannot be made
     * here: Stripe lets this platform open only accounts it verifies itself.
     */
    const accounts = await stripe<{ data: { id: string; charges_enabled: boolean }[] }>("/accounts?limit=100");
    const own = accounts.data.find((a) => a.charges_enabled);
    if (!own) throw new Error("No verified connected account in this Stripe test mode to take a payment on.");

    const intent = await stripe<{ id: string; status: string }>("/payment_intents", {
      method: "POST",
      account: own.id,
      form: {
        amount: "1400",
        currency: "usd",
        payment_method: "pm_card_visa",
        "payment_method_types[]": "card",
        confirm: "true",
      },
    });
    expect(intent.status).toBe("succeeded");

    const [order] = await sql`
      insert into orders (site_id, email, status, provider, currency, amount_cents, subtotal_minor,
                          financial_status, payment_reference, stripe_account_id)
      values (${siteId}, 'buyer@markii.shop', 'success', 'stripe', 'USD', 1400, 1400,
              'paid', ${intent.id}, ${own.id})
      returning id`;
    cleanup.orderIds.push(order.id);

    const managed = opened[0];
    await setStripe("connected", { accountId: managed, managedAccountId: managed, chargesEnabled: "true" });

    const res = await merchant.invoke("orders.refund", {
      orderId: order.id,
      amountMinor: 1400,
      method: "processor",
    });
    expect(res.json.error ?? null).toBeNull();
    expect(res.json.result.moneyMoved).toBe(true);

    const refunds = await stripe<{ data: { amount: number; status: string }[] }>(
      `/refunds?payment_intent=${intent.id}`,
      { account: own.id },
    );
    expect(refunds.data).toHaveLength(1);
    expect(refunds.data[0].amount).toBe(1400);
  }, 120_000);
});
