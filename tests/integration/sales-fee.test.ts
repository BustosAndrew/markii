import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackCart, trackOrderCascade } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Markii's sales fee (D59): out of each card payment above the threshold, or on a
 * monthly invoice for an Enterprise merchant who chose it.
 *
 * What only a real request can show is that one sale is never charged twice, once
 * at checkout and again when the month closes. The payments themselves need
 * Stripe, so that half is opt-in: `MARKII_STRIPE_TESTS=1`, test mode only.
 */
const CONNECTED_ACCOUNT = "acct_1U1bvmPA7TTkFIxl";
const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const STRIPE_ENABLED = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test");
const CONNECT_SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const PLATFORM_SECRET = process.env.STRIPE_WEBHOOK_SECRET ?? "";
const OPERATOR_DOMAIN = (process.env.PLATFORM_OPERATOR_EMAILS ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .find((s) => s.startsWith("@"))
  ?.slice(1);

/** 500.00 a year before any fee; 1.5% physical and 3% digital above it. */
const STARTER_THRESHOLD = 50_000;
const TERMS = {
  monthlyPriceMinor: 49_900,
  gmvThresholdMinor: 200_000,
  overageRateBps: { physical: 100, digital: 100 },
  storeLimit: 40,
  media: { storageGb: 1000, monthlyEgressGb: 5000 },
  abandonedCartMaxDays: 730,
};

const now = new Date();
/** Yesterday, or January 1 on the day itself: an earlier year would not count (D120). */
const earlier = new Date(Math.max(now.getTime() - 86_400_000, Date.UTC(now.getUTCFullYear(), 0, 1)));
const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 6));

const merchant = new Client();
const shopper = new Client();
const cleanup = new Cleanup();
let orgId: string;
let store: Awaited<ReturnType<typeof createTestStore>>;
let seeded = 0;

async function seedSale(amountMinor: number, feeMinor: number | null, occurredAt = lastMonth, productClass = "physical") {
  seeded += 1;
  await sql`insert into usage_records
    (id, org_id, site_id, type, product_class, amount_minor, currency, converted_minor,
     fee_minor, fee_converted_minor, occurred_at, environment, dedupe_key)
    values (${`ur_fee_${Date.now()}_${seeded}`}, ${orgId}, ${store.site.id}, 'sale', ${productClass},
     ${amountMinor}, 'USD', ${amountMinor}, ${feeMinor}, ${feeMinor}, ${occurredAt}, 'production',
     ${`sale:fee-test:${Date.now()}:${seeded}`})`;
}
const resetLedger = async () => {
  await sql`delete from fee_assessments where org_id = ${orgId}`;
  await sql`delete from usage_records where org_id = ${orgId}`;
};
const setPlan = (planId: string, terms: typeof TERMS | null = null, collection = "per_sale") =>
  sql`update organizations set plan_id = ${planId}, fee_collection = ${collection},
    enterprise_terms = ${terms ? sql.json(terms) : null} where id = ${orgId}`;
async function closeLastMonth() {
  const res = await fetch(`${BASE_URL}/api/cron/billing?orgId=${orgId}`, {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(res.status).toBe(200);
  const [row] = await sql`select * from fee_assessments where org_id = ${orgId}`;
  return row;
}

const eventIds: string[] = [];

async function stripe<T = any>(path: string, form?: Record<string, string>, account: string | null = CONNECTED_ACCOUNT): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: form ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${KEY}`,
      "Stripe-Version": "2026-07-29.dahlia",
      ...(account ? { "Stripe-Account": account } : {}),
      ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Stripe ${path}: ${json?.error?.message}`);
  return json as T;
}

/** An event signed as Stripe signs it, carrying the object as Stripe has it now. */
async function stripeEvent(type: string, objectPath: string, account: string | null = CONNECTED_ACCOUNT) {
  const object = await stripe(objectPath, undefined, account);
  const id = `evt_fee_${Date.now()}_${eventIds.length}`;
  eventIds.push(id);
  const body = JSON.stringify({
    id, type, created: Math.floor(Date.now() / 1000), livemode: false,
    ...(account ? { account } : {}), data: { object },
  });
  const ts = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", account ? CONNECT_SECRET : PLATFORM_SECRET).update(`${ts}.${body}`, "utf8").digest("hex");
  const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${v1}` },
    body,
  });
  expect(res.status, await res.text()).toBe(200);
}
beforeAll(async () => {
  const { email } = await signUpMerchant(merchant, "sales-fee");
  cleanup.merchantEmails.push(email);
  orgId = (await merchant.get("/api/me")).json.org.id;
  store = await createTestStore(cleanup, "sales-fee", { orgId });
}, 120_000);

afterAll(async () => {
  for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
  await resetLedger();
  await cleanup.run();
}, 120_000);

describe("closing a month", () => {
  it("bills nothing more once every sale has settled its own fee", async () => {
    await resetLedger();
    await setPlan("starter");
    await seedSale(150_000, 1_500);
    const row = await closeLastMonth();
    expect(row).toMatchObject({ taken_at_sale_minor: 1_500, fee_minor: 0, billable_minor: 100_000 });
    expect(row.invoiced).toBe(true);
    expect(row.stripe_invoice_item_id).toBeNull();
  });

  it("bills only what is left of a month the change landed in", async () => {
    await resetLedger();
    await seedSale(150_000, null); // before the change: 1.5% of 1,000.00 = 15.00
    await seedSale(20_000, 300); // after it, and already paid
    expect(await closeLastMonth()).toMatchObject({ taken_at_sale_minor: 300, fee_minor: 1_500 });
  });

  it("does not bill a sale settled at zero", async () => {
    await resetLedger();
    await seedSale(150_000, 0);
    expect(await closeLastMonth()).toMatchObject({ taken_at_sale_minor: 0, fee_minor: 0 });
  });

  it("counts only the year the month belongs to", async () => {
    await resetLedger();
    await seedSale(900_000, 0, new Date(Date.UTC(lastMonth.getUTCFullYear(), 0, 1) - 1));
    await seedSale(150_000, null);
    expect(await closeLastMonth()).toMatchObject({ billable_minor: 100_000, fee_minor: 1_500, t12_net_sales_minor: 150_000 });
  });

  /**
   * The month splits what is above the line by how much of each kind was sold, and
   * the sales split it as they came. Billing each kind for its own gap would charge
   * 3.38 here for prints although the downloads already paid 6.00.
   */
  it("never bills one kind for what the other already paid", async () => {
    await resetLedger();
    await seedSale(50_000, 0);
    await seedSale(20_000, 600, lastMonth, "digital");
    await seedSale(10_000, null);
    await closeLastMonth();
    const rows = await sql`select product_class, billable_minor, fee_minor from fee_assessments
      where org_id = ${orgId} order by product_class`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { product_class: "digital", billable_minor: 7_500, fee_minor: 0 },
      { product_class: "physical", billable_minor: 22_500, fee_minor: 0 },
    ]);
  });

  it("bills the whole fee monthly for an Enterprise merchant who chose that", async () => {
    await resetLedger();
    await setPlan("enterprise", TERMS, "invoice");
    await seedSale(300_000, null);
    expect(await closeLastMonth()).toMatchObject({ taken_at_sale_minor: 0, fee_minor: 1_000 });
  });
});

describe("choosing how the fee is collected", () => {
  it("keeps the monthly invoice to Enterprise", async () => {
    await setPlan("scale");
    expect((await merchant.get("/api/me")).status).toBe(200);
    const res = await merchant.invoke("billing.setFeeCollection", { collection: "invoice" });
    expect(res.status).toBe(409);
    const [org] = await sql`select fee_collection from organizations where id = ${orgId}`;
    expect(org.fee_collection).toBe("per_sale");
  });

  it("lets Enterprise choose, reports it, and undoes it", async () => {
    await setPlan("enterprise", TERMS);
    const res = await merchant.invoke("billing.setFeeCollection", { collection: "invoice" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const sub = await merchant.get("/api/billing/subscription");
    expect(sub.json).toMatchObject({ feeCollection: "invoice", enterpriseTerms: TERMS });
    expect(sub.json.entitlements).toMatchObject({ storeLimit: 40, gmvThresholdMinor: 200_000 });
    expect((await merchant.get("/api/billing/usage")).json.feeCollection).toBe("invoice");

    const undo = await merchant.post(`/api/actions/billing.setFeeCollection/undo`, {
      invocationId: res.json.invocationId,
    });
    expect(undo.status, JSON.stringify(undo.json)).toBe(200);
    expect((await merchant.get("/api/billing/subscription")).json.feeCollection).toBe("per_sale");
  });

  it("settles an x402 sale at zero rather than leaving it for an invoice", async () => {
    await resetLedger();
    await setPlan("starter");
    await seedSale(500_000, 0, earlier);
    const cart = await shopper.post(`/_sites/${store.slug}/api/cart`, { productId: store.products[0].id, quantity: 1 });
    await trackCart(cleanup, cart.json.token);
    const path = `/_sites/${store.slug}/api/checkout/session`;
    const session = await shopper.post(path, { cartToken: cart.json.token, rail: "x402" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    const done = await shopper.post(`${path}/${session.json.id}/complete`, { paymentReference: `0xfee${Date.now()}` });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    const [row] = await sql`select fee_minor from usage_records where order_id = ${done.json.orderId}`;
    expect(row.fee_minor).toBe(0);
  });
});

describe.skipIf(!OPERATOR_DOMAIN)("Enterprise terms", () => {
  const operator = new Client();
  const note = "Agreed by email for the integration test.";

  beforeAll(async () => {
    const op = await signUpMerchant(operator, "fee-operator", { domain: OPERATOR_DOMAIN });
    cleanup.merchantEmails.push(op.email);
  }, 120_000);

  it("is Markii's to set, and never the merchant's own", async () => {
    await setPlan("scale");
    expect((await merchant.get("/api/me")).status).toBe(200);
    const own = await merchant.put(`/api/admin/orgs/${orgId}/enterprise`, { terms: TERMS, note });
    expect(own.status).toBe(403);
    expect((await merchant.invoke("platform.setEnterpriseTerms", { terms: TERMS, note })).status).toBe(403);
    const [org] = await sql`select enterprise_terms from organizations where id = ${orgId}`;
    expect(org.enterprise_terms).toBeNull();
  });

  it("offers the plan without moving the merchant onto it", async () => {
    const before = await merchant.post("/api/billing/subscription", { planId: "enterprise", interval: "month" });
    expect(before.status).toBe(409);

    const res = await operator.put(`/api/admin/orgs/${orgId}/enterprise`, { terms: TERMS, note });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const sub = await merchant.get("/api/billing/subscription");
    expect(sub.json).toMatchObject({ planId: "scale", enterpriseTerms: TERMS });
    expect((await operator.get(`/api/admin/orgs/${orgId}`)).json.enterpriseTerms).toEqual(TERMS);

    const yearly = await merchant.post("/api/billing/subscription", { planId: "enterprise", interval: "year" });
    expect(yearly.status).toBe(400);
  });

  it.skipIf(!STRIPE_ENABLED)("quotes the agreed price from a real Stripe price", async () => {
    const res = await merchant.post("/api/billing/subscription", { planId: "enterprise", interval: "month" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.result.preview.amountDueMinor - (res.json.result.preview.taxMinor ?? 0)).toBe(49_900);
  });

  it.skipIf(!STRIPE_ENABLED)("moves the merchant onto it once Stripe is paid, and reprices them only at renewal", async () => {
    const res = await merchant.post("/api/billing/subscription", { planId: "enterprise", interval: "month", confirm: true });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const { subscriptionId, clientSecret } = res.json.result;
    const planOf = async () => (await sql`select plan_id from organizations where id = ${orgId}`)[0].plan_id;
    const sub = `/subscriptions/${subscriptionId}`;
    let customer: string | undefined;
    try {
      /** Agreed and opened, but not paid for: no Enterprise yet. */
      expect(await planOf()).not.toBe("enterprise");
      const paid = await stripe(`/payment_intents/${clientSecret.split("_secret_")[0]}/confirm`,
        { payment_method: "pm_card_visa", return_url: "https://example.com" }, null);
      customer = paid.customer;
      expect(paid.amount).toBeGreaterThanOrEqual(49_900);
      await stripeEvent("customer.subscription.updated", sub, null);
      expect(await planOf()).toBe("enterprise");

      const dearer = { ...TERMS, monthlyPriceMinor: 59_900, storeLimit: 50 };
      const put = await operator.put(`/api/admin/orgs/${orgId}/enterprise`, { terms: dearer, note });
      expect(put.status, JSON.stringify(put.json)).toBe(200);
      const now = await stripe(`${sub}?expand[]=latest_invoice`, undefined, null);
      expect(now.items.data[0].price.unit_amount).toBe(59_900);
      /** Nothing raised for the difference: the last invoice is still the first one. */
      expect(now.latest_invoice.billing_reason).toBe("subscription_create");
      const pending = await stripe(`/invoiceitems?customer=${customer}&pending=true`, undefined, null);
      expect(pending.data).toEqual([]);
      expect((await merchant.get("/api/billing/subscription")).json.entitlements.storeLimit).toBe(50);
    } finally {
      customer ??= (await stripe(sub, undefined, null)).customer;
      /** Ends the subscription with it. */
      await fetch(`https://api.stripe.com/v1/customers/${customer}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${KEY}` },
      });
      await sql`update organizations set stripe_customer_id = null, stripe_subscription_id = null,
        subscription_status = null where id = ${orgId}`;
    }
  }, 60_000);

  it("will not withdraw terms from a merchant who is on them", async () => {
    await setPlan("enterprise", TERMS);
    const put = (terms: typeof TERMS | null) => operator.put(`/api/admin/orgs/${orgId}/enterprise`, { terms, note });
    expect((await put(null)).status).toBe(409);
    await setPlan("scale", TERMS);
    expect((await put(null)).status).toBe(200);
  });
});

describe.skipIf(!OPERATOR_DOMAIN)("a plan Markii gives (D178)", () => {
  const operator = new Client();
  let operatorOrg: string;
  const give = (planId: string | null, org = orgId, query = "") =>
    operator.put(`/api/admin/orgs/${org}/plan${query}`, { planId, note: "For the integration test." });
  const rowOf = async (org = orgId) => (await sql`select * from organizations where id = ${org}`)[0];

  beforeAll(async () => {
    const op = await signUpMerchant(operator, "plan-operator", { domain: OPERATOR_DOMAIN });
    cleanup.merchantEmails.push(op.email);
    operatorOrg = (await operator.get("/api/me")).json.org.id;
    await setPlan("starter");
  }, 120_000);

  afterAll(async () => {
    await sql`update organizations set plan_given_at = null, plan_id = 'starter',
      free_trial_ends_at = now() + interval '20 days' where id = ${orgId}`;
  });

  it("is Markii's to give, and never the merchant's own", async () => {
    expect((await merchant.get("/api/me")).status).toBe(200);
    expect((await merchant.put(`/api/admin/orgs/${orgId}/plan`, { planId: "scale" })).status).toBe(403);
    expect((await merchant.invoke("platform.setPlan", { planId: "scale" })).status).toBe(403);
    expect((await give("scale", orgId, "?dryRun=1")).json).toMatchObject({ ok: true, result: { given: true, planId: "scale" } });
    expect(await rowOf()).toMatchObject({ plan_id: "starter", plan_given_at: null });
  });

  it("opens an account whose free month is over, on any plan, and charges nothing", async () => {
    await sql`update organizations set free_trial_ends_at = now() - interval '1 day' where id = ${orgId}`;
    expect((await merchant.get("/api/me")).json.standing.state).toBe("expired");

    for (const planId of ["enterprise", "growth", "starter", "scale"]) {
      const res = await give(planId);
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.json.result).toMatchObject({ planId, given: true, storesOffline: false });
      expect((await merchant.get("/api/me")).json.standing.state).toBe("subscribed");
      const sub = (await merchant.get("/api/billing/subscription")).json;
      expect(sub).toMatchObject({
        planId,
        subscriptionState: { code: "given", charging: false },
        pricing: { monthlyPriceMinor: 0 },
        entitlements: { overageRateBps: { physical: 0, digital: 0 } },
      });
      expect(sub.planGivenAt).not.toBeNull();
    }
    expect((await give("scale")).status).toBe(409);
    expect((await operator.get(`/api/admin/orgs/${orgId}`)).json).toMatchObject({ planId: "scale", paidPlan: null });
  });

  it("lets nobody pay for it by mistake", async () => {
    const buy = await merchant.post("/api/billing/subscription", { planId: "growth", interval: "month", confirm: true });
    expect(buy.status, JSON.stringify(buy.json)).toBe(409);
    expect((await merchant.invoke("billing.setFeeCollection", { collection: "invoice" })).status).toBe(409);
  });

  it("takes no sales fee, however much was sold", async () => {
    await resetLedger();
    await seedSale(900_000, null);
    expect(await closeLastMonth()).toMatchObject({ fee_minor: 0, overage_rate_bps: 0 });
    expect((await merchant.get("/api/billing/usage")).json.billingStatus.charging).toBe(false);
    await resetLedger();
  });

  it("goes back to what they pay for when Markii stops, which here is nothing", async () => {
    const res = await give(null);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.result).toMatchObject({ planId: "starter", given: false, storesOffline: true });
    expect((await merchant.get("/api/me")).json.standing.state).toBe("expired");
    expect((await give(null)).status).toBe(409);
  });

  it("works on the operator's own account", async () => {
    expect((await give("enterprise", operatorOrg)).status).toBe(200);
    expect(await rowOf(operatorOrg)).toMatchObject({ plan_id: "enterprise" });
    expect((await operator.get("/api/billing/subscription")).json.entitlements.storeLimit).toBe(50);
  });

  it.skipIf(!STRIPE_ENABLED)("stops the plan they pay for from renewing, and Stripe's events do not take the given one away", async () => {
    await setPlan("starter");
    const bought = await merchant.post("/api/billing/subscription", { planId: "growth", interval: "month", confirm: true });
    expect(bought.status, JSON.stringify(bought.json)).toBe(200);
    const { subscriptionId, clientSecret } = bought.json.result;
    const sub = `/subscriptions/${subscriptionId}`;
    try {
      await stripe(`/payment_intents/${clientSecret.split("_secret_")[0]}/confirm`,
        { payment_method: "pm_card_visa", return_url: "https://example.com" }, null);
      await stripeEvent("customer.subscription.updated", sub, null);
      expect((await rowOf()).plan_id).toBe("growth");

      const res = await give("enterprise");
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.json.result.paidPlanEndsAt).toBeTruthy();
      expect((await stripe(sub, undefined, null)).cancel_at_period_end).toBe(true);
      await stripeEvent("customer.subscription.updated", sub, null);
      expect((await rowOf()).plan_id).toBe("enterprise");

      /** Stopped while the paid month still runs: they are back on what they paid for. */
      expect((await give(null)).json.result).toMatchObject({ planId: "growth", given: false, storesOffline: false });
      await give("enterprise");
      await stripeEvent("customer.subscription.deleted", sub, null);
      expect(await rowOf()).toMatchObject({ plan_id: "enterprise", stripe_subscription_id: null });
    } finally {
      const { customer } = await stripe(sub, undefined, null);
      await fetch(`https://api.stripe.com/v1/customers/${customer}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${KEY}` },
      });
      await sql`update organizations set stripe_customer_id = null, stripe_subscription_id = null,
        subscription_status = null, plan_given_at = null where id = ${orgId}`;
    }
  }, 60_000);
});

describe.skipIf(!STRIPE_ENABLED)("a card sale above the threshold", () => {
  /** Buys through the real checkout with a Stripe test card, and returns the order and its PaymentIntent. */
  async function buy(quantity: number, card = "pm_card_visa") {
    const cart = await shopper.post(`/_sites/${store.slug}/api/cart`, { productId: store.products[2].id, quantity });
    await trackCart(cleanup, cart.json.token);
    const path = `/_sites/${store.slug}/api/checkout/session`;
    const session = await shopper.post(path, { cartToken: cart.json.token, rail: "stripe" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    const [row] = await sql`select payment_reference, total_minor from checkout_sessions where id = ${session.json.id}`;
    const intent = await stripe(`/payment_intents/${row.payment_reference}/confirm`, {
      payment_method: card,
      return_url: "https://example.com",
    });
    expect(intent.status).toBe("succeeded");
    const done = await shopper.post(`${path}/${session.json.id}/complete`, { paymentReference: intent.id });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    return { orderId: done.json.orderId as number, intent, totalMinor: row.total_minor as number };
  }
  const charge = (id: string) => stripe(`/charges/${id}?expand[]=application_fee`);

  async function until<T>(what: string, read: () => Promise<T | null | undefined | false>): Promise<T> {
    for (let i = 0; i < 25; i++) {
      const value = await read();
      if (value) return value;
      await new Promise((r) => setTimeout(r, 1_000));
    }
    throw new Error(`Stripe never reported ${what}.`);
  }
  const openDispute = (chargeId: string) =>
    until<string>("a dispute", async () => (await stripe(`/disputes?charge=${chargeId}`)).data[0]?.id);
  /** Stripe's test mode decides a dispute by the evidence text it is sent. */
  async function close(dispute: string, evidence: string, outcome: string) {
    await stripe(`/disputes/${dispute}`, { "evidence[uncategorized_text]": evidence, submit: "true" });
    await until(`the dispute ${outcome}`, async () => (await stripe(`/disputes/${dispute}`)).status === outcome);
  }

  const refundedEvent = (chargeId: string) => stripeEvent("charge.refunded", `/charges/${chargeId}`);
  const ledgerFee = async (orderId: number) =>
    Number((await sql`select coalesce(sum(fee_minor), 0) as n from usage_records where order_id = ${orderId}`)[0].n);

  beforeAll(async () => {
    await sql`update sites set payment_providers = ${sql.json({ x402: false, stripe: true })} where id = ${store.site.id}`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`${orgId}-stripe`}, ${orgId}, 'stripe', 'connected',
              ${sql.json({ accountId: CONNECTED_ACCOUNT, chargesEnabled: "true" })})
      on conflict (id) do nothing`;
  });

  it("takes nothing below the threshold", async () => {
    await resetLedger();
    await setPlan("starter");
    const { orderId, intent } = await buy(1);
    expect(intent.application_fee_amount).toBeNull();
    expect(await sql`select fee_minor from usage_records where order_id = ${orderId}`).toEqual([{ fee_minor: 0 }]);
  });

  it("takes its share of the part above, charges the shopper no more, and returns it with a refund", async () => {
    await resetLedger();
    /** 450.00 sold, then 190.00: 140.00 of it is above the line, and 1.5% of that is 2.10. */
    await seedSale(STARTER_THRESHOLD - 5_000, 0, earlier);
    const { orderId, intent, totalMinor } = await buy(5);
    expect(totalMinor).toBe(19_000);
    expect(intent.amount).toBe(19_000);
    expect(intent.application_fee_amount).toBe(210);
    expect(await ledgerFee(orderId)).toBe(210);
    const events = await merchant.get(`/api/orders/${orderId}`);
    expect(JSON.stringify(events.json)).toContain("Markii's sales fee on this order was $2.10");

    const [line] = await sql`select id from order_lines where order_id = ${orderId}`;
    const refund = await merchant.invoke("orders.refund", {
      orderId,
      lines: [{ orderLineId: line.id, quantity: 2 }],
      method: "processor",
    });
    expect(refund.status, JSON.stringify(refund.json)).toBe(200);
    const after = await charge(intent.latest_charge);
    expect(after.amount_refunded).toBe(7_600);
    expect(after.application_fee.amount_refunded).toBe(84);

    /** The event arrives, twice, and records the return once. */
    await refundedEvent(intent.latest_charge);
    await refundedEvent(intent.latest_charge);
    expect(await ledgerFee(orderId)).toBe(210 - 84);
  }, 60_000);

  /** The price typed is the price charged (D136): it was a hundredth in these, and a fraction of a króna is refused. */
  it.each([
    ["ISK", 333_300, [283_300, 283_300, 283_300]],
    ["HUF", 333_333, [283_333, 283_333, 283_333]],
  ])("charges %s for what the price says, and gives it back a unit at a time", async (currency, price, units) => {
    await resetLedger();
    const productId = store.products[2].id;
    const [was] = await sql`select price_cents, currency from products where id = ${productId}`;
    await sql`update products set currency = ${currency}, price_cents = ${price} where id = ${productId}`;
    const off = await merchant.invoke("discounts.create", { siteId: store.site.id, title: `Off ${currency}`, type: "percentage", percentageBps: 1_500 });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    try {
      const { orderId, intent, totalMinor } = await buy(3);
      expect(intent).toMatchObject({ currency: currency.toLowerCase(), amount: totalMinor });
      expect(Math.abs(totalMinor - units.reduce((n, u) => n + u, 0))).toBeLessThanOrEqual(100);
      const [line] = await sql`select id from order_lines where order_id = ${orderId}`;
      for (let i = 0; i < 3; i++) {
        const refund = await merchant.invoke("orders.refund", { orderId, lines: [{ orderLineId: line.id, quantity: 1 }], method: "processor" });
        expect(refund.status, JSON.stringify(refund.json)).toBe(200);
      }
      const after = await charge(intent.latest_charge);
      expect(after).toMatchObject({ amount_refunded: totalMinor, refunded: true });
    } finally {
      await sql`update products set currency = ${was.currency}, price_cents = ${was.price_cents} where id = ${productId}`;
      await sql`delete from discounts where id = ${off.json.result.id}`;
    }
  }, 90_000);

  it("counts a sale in euros as dollars, and takes the fee in euros", async () => {
    await resetLedger();
    const productId = store.products[2].id;
    await seedSale(STARTER_THRESHOLD + 50_000, 0, earlier);
    await sql`update products set currency = 'EUR' where id = ${productId}`;
    try {
      const { orderId, intent } = await buy(1);
      expect(intent.currency).toBe("eur");
      /** Wholly above the line, so 1.5% of 38.00 however the euro stands. */
      expect(intent.application_fee_amount).toBe(57);
      const [rate] = await sql`select per_usd from exchange_rates where currency = 'EUR'`;
      const [sold] = await sql`select * from usage_records where order_id = ${orderId} and type = 'sale'`;
      expect(sold).toMatchObject({ amount_minor: 3_800, currency: "EUR", fee_minor: 57, fx_rate: rate.per_usd });
      expect(sold.converted_minor).toBe(Math.round(3_800 / Number(rate.per_usd)));
      expect(sold.fee_converted_minor).toBe(Math.round(57 / Number(rate.per_usd)));
      expect(JSON.stringify((await merchant.get(`/api/orders/${orderId}`)).json)).toContain("above your $500.00 yearly threshold");

      /** The rate moves before the refund, which still uses the sale's, so nothing is left counted. */
      await sql`update exchange_rates set per_usd = per_usd * 2 where currency = 'EUR'`;
      try {
        const [line] = await sql`select id from order_lines where order_id = ${orderId}`;
        const refund = await merchant.invoke("orders.refund", { orderId, lines: [{ orderLineId: line.id, quantity: 1 }], method: "processor" });
        expect(refund.status, JSON.stringify(refund.json)).toBe(200);
        await refundedEvent(intent.latest_charge);
      } finally {
        await sql`update exchange_rates set per_usd = ${rate.per_usd} where currency = 'EUR'`;
      }
      const [left] = await sql`select sum(converted_minor)::int as sales, sum(fee_converted_minor)::int as fees
        from usage_records where order_id = ${orderId}`;
      expect(left).toEqual({ sales: 0, fees: 0 });
    } finally {
      await sql`update products set currency = 'USD' where id = ${productId}`;
    }
  }, 60_000);

  it("returns the fee for a refund made in Stripe's own dashboard", async () => {
    const { orderId, intent } = await buy(1);
    expect(intent.application_fee_amount).toBe(57);
    await stripe("/refunds", { payment_intent: intent.id });
    expect((await charge(intent.latest_charge)).application_fee.amount_refunded).toBe(0);
    await refundedEvent(intent.latest_charge);
    expect((await charge(intent.latest_charge)).application_fee.amount_refunded).toBe(57);
    expect(await ledgerFee(orderId)).toBe(0);
  }, 60_000);

  describe("a disputed payment", () => {
    /** Buys with the card whose payment is disputed at once, and waits for Stripe to open the dispute. */
    async function buyDisputed(quantity: number) {
      const sale = await buy(quantity, "pm_card_createDispute");
      return { ...sale, dispute: await openDispute(sale.intent.latest_charge) };
    }
    const netSales = async (orderId: number) =>
      Number((await sql`select coalesce(sum(amount_minor), 0) as n from usage_records where order_id = ${orderId}`)[0].n);

    beforeAll(async () => {
      await resetLedger();
      await setPlan("starter");
      await seedSale(STARTER_THRESHOLD + 50_000, 0, earlier);
    });

    it("gives back the fee and takes the sale off once lost, and only once", async () => {
      const { orderId, intent, dispute } = await buyDisputed(2);
      expect(intent.application_fee_amount).toBe(114);

      /** Still open: the money is only held. */
      await stripeEvent("charge.dispute.closed", `/disputes/${dispute}`);
      expect(await netSales(orderId)).toBe(7_600);

      await close(dispute, "losing_evidence", "lost");
      /** The premise: Stripe leaves the fee with Markii. */
      expect((await charge(intent.latest_charge)).application_fee.amount_refunded).toBe(0);
      await stripeEvent("charge.dispute.closed", `/disputes/${dispute}`);
      await stripeEvent("charge.dispute.closed", `/disputes/${dispute}`);

      expect((await charge(intent.latest_charge)).application_fee.amount_refunded).toBe(114);
      expect(await ledgerFee(orderId)).toBe(0);
      expect(await netSales(orderId)).toBe(0);
      const rows = await sql`select amount_minor, product_class, environment from usage_records
        where order_id = ${orderId} and type = 'chargeback_lost'`;
      expect(rows).toEqual([{ amount_minor: -7_600, product_class: "physical", environment: "production" }]);
      const notes = await sql`select message from order_events
        where order_id = ${orderId} and data->>'disputeId' = ${dispute}`;
      expect(notes).toHaveLength(1);
      expect(notes[0].message).toContain("$76.00");

      /** Recording a refund afterwards, to restock, cannot take the same sale off twice. */
      const [line] = await sql`select id from order_lines where order_id = ${orderId}`;
      const refund = await merchant.invoke("orders.refund", {
        orderId, lines: [{ orderLineId: line.id, quantity: 2 }], method: "manual",
      });
      expect(refund.status, JSON.stringify(refund.json)).toBe(200);
      expect(await netSales(orderId)).toBe(0);
    }, 90_000);

    it("leaves a won dispute's sale standing", async () => {
      const { orderId, intent, dispute } = await buyDisputed(1);
      await close(dispute, "winning_evidence", "won");
      await stripeEvent("charge.dispute.closed", `/disputes/${dispute}`);
      expect(await netSales(orderId)).toBe(3_800);
      expect((await charge(intent.latest_charge)).application_fee.amount_refunded).toBe(0);
    }, 90_000);
  });

  it("leaves the payment whole for an Enterprise merchant billed monthly", async () => {
    await setPlan("enterprise", { ...TERMS, gmvThresholdMinor: 0 }, "invoice");
    const { orderId, intent } = await buy(1);
    expect(intent.application_fee_amount).toBeNull();
    expect(await sql`select fee_minor from usage_records where order_id = ${orderId}`).toEqual([{ fee_minor: null }]);
  }, 60_000);

  describe("a membership", () => {
    let customerId: number;
    let stripeCustomerId: string;
    let subscriptionId: string;
    let first: any;

    beforeAll(async () => {
      await resetLedger();
      await setPlan("starter");
      const productId = store.products[1].id;
      const [tier] = await sql`insert into membership_tiers (site_id, name, handle)
        values (${store.site.id}, 'Club', 'club') returning id`;
      await sql`update products set grants_tier_id = ${tier.id}, grants_renewal_interval = 'month' where id = ${productId}`;
      const [customer] = await sql`insert into customers (site_id, email)
        values (${store.site.id}, ${`fee-${Date.now()}@markii.shop`}) returning id`;
      customerId = customer.id;

      /** Digital sales already over the line, so the first payment carries the full 3%. */
      await sql`insert into usage_records
        (id, org_id, site_id, type, product_class, amount_minor, currency, converted_minor, fee_minor,
         occurred_at, environment, dedupe_key)
        values (${`ur_fee_d_${Date.now()}`}, ${orgId}, ${store.site.id}, 'sale', 'digital', 150000, 'USD',
         150000, 0, now() - interval '1 day', 'production', ${`sale:fee-digital:${Date.now()}`})`;

      const cart = await shopper.post(`/_sites/${store.slug}/api/cart`, { productId, quantity: 1 });
      await trackCart(cleanup, cart.json.token);
      await sql`update carts set customer_id = ${customerId} where token = ${cart.json.token}`;
      const res = await shopper.post(`/_sites/${store.slug}/api/checkout/subscription`, { cartToken: cart.json.token });
      expect(res.status, JSON.stringify(res.json)).toBe(201);
      subscriptionId = res.json.subscriptionId;
      first = await stripe(`/payment_intents/${res.json.clientSecret.split("_secret_")[0]}/confirm`, {
        payment_method: "pm_card_visa",
        return_url: "https://example.com",
      });
      stripeCustomerId = first.customer;
      await sql`insert into customer_memberships
        (customer_id, tier_id, starts_at, ends_at, source, stripe_subscription_id, stripe_account_id)
        values (${customerId}, ${tier.id}, now(), now() + interval '1 day', 'purchase', ${subscriptionId}, ${CONNECTED_ACCOUNT})`;
    }, 120_000);

    afterAll(async () => {
      if (stripeCustomerId) {
        await fetch(`https://api.stripe.com/v1/customers/${stripeCustomerId}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${KEY}`, "Stripe-Account": CONNECTED_ACCOUNT },
        });
      }
    });

    const paidFee = async (invoiceId: string) => {
      const inv = await stripe(`/invoices/${invoiceId}?expand[]=payments.data.payment.payment_intent`);
      return inv.payments.data[0].payment.payment_intent.application_fee_amount as number | null;
    };
    /** An unfinished invoice on the subscription, as a renewal is when `invoice.created` arrives. */
    async function draft() {
      await stripe("/invoiceitems", {
        customer: stripeCustomerId, subscription: subscriptionId, amount: "2000", currency: "usd",
      });
      return stripe("/invoices", {
        customer: stripeCustomerId, subscription: subscriptionId, auto_advance: "false",
      });
    }
    const renewalRow = async (invoiceId: string) => {
      const [row] = await sql`select fee_minor, environment from usage_records
        where org_id = ${orgId} and dedupe_key like ${`%${invoiceId}%`}`;
      return row;
    };

    it("takes the fee from the first payment", () => {
      expect(first.status).toBe("succeeded");
      expect(first.amount).toBe(1_900);
      expect(first.application_fee_amount).toBe(57);
    });

    it("records what Stripe really took on a payment", async () => {
      const invoice = await draft();
      await stripe(`/invoices/${invoice.id}/finalize`, {});
      await stripe(`/invoices/${invoice.id}/pay`, {});
      expect(await paidFee(invoice.id)).toBe(60);
      await stripeEvent("invoice.paid", `/invoices/${invoice.id}`);
      expect(await renewalRow(invoice.id)).toMatchObject({ fee_minor: 60 });

      /** It has no order to record a refund on, so half refunded in Stripe comes off here. */
      const paid = await stripe(`/invoices/${invoice.id}?expand[]=payments.data.payment.payment_intent`);
      const intent = paid.payments.data[0].payment.payment_intent;
      await stripe("/refunds", { payment_intent: intent.id, amount: "1000" });
      await refundedEvent(intent.latest_charge);
      await refundedEvent(intent.latest_charge);
      const rows = await sql`select type, amount_minor from usage_records
        where dedupe_key like ${`renewal_reversed:${invoice.id}:%`}`;
      expect(rows).toEqual([{ type: "refund", amount_minor: -1_000 }]);
    }, 60_000);

    it("takes a renewal off net sales when the member's bank takes it back", async () => {
      const invoice = await draft();
      await stripe(`/invoices/${invoice.id}/finalize`, {});
      const card = await stripe("/payment_methods/pm_card_createDispute/attach", { customer: stripeCustomerId });
      await stripe(`/invoices/${invoice.id}/pay`, { payment_method: card.id });
      await stripeEvent("invoice.paid", `/invoices/${invoice.id}`);
      const paid = await stripe(`/invoices/${invoice.id}?expand[]=payments.data.payment.payment_intent`);
      const dispute = await openDispute(paid.payments.data[0].payment.payment_intent.latest_charge);
      await close(dispute, "losing_evidence", "lost");
      await stripeEvent("charge.dispute.closed", `/disputes/${dispute}`);
      const rows = await sql`select type, amount_minor from usage_records
        where dedupe_key like ${`renewal_reversed:${invoice.id}:%`}`;
      expect(rows).toEqual([{ type: "chargeback_lost", amount_minor: -2_000 }]);
    }, 90_000);

    /** A test-mode renewal is no production sale, so its exact fee is zero, over the 3% the subscription carries. */
    it("sets each renewal's own fee before it is charged", async () => {
      const invoice = await draft();
      await stripeEvent("invoice.created", `/invoices/${invoice.id}`);
      await stripe(`/invoices/${invoice.id}/finalize`, {});
      await stripe(`/invoices/${invoice.id}/pay`, {});
      expect((await paidFee(invoice.id)) ?? 0).toBe(0);
      await stripeEvent("invoice.paid", `/invoices/${invoice.id}`);
      expect(await renewalRow(invoice.id)).toMatchObject({ fee_minor: 0, environment: "test" });
    }, 60_000);
  });
});
