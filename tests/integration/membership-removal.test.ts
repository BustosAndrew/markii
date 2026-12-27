import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Taking a recurring membership away stops the shopper being charged (§18.9).
 *
 * Revoking, deleting the tier, deleting the customer and deleting the store each
 * used to change Markii's row and leave the Stripe subscription billing; after a
 * revoke, the next payment even gave the access back.
 *
 * The first block needs no Stripe network. The second uses real test-mode
 * subscriptions and refuses a live key:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 \
 *     vitest run --project integration membership-removal
 */

const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const CONNECT_SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const STRIPE_ON = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test");
/** The platform's own test-mode connected account, as `trial-holds` uses. */
const ACCOUNT = "acct_1U1bvmPA7TTkFIxl";

if (!STRIPE_ON) {
  console.log("\n  membership-removal: the Stripe half is SKIPPED. Set MARKII_STRIPE_TESTS=1 with a test key.\n");
}

const merchant = new Client();
const cleanup = new Cleanup();
let orgId: string;
let siteId: number;
let grantingProductId: number;

let n = 0;
/** A store member on their own tier, renewing through `subscriptionId`. */
async function member(subscriptionId: string | null, onSite = siteId) {
  const tag = `${Date.now()}-${n++}`;
  const [tier] = await sql`insert into membership_tiers (site_id, name, handle)
    values (${onSite}, ${`Tier ${tag}`}, ${`tier-${tag}`}) returning id`;
  const [customer] = await sql`insert into customers (site_id, email)
    values (${onSite}, ${`removal-${tag}@markii.shop`}) returning id`;
  const [row] = await sql`insert into customer_memberships
    (customer_id, tier_id, starts_at, ends_at, source, stripe_subscription_id, stripe_account_id)
    values (${customer.id}, ${tier.id}, now(), now() + interval '30 days', 'purchase',
            ${subscriptionId}, ${subscriptionId ? ACCOUNT : null})
    returning id`;
  return { id: row.id as number, tierId: tier.id as number, customerId: customer.id as number };
}

/** A subscription id Stripe has never heard of. The column is unique, so never the same one twice. */
const unreachable = () => `sub_unreachable_${Date.now()}_${n}`;

const rowOf = async (id: number) =>
  (await sql`select * from customer_memberships where id = ${id}`)[0];

const act = (id: string, body: unknown, query = "") =>
  merchant.post(`/api/actions/${id}${query}`, body);

beforeAll(async () => {
  const { email } = await signUpMerchant(merchant, "memremoval");
  cleanup.merchantEmails.push(email);
  orgId = (await merchant.get("/api/me")).json.org.id;
  const store = await createTestStore(cleanup, "memremoval", { orgId });
  siteId = store.site.id;
  grantingProductId = store.products[0].id;
}, 120_000);

afterAll(async () => {
  await cleanup.run();
}, 60_000);

describe("when Stripe cannot confirm the renewal stopped", () => {
  beforeEach(async () => {
    await sql`delete from integrations where org_id = ${orgId} and provider = 'stripe'`;
  });

  const expectRefused = (r: { status: number; json: any }) => {
    expect(r.status).toBe(409);
    expect(r.json.error.details).toMatchObject({ reason: "renewal_not_stopped", renewalsLeft: 1 });
  };

  it("refuses to revoke, and leaves the access alone", async () => {
    const m = await member(unreachable());
    expectRefused(await act("memberships.revoke", { customerId: m.customerId, tierId: m.tierId }));
    const row = await rowOf(m.id);
    expect(row.revoked_at).toBeNull();
    expect(row.renewal_canceled_at).toBeNull();
  });

  it("refuses to delete the tier or the customer behind it", async () => {
    const m = await member(unreachable());
    expectRefused(await act("memberships.deleteTier", { tierId: m.tierId }));
    expectRefused(await act("customers.delete", { customerId: m.customerId }));
    expect(await rowOf(m.id)).toBeTruthy();
  });

  it("refuses to delete the store", async () => {
    const other = await createTestStore(cleanup, "memremoval2", { orgId });
    const m = await member(unreachable(), other.site.id);
    expectRefused(await merchant.del(`/api/sites/${other.slug}`));
    expect(await rowOf(m.id)).toBeTruthy();
  });

  it("previews without asking Stripe, and says how many renewals would end", async () => {
    const m = await member(unreachable());
    const res = await act("memberships.deleteTier", { tierId: m.tierId }, "?dryRun=1");
    expect(res.status).toBe(200);
    expect(res.json.result).toMatchObject({ membershipsRemoved: 1, renewalsEnded: 1 });
    expect((await rowOf(m.id)).renewal_canceled_at).toBeNull();
  });

  /** Disconnecting used to say nothing about members, who went on being charged (D138). */
  it("disconnecting Stripe says who still renews, and refuses when asked to end one it cannot reach", async () => {
    await sql`delete from customers where site_id in (select id from sites where org_id = ${orgId})`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_mrd_${Date.now()}`}, ${orgId}, 'stripe', 'connected', ${sql.json({ accountId: ACCOUNT, chargesEnabled: "true" })})`;
    const m = await member(unreachable());
    const rail = async () => (await merchant.get("/api/payments")).json.rails.find((r: any) => r.rail === "stripe");
    expect(await rail()).toMatchObject({ status: "connected", renewingMembers: 1 });

    const dry = await act("payments.disconnectRail", { rail: "stripe", renewals: "end" }, "?dryRun=1");
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    expect(await rail()).toMatchObject({ status: "connected", renewingMembers: 1 });

    const end = await merchant.del("/api/integrations/stripe?renewals=end");
    expect(end.status, JSON.stringify(end.json)).toBe(409);
    expect(await rail()).toMatchObject({ status: "connected", renewingMembers: 1 });

    const kept = await merchant.del("/api/integrations/stripe");
    expect(kept.status, JSON.stringify(kept.json)).toBe(200);
    expect(kept.json).toMatchObject({ status: "not_connected", renewingMembers: 1, renewalsEnded: 0 });
    expect(await rail()).toMatchObject({ status: "not_connected", renewingMembers: 1 });
    expect((await rowOf(m.id)).renewal_canceled_at).toBeNull();
  });

  it("still removes a membership that never renewed", async () => {
    const m = await member(null);
    const revoked = await act("memberships.revoke", { customerId: m.customerId, tierId: m.tierId });
    expect(revoked.status).toBe(200);
    expect((await rowOf(m.id)).revoked_at).not.toBeNull();
    const deleted = await act("memberships.deleteTier", { tierId: m.tierId });
    expect(deleted.json.result).toMatchObject({ deleted: true, renewalsEnded: 0 });
  });
});

describe.skipIf(!STRIPE_ON)("against real Stripe", () => {
  let priceId: string;
  let productId: string;
  let stripeCustomerId: string;
  const subscriptions: string[] = [];
  const eventIds: string[] = [];

  async function stripe(path: string, method = "GET", body?: Record<string, string>) {
    const res = await fetch(`https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${KEY}`,
        "Stripe-Account": ACCOUNT,
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: body ? new URLSearchParams(body).toString() : undefined,
    });
    const json = await res.json();
    if (json.error) throw new Error(`${path}: ${json.error.message}`);
    return json;
  }

  /** On a trial: a subscription in a billing state, with no card and no charge. */
  async function subscribe(metadata: Record<string, string> = {}) {
    const sub = await stripe("/subscriptions", "POST", {
      customer: stripeCustomerId,
      "items[0][price]": priceId,
      trial_period_days: "30",
      ...Object.fromEntries(Object.entries(metadata).map(([k, v]) => [`metadata[${k}]`, v])),
    });
    subscriptions.push(sub.id);
    return sub.id as string;
  }
  /** Read back from Stripe, not from what Markii says it did. */
  const statusOf = async (id: string) => (await stripe(`/subscriptions/${id}`)).status;

  beforeAll(async () => {
    const config = { accountId: ACCOUNT, chargesEnabled: "true" };
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_mr_${Date.now()}`}, ${orgId}, 'stripe', 'connected', ${sql.json(config)})
      on conflict (org_id, provider) do update set status = 'connected', config = ${sql.json(config)}`;
    const name = `Markii removal test ${Date.now()}`;
    productId = (await stripe("/products", "POST", { name })).id;
    priceId = (
      await stripe("/prices", "POST", {
        product: productId,
        unit_amount: "1500",
        currency: "usd",
        "recurring[interval]": "month",
      })
    ).id;
    stripeCustomerId = (await stripe("/customers", "POST", { name })).id;
  }, 60_000);

  afterAll(async () => {
    for (const id of eventIds) await sql`delete from stripe_webhook_events where id = ${id}`;
    await sql`delete from usage_records where org_id = ${orgId}`;
    for (const id of subscriptions) await stripe(`/subscriptions/${id}`, "DELETE").catch(() => {});
    if (stripeCustomerId) await stripe(`/customers/${stripeCustomerId}`, "DELETE").catch(() => {});
    if (priceId) await stripe(`/prices/${priceId}`, "POST", { active: "false" }).catch(() => {});
    if (productId) await stripe(`/products/${productId}`, "POST", { active: "false" }).catch(() => {});
  }, 60_000);

  it("revoking ends the subscription", async () => {
    const sub = await subscribe();
    const m = await member(sub);
    const res = await act("memberships.revoke", { customerId: m.customerId, tierId: m.tierId });
    expect(res.status).toBe(200);
    expect(res.json.result).toMatchObject({ status: "revoked", renews: false });
    expect(await statusOf(sub)).toBe("canceled");
    expect((await rowOf(m.id)).renewal_canceled_at).not.toBeNull();
  }, 60_000);

  it("revoking again ends one that was revoked before and kept billing", async () => {
    const sub = await subscribe();
    const m = await member(sub);
    await sql`update customer_memberships set revoked_at = now() where id = ${m.id}`;
    const res = await act("memberships.revoke", { customerId: m.customerId, tierId: m.tierId });
    expect(res.json.result).toMatchObject({ alreadyRevoked: true, renews: false });
    expect(await statusOf(sub)).toBe("canceled");
  }, 60_000);

  it("deleting a tier, a customer and a store each end theirs", async () => {
    const other = await createTestStore(cleanup, "memremoval3", { orgId });
    const subs = [await subscribe(), await subscribe(), await subscribe()];
    const [byTier, byCustomer, byStore] = [
      await member(subs[0]),
      await member(subs[1]),
      await member(subs[2], other.site.id),
    ];

    const tier = await act("memberships.deleteTier", { tierId: byTier.tierId });
    expect(tier.json.result).toMatchObject({ deleted: true, renewalsEnded: 1 });
    const customer = await act("customers.delete", { customerId: byCustomer.customerId });
    expect(customer.json.result).toMatchObject({ deleted: true, renewalsEnded: 1 });
    expect((await merchant.del(`/api/sites/${other.slug}`)).status).toBe(200);

    for (const sub of subs) expect(await statusOf(sub)).toBe("canceled");
    for (const m of [byTier, byCustomer, byStore]) expect(await rowOf(m.id)).toBeUndefined();
  }, 90_000);

  it("disconnecting Stripe ends the renewals when asked to, and access runs on", async () => {
    await sql`delete from customers where site_id in (select id from sites where org_id = ${orgId})`;
    const subs = [await subscribe(), await subscribe()];
    const members = [await member(subs[0]), await member(subs[1])];
    const res = await merchant.del("/api/integrations/stripe?renewals=end");
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({ status: "not_connected", renewingMembers: 0, renewalsEnded: 2 });
    for (const sub of subs) expect(await statusOf(sub)).toBe("canceled");
    for (const m of members) {
      const row = await rowOf(m.id);
      expect(row.renewal_canceled_at).not.toBeNull();
      expect(row.revoked_at).toBeNull();
      expect(new Date(row.ends_at).getTime()).toBeGreaterThan(Date.now());
    }
    await sql`update integrations set status = 'connected', config = ${sql.json({ accountId: ACCOUNT, chargesEnabled: "true" })}
      where org_id = ${orgId} and provider = 'stripe'`;
  }, 90_000);

  it("finishes a removal whose subscription Stripe already cancelled", async () => {
    const sub = await subscribe();
    const m = await member(sub);
    await stripe(`/subscriptions/${sub}`, "DELETE");
    const res = await act("memberships.deleteTier", { tierId: m.tierId });
    expect(res.json.result).toMatchObject({ deleted: true });
  }, 60_000);

  /**
   * The new subscription used to inherit the old one's "cancelled" mark, so the
   * member was told it did not renew and could never stop it.
   */
  it.skipIf(!CONNECT_SECRET)("subscribing again after a cancellation renews, and can be cancelled", async () => {
    const m = await member(`sub_old_${Date.now()}`);
    await sql`update customer_memberships set revoked_at = now(), renewal_canceled_at = now() where id = ${m.id}`;
    await sql`update products set grants_tier_id = ${m.tierId} where id = ${grantingProductId}`;
    const sub = await subscribe({
      markii_customer_id: String(m.customerId),
      markii_product_id: String(grantingProductId),
    });

    const id = `evt_mr_${Date.now()}`;
    eventIds.push(id);
    const start = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id,
      type: "invoice.paid",
      created: start,
      livemode: false,
      account: ACCOUNT,
      data: {
        object: {
          id: `in_mr_${start}`,
          currency: "usd",
          subtotal: 1500,
          total_excluding_tax: 1500,
          amount_paid: 1500,
          parent: { subscription_details: { subscription: sub } },
          lines: { data: [{ period: { start, end: start + 30 * 86_400 } }] },
        },
      },
    });
    const v1 = createHmac("sha256", CONNECT_SECRET).update(`${start}.${body}`, "utf8").digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${start},v1=${v1}` },
      body,
    });
    expect(res.status).toBe(200);

    const row = await rowOf(m.id);
    expect(row.stripe_subscription_id).toBe(sub);
    expect(row.revoked_at).toBeNull();
    expect(row.renewal_canceled_at).toBeNull();

    await act("memberships.revoke", { customerId: m.customerId, tierId: m.tierId });
    expect(await statusOf(sub)).toBe("canceled");
  }, 60_000);
});
