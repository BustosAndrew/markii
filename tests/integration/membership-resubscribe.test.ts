import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, sql, trackCart } from "./helpers";

/**
 * One renewing subscription per tier (§18.9): buying a membership again must not
 * charge for it twice, and buying it again after cancelling must work.
 *
 * Real test-mode Stripe throughout, because every case is about what Stripe
 * itself still holds. Opt-in, and refuses a live key:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 \
 *     vitest run --project integration membership-resubscribe
 */

const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const STRIPE_ON = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test");
/** The platform's own test-mode connected account, as `trial-holds` uses. */
const ACCOUNT = "acct_1U1bvmPA7TTkFIxl";

describe.skipIf(!STRIPE_ON)("buying a recurring membership again", () => {
  const shopper = new Client();
  const cleanup = new Cleanup();
  const customers: number[] = [];
  let siteId: number;
  let slug: string;
  let monthly: number;
  let yearly: number;
  let tierId: number;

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

  async function newCustomer() {
    const [row] = await sql`insert into customers (site_id, email)
      values (${siteId}, ${`resub-${Date.now()}-${customers.length}@markii.shop`}) returning id`;
    customers.push(row.id);
    return row.id as number;
  }

  /** A basket already claimed for this customer, as an exported storefront's is (D53). */
  async function basket(customerId: number, productId: number, variantId?: number) {
    const cart = await shopper.post(`/_sites/${slug}/api/cart`, { productId, variantId, quantity: 1 });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    await sql`update carts set customer_id = ${customerId} where token = ${cart.json.token}`;
    return cart.json.token as string;
  }

  const checkout = (cartToken: string) =>
    shopper.post(`/_sites/${slug}/api/checkout/subscription`, { cartToken });

  async function start(customerId: number, productId: number, variantId?: number) {
    const res = await checkout(await basket(customerId, productId, variantId));
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    return res.json as { subscriptionId: string; clientSecret: string };
  }

  /** What the shopper's browser does, with Stripe's own test card. */
  const pay = (clientSecret: string) =>
    stripe(`/payment_intents/${clientSecret.split("_secret_")[0]}/confirm`, "POST", {
      payment_method: "pm_card_visa",
      return_url: "https://markii.shop",
    });

  const statusOf = async (id: string) => (await stripe(`/subscriptions/${id}`)).status;

  const expectAlreadySubscribed = (res: { status: number; json: any }) => {
    expect(res.status).toBe(409);
    expect(res.json.error.details).toEqual({ reason: "already_subscribed" });
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "resub");
    siteId = store.site.id;
    slug = store.slug;
    [monthly, yearly] = [store.products[0].id, store.products[1].id];
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle)
      values (${siteId}, 'Club', 'club') returning id`;
    tierId = tier.id;
    await sql`update products set grants_tier_id = ${tierId}, grants_renewal_interval = 'month' where id = ${monthly}`;
    await sql`update products set grants_tier_id = ${tierId}, grants_renewal_interval = 'year' where id = ${yearly}`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_rs_${Date.now()}`}, ${store.site.org_id}, 'stripe', 'connected',
              ${sql.json({ accountId: ACCOUNT, chargesEnabled: "true" })})`;
  }, 120_000);

  afterAll(async () => {
    /** Deleting a Stripe customer ends their subscriptions with it. */
    const rows = await sql`select stripe_customer_id from customers where site_id = ${siteId ?? 0} and stripe_customer_id is not null`;
    const sold = new Set<string>();
    for (const r of rows) {
      const subs = await stripe(`/subscriptions?customer=${r.stripe_customer_id}&status=all&limit=100`).catch(() => ({ data: [] }));
      for (const s of subs.data) sold.add(s.items.data[0].price.product);
      await stripe(`/customers/${r.stripe_customer_id}`, "DELETE").catch(() => {});
    }
    /** The product, not the price: Stripe will not archive a product's only price. */
    for (const id of sold) await stripe(`/products/${id}`, "POST", { active: "false" }).catch(() => {});
    await cleanup.run();
  }, 120_000);

  it("gives one checkout to a double click and to a second try", async () => {
    const customer = await newCustomer();
    const token = await basket(customer, monthly);
    const [a, b] = await Promise.all([checkout(token), checkout(token)]);
    expect([a.status, b.status], JSON.stringify([a.json, b.json])).toEqual([201, 201]);
    expect(b.json.subscriptionId).toBe(a.json.subscriptionId);

    const again = await checkout(token);
    expect(again.json.subscriptionId).toBe(a.json.subscriptionId);
    expect(again.json.clientSecret).toBe(a.json.clientSecret);
  }, 120_000);

  it("refuses a paying member, on either plan, then sells again once they stop renewing", async () => {
    const customer = await newCustomer();
    const first = await start(customer, monthly);
    await pay(first.clientSecret);
    expect(await statusOf(first.subscriptionId)).toBe("active");

    /** No membership row exists: no webhook has arrived, and Stripe still knows. */
    expectAlreadySubscribed(await checkout(await basket(customer, monthly)));
    expectAlreadySubscribed(await checkout(await basket(customer, yearly)));

    await stripe(`/subscriptions/${first.subscriptionId}`, "POST", { cancel_at_period_end: "true" });
    const second = await start(customer, monthly);
    expect(second.subscriptionId).not.toBe(first.subscriptionId);
    /** The time already paid for is untouched. */
    expect(await statusOf(first.subscriptionId)).toBe("active");
  }, 180_000);

  it("opens a new one the same day the last was cancelled", async () => {
    const customer = await newCustomer();
    const first = await start(customer, monthly);
    await pay(first.clientSecret);
    /** What Markii still has on file when the cancellation happened in Stripe's dashboard. */
    await sql`insert into customer_memberships
      (customer_id, tier_id, starts_at, ends_at, source, stripe_subscription_id, stripe_account_id)
      values (${customer}, ${tierId}, now(), now() + interval '30 days', 'purchase', ${first.subscriptionId}, ${ACCOUNT})`;
    await stripe(`/subscriptions/${first.subscriptionId}`, "DELETE");

    const second = await start(customer, monthly);
    expect(second.subscriptionId).not.toBe(first.subscriptionId);
    await pay(second.clientSecret);
    expect(await statusOf(second.subscriptionId)).toBe("active");
  }, 180_000);

  it("stops an abandoned checkout for another plan from being paid later", async () => {
    const customer = await newCustomer();
    const abandoned = await start(customer, monthly);
    const chosen = await start(customer, yearly);
    expect(chosen.subscriptionId).not.toBe(abandoned.subscriptionId);

    await expect(pay(abandoned.clientSecret)).rejects.toThrow();
    await pay(chosen.clientSecret);
    expect(await statusOf(chosen.subscriptionId)).toBe("active");
    expect(await statusOf(abandoned.subscriptionId)).not.toBe("active");
  }, 180_000);

  /** What Stripe will really charge, every period. */
  const charged = async (subscriptionId: string) => {
    const { items } = await stripe(`/subscriptions/${subscriptionId}`);
    const { id, unit_amount, currency, recurring } = items.data[0].price;
    return { id, amount: unit_amount, currency, interval: recurring.interval };
  };

  it("charges the price shown now, not the one the first member paid", async () => {
    const setPrice = (cents: number) => sql`update products set price_cents = ${cents} where id = ${monthly}`;
    const [{ price_cents: before }] = await sql`select price_cents from products where id = ${monthly}`;
    const first = await charged((await start(await newCustomer(), monthly)).subscriptionId);
    expect(first).toMatchObject({ amount: before, currency: "usd", interval: "month" });
    try {
      await setPrice(before + 700);
      const raised = await charged((await start(await newCustomer(), monthly)).subscriptionId);
      expect(raised).toMatchObject({ amount: before + 700, interval: "month" });

      await sql`update products set grants_renewal_interval = 'year' where id = ${monthly}`;
      const longer = await charged((await start(await newCustomer(), monthly)).subscriptionId);
      expect(longer).toMatchObject({ amount: before + 700, interval: "year" });
    } finally {
      await setPrice(before);
      await sql`update products set grants_renewal_interval = 'month' where id = ${monthly}`;
    }
    /** Back to the first price: the same one on Stripe, not a copy. */
    expect(await charged((await start(await newCustomer(), monthly)).subscriptionId)).toEqual(first);
  }, 180_000);

  it("charges each option its own price, and one option at a time", async () => {
    const option = async (title: string, price: number) => {
      const [v] = await sql`insert into variants (product_id, title, option_values, price_minor, inventory_policy)
        values (${yearly}, ${title}, ${sql.json({ Plan: title })}, ${price}, 'continue') returning id`;
      cleanup.variantIds.push(v.id);
      return v.id as number;
    };
    /** In the cart before the product had options, so it names none. */
    const stale = await basket(await newCustomer(), yearly);
    const [solo, family] = [await option("Solo", 3000), await option("Family", 7000)];

    const refused = await checkout(stale);
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);

    for (const [variant, amount] of [[solo, 3000], [family, 7000]]) {
      const sub = await start(await newCustomer(), yearly, variant);
      expect(await charged(sub.subscriptionId)).toMatchObject({ amount, interval: "year" });
    }

    const both = await basket(await newCustomer(), yearly, solo);
    const added = await shopper.patch(`/_sites/${slug}/api/cart/${both}`, { add: { productId: yearly, variantId: family } });
    expect(added.json.lines).toHaveLength(2);
    expect((await checkout(both)).status).toBe(409);
  }, 180_000);

  it("replaces a price whose product the merchant archived in Stripe", async () => {
    const first = await start(await newCustomer(), monthly);
    const { items } = await stripe(`/subscriptions/${first.subscriptionId}`);
    await stripe(`/products/${items.data[0].price.product}`, "POST", { active: "false" });
    const next = await charged((await start(await newCustomer(), monthly)).subscriptionId);
    expect(next.id).not.toBe(items.data[0].price.id);
    expect(next.amount).toBe(items.data[0].price.unit_amount);
  }, 180_000);
});
