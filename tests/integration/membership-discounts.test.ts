import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sweepFirstChargeReminders } from "@/lib/commerce/first-charge-reminders";
import { confirmJoining } from "@/lib/commerce/join-confirmations";
import { Cleanup, Client, createTestStore, sql, trackCart } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * What a member of a renewing membership is really charged, first payment and
 * renewals, with a discount (D94) and with Stripe Tax (§18.6).
 *
 * Real test-mode Stripe: the shopper pays with Stripe's test card, a test clock
 * moves a month on, and Stripe's own invoices are handed to the webhook signed as
 * Stripe signs them. **Runs on the platform's own test account**, the one with
 * Stripe Tax active, and registers it in Colorado for as long as the test takes.
 * Opt-in, and refuses a live key:
 *
 *   MARKII_STRIPE_TESTS=1 pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 \
 *     vitest run --project integration membership-discounts
 */

const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const SECRET = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
const STRIPE_ON = process.env.MARKII_STRIPE_TESTS === "1" && KEY.startsWith("sk_test") && SECRET !== "";
const PRICE = 3800;
const DENVER = { line1: "1437 Bannock St", city: "Denver", province: "CO", postalCode: "80202", country: "US" };

describe.skipIf(!STRIPE_ON)("what a renewing membership charges", () => {
  const shopper = new Client();
  const cleanup = new Cleanup();
  const clocks: string[] = [];
  const events: string[] = [];
  const archived = new Set<string>();
  const coupons = new Set<string>();
  let account: string;
  let registration: string;
  let siteId: number;
  let slug: string;
  let productId: number;
  let tierId: number;

  async function stripe(path: string, body?: Record<string, string>, method = body ? "POST" : "GET") {
    const res = await fetch(`https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${KEY}`,
        "Stripe-Version": "2026-07-29.dahlia",
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: body ? new URLSearchParams(body).toString() : undefined,
    });
    const json = await res.json();
    if (json.error) throw new Error(`${path}: ${json.error.message}`);
    return json;
  }

  /** A shopper whose Stripe customer lives on a test clock, so a month can pass. */
  async function newMember() {
    const clock = await stripe("/test_helpers/test_clocks", { frozen_time: String(Math.floor(Date.now() / 1000)) });
    clocks.push(clock.id);
    const email = `renew-${Date.now()}-${clocks.length}@markii.shop`;
    const onStripe = await stripe("/customers", { email, test_clock: clock.id });
    const [row] = await sql`insert into customers (site_id, email, stripe_customer_id)
      values (${siteId}, ${email}, ${onStripe.id}) returning id`;
    return { id: row.id as number, clock: clock.id as string, start: clock.frozen_time as number };
  }

  async function discount(code: string, renewing: "first" | "every", usageLimit: number | null = null, bps = 1000) {
    const [d] = await sql`insert into discounts (site_id, code, title, type, currency, percentage_bps, renewing_memberships, usage_limit)
      values (${siteId}, ${code}, ${code}, 'percentage', 'USD', ${bps}, ${renewing}, ${usageLimit}) returning id`;
    cleanup.discountIds.push(d.id);
    return d.id as number;
  }

  async function basket(customerId: number, code?: string, address?: typeof DENVER) {
    const made = await shopper.post(`/_sites/${slug}/api/cart`, { productId, quantity: 1 });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const token = made.json.token as string;
    await trackCart(cleanup, token);
    await sql`update carts set customer_id = ${customerId} where token = ${token}`;
    if (address) await shopper.patch(`/_sites/${slug}/api/cart/${token}`, { shippingAddress: address });
    if (code) await shopper.post(`/_sites/${slug}/api/cart/${token}/discount`, { code });
    return (await shopper.get(`/_sites/${slug}/api/cart/${token}`)).json;
  }

  const invoicesOf = async (subscription: string) =>
    (await stripe(`/invoices?subscription=${subscription}&limit=10&expand[]=data.discounts.source.coupon`)).data as any[];

  /** Subscribes and pays, as the shopper's browser does. Returns the invoice Stripe charged. */
  async function join(token: string) {
    const res = await shopper.post(`/_sites/${slug}/api/checkout/subscription`, { cartToken: token });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    await stripe(`/payment_intents/${res.json.clientSecret.split("_secret_")[0]}/confirm`, {
      payment_method: "pm_card_visa",
      return_url: "https://markii.shop",
    });
    const subscription = await stripe(`/subscriptions/${res.json.subscriptionId}`);
    expect(subscription.status).toBe("active");
    archived.add(subscription.items.data[0].price.product);
    const [invoice] = await invoicesOf(subscription.id);
    expect(invoice.status).toBe("paid");
    return { subscription: subscription.id as string, invoice, answer: res.json };
  }

  /** Moves the clock past the renewal and the hour Stripe waits before charging it. */
  async function advance(member: { clock: string }, to: number) {
    await stripe(`/test_helpers/test_clocks/${member.clock}/advance`, { frozen_time: String(to) });
    await expect
      .poll(async () => (await stripe(`/test_helpers/test_clocks/${member.clock}`)).status, { timeout: 90_000, interval: 2_000 })
      .toBe("ready");
  }

  /**
   * Stops first in the hour between Stripe drafting the renewal and charging it, and
   * delivers the event it sends then. Returns what the card statement says as well.
   */
  async function renewAsDrafted(member: { clock: string; start: number }, subscription: string) {
    const end = (await stripe(`/subscriptions/${subscription}`)).items.data[0].current_period_end as number;
    await advance(member, end + 300);
    const [draft] = await invoicesOf(subscription);
    expect(draft.status).toBe("draft");
    await deliver(draft, "invoice.created");
    const invoice = await renew(member, subscription);
    const paid = await stripe(`/invoices/${invoice.id}?expand[]=payments.data.payment.payment_intent`);
    const charge = await stripe(`/charges/${paid.payments.data[0].payment.payment_intent.latest_charge}`);
    return { invoice, statement: charge.calculated_statement_descriptor as string };
  }

  async function renew(member: { clock: string; start: number }, subscription: string) {
    await advance(member, member.start + 32 * 86_400);
    const invoices = await invoicesOf(subscription);
    expect(invoices).toHaveLength(2);
    expect(invoices[0].status).toBe("paid");
    return invoices[0];
  }

  async function deliver(invoice: any, type = "invoice.paid") {
    const id = `evt_disc_${Date.now()}_${events.length}`;
    events.push(id);
    const body = JSON.stringify({
      id, type, created: Math.floor(Date.now() / 1000), livemode: false, account, data: { object: invoice },
    });
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body,
    });
    expect(res.status, await res.clone().text()).toBe(200);
  }

  /** The two emails a new member gets (D116, D117), from what Stripe really answers and with the sending left out. */
  function memberMail(subscription: string) {
    const texts: string[] = [];
    const send = async (_org: string, mail: { text?: string }) => (
      texts.push(mail.text ?? ""), { sent: true as const, provider: "ses" as const, id: "x" }
    );
    const row = async () => (await sql`select m.id, m.first_charge_at, m.join_mail_due_at, c.email from customer_memberships m
      join customers c on c.id = m.customer_id where m.stripe_subscription_id = ${subscription}`)[0];
    return {
      texts,
      row,
      confirm: async () => confirmJoining((await row()).id, new Date(Date.now() + 3_600_000), { send }),
      /** What the webhook did by itself: it tries at once, and here there is no mail service to take it. */
      triedAtOnce: async () => {
        const { email } = await row();
        await expect
          .poll(async () => (await sql`select 1 from email_deliveries where to_email = ${email} and template = 'membership_joined'`).length, { timeout: 15_000 })
          .toBe(1);
      },
      remind: async (at: number) =>
        sweepFirstChargeReminders(new Date(at), { onlyOrgId: (await sql`select org_id from sites where id = ${siteId}`)[0].org_id, send }),
    };
  }
  const dollars = (minor: number) => `$${(minor / 100).toFixed(2)}`;

  beforeAll(async () => {
    account = (await stripe("/account")).id;
    registration = (
      await stripe("/tax/registrations", {
        country: "US",
        "country_options[us][state]": "CO",
        "country_options[us][type]": "state_sales_tax",
        active_from: "now",
      })
    ).id;
    const store = await createTestStore(cleanup, "renewdisc");
    siteId = store.site.id;
    slug = store.slug;
    productId = store.products[2].id;
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${siteId}, 'Club', 'club') returning id`;
    tierId = tier.id;
    await sql`update products set grants_tier_id = ${tierId}, grants_renewal_interval = 'month', price_cents = ${PRICE} where id = ${productId}`;
    await sql`insert into integrations (id, org_id, provider, status, config)
      values (${`int_rd_${Date.now()}`}, ${store.site.org_id}, 'stripe', 'connected',
              ${sql.json({ accountId: account, chargesEnabled: "true" })})`;
  }, 120_000);

  afterAll(async () => {
    if (registration) await stripe(`/tax/registrations/${registration}`, { expires_at: "now" }).catch((e) => console.error(e));
    /** Takes its customers and their subscriptions with it. */
    for (const id of clocks) await stripe(`/test_helpers/test_clocks/${id}`, undefined, "DELETE").catch(() => {});
    for (const id of coupons) await stripe(`/coupons/${id}`, undefined, "DELETE").catch(() => {});
    for (const id of archived) await stripe(`/products/${id}`, { active: "false" }).catch(() => {});
    if (events.length) await sql`delete from stripe_webhook_events where id in ${sql(events)}`;
    await cleanup.run();
  }, 120_000);

  it.each([
    ["first", 3420, 3800],
    ["every", 3420, 3420],
  ] as const)("takes a discount off %s payment(s), at Stripe as in the cart", async (renewing, first, later) => {
    const code = `RENEW${renewing.toUpperCase()}`;
    const discountId = await discount(code, renewing, 1);
    coupons.add(`markii_${discountId}_${renewing === "every" ? "forever" : "once"}_usd_380`);
    const member = await newMember();

    const cart = await basket(member.id, code);
    expect(cart).toMatchObject({ totalMinor: first, renewal: { interval: "month", amountMinor: later } });
    const joined = await join(cart.token);
    expect(joined.answer).toMatchObject({ amountMinor: first, renewalAmountMinor: later });
    expect(joined.invoice.amount_paid).toBe(first);

    /** Twice, as Stripe may: one membership, one use of the code. */
    await deliver(joined.invoice);
    await deliver(joined.invoice);
    const [before] = await sql`select ends_at from customer_memberships where customer_id = ${member.id} and tier_id = ${tierId}`;
    expect(before).toBeDefined();
    const used = () => sql`select customer_id, order_id, stripe_subscription_id, amount_minor
      from discount_redemptions where discount_id = ${discountId}`;
    const once = [{ customer_id: member.id, order_id: null, stripe_subscription_id: joined.subscription, amount_minor: 380 }];
    expect([...(await used())]).toEqual(once);

    const mail = memberMail(joined.subscription);
    await mail.triedAtOnce();
    expect(await mail.confirm()).toEqual({ result: "sent" });
    expect(mail.texts[0]).toContain(`You paid ${dollars(first)}`);
    expect(mail.texts[0]).toContain(`we will charge you ${dollars(later)}, and then again every month`);
    /** Only a price that is about to go up is worth a reminder. */
    const chargeAt = (await stripe(`/subscriptions/${joined.subscription}`)).items.data[0].current_period_end * 1000;
    expect(await mail.remind(chargeAt - 7 * 86_400_000)).toMatchObject({ sent: renewing === "first" ? 1 : 0, problems: [] });
    if (renewing === "first") {
      expect(new Date((await mail.row()).first_charge_at).getTime()).toBe(chargeAt);
      expect(mail.texts[1]).toContain(`We will then charge you ${dollars(later)}`);
    }

    /** Its one use is spent, so the next shopper is refused it. */
    const next = await basket((await newMember()).id, code);
    expect(next.totalMinor).toBe(PRICE);

    const { invoice: renewal, statement } = await renewAsDrafted(member, joined.subscription);
    expect(renewal.amount_paid).toBe(later);
    /** Only the first charge at the full price says so, with the store's own name in front (D118). */
    if (renewing === "first") expect(statement).toMatch(/^\S.{0,9}\* TRIAL OVER$/);
    else expect(statement).not.toContain("TRIAL");
    await deliver(renewal);
    const [after] = await sql`select ends_at from customer_memberships where customer_id = ${member.id} and tier_id = ${tierId}`;
    expect(new Date(after.ends_at).getTime()).toBeGreaterThan(new Date(before.ends_at).getTime());
    expect((await mail.row()).first_charge_at).toBeNull();
    /** A renewal is not another use. */
    expect([...(await used())]).toEqual(once);
    const metered = await sql`select amount_minor from usage_records where site_id = ${siteId} and dedupe_key in ${sql([
      `renewal:${joined.invoice.id}`,
      `renewal:${renewal.id}`,
    ])} order by occurred_at`;
    expect(metered.map((m) => Number(m.amount_minor))).toEqual([first, later]);
  }, 180_000);

  /**
   * A free first month (D114). Stripe starts a subscription with nothing to pay at
   * once, so what matters is that there is none until a card is saved, and that the
   * same card is charged a month later. With tax, which is nothing on nothing.
   */
  it("starts free only once a card is saved, once per person, and charges it a month later", async () => {
    await sql`insert into tax_settings (site_id, provider, prices_include_tax, default_tax_code)
      values (${siteId}, 'stripe', false, 'txcd_99999999')
      on conflict (site_id) do update set provider = 'stripe', prices_include_tax = false, default_tax_code = 'txcd_99999999', updated_at = now()`;
    try {
      const discountId = await discount("FREEMONTH", "first", null, 10000);
      coupons.add(`markii_${discountId}_once_usd_${PRICE}`);
      const member = await newMember();
      const cart = await basket(member.id, "FREEMONTH", DENVER);
      expect(cart, JSON.stringify(cart.rejectedCodes)).toMatchObject({ totalMinor: 0, totalState: "final", renewal: { interval: "month", amountMinor: PRICE } });

      const [{ stripe_customer_id: stripeId }] = await sql`select stripe_customer_id from customers where id = ${member.id}`;
      const subscriptions = async () => (await stripe(`/subscriptions?customer=${stripeId}&status=all`)).data as any[];
      const go = (setupIntentId?: string, token = cart.token) =>
        shopper.post(`/_sites/${slug}/api/checkout/subscription`, { cartToken: token, ...(setupIntentId ? { setupIntentId } : {}) });

      const asked = await go();
      expect(asked.status, JSON.stringify(asked.json)).toBe(201);
      expect(asked.json).toMatchObject({ saveCard: true, subscriptionId: null, amountMinor: 0, renewalAmountMinor: PRICE, membershipGranted: false });
      const intent = asked.json.clientSecret.split("_secret_")[0] as string;

      // Opened and left, or claimed without a card: nothing starts.
      expect((await go(intent)).status).toBe(409);
      expect(await subscriptions()).toHaveLength(0);
      await stripe(`/setup_intents/${intent}/confirm`, { payment_method: "pm_card_visa", return_url: "https://markii.shop" });

      // Somebody else's card, and a price they were not shown.
      const other = await newMember();
      expect((await go(intent, (await basket(other.id, "FREEMONTH", DENVER)).token)).status).toBe(409);
      await sql`update products set price_cents = ${PRICE + 100} where id = ${productId}`;
      const changed = await go(intent);
      await sql`update products set price_cents = ${PRICE} where id = ${productId}`;
      expect(changed.status, JSON.stringify(changed.json)).toBe(409);
      expect(changed.json.error.details).toMatchObject({ reason: "free_start_changed" });
      expect(await subscriptions()).toHaveLength(0);

      const started = await go(intent);
      expect(started.status, JSON.stringify(started.json)).toBe(201);
      expect(started.json).toMatchObject({ saveCard: false, clientSecret: null, status: "active", amountMinor: 0 });
      // The answer was lost, so the page asks again: the same membership, not a refusal and not a second one.
      const again = await go(intent);
      expect(again.json, JSON.stringify(again.json)).toMatchObject({ subscriptionId: started.json.subscriptionId, status: "active" });
      const [made, ...more] = await subscriptions();
      expect(more).toHaveLength(0);
      archived.add(made.items.data[0].price.product);

      const used = () => sql`select customer_id, stripe_subscription_id, amount_minor from discount_redemptions where discount_id = ${discountId}`;
      const once = [{ customer_id: member.id, stripe_subscription_id: made.id, amount_minor: PRICE }];
      expect([...(await used())]).toEqual(once);

      const [invoice] = await invoicesOf(made.id);
      expect(invoice).toMatchObject({ status: "paid", total: 0, amount_paid: 0 });
      // Stripe reports a bill for nothing as paid, which is what grants the membership.
      await expect
        .poll(async () => (await stripe(`/events?type=invoice.paid&limit=50`)).data.some((e: any) => e.data.object.id === invoice.id), { timeout: 30_000, interval: 1_000 })
        .toBe(true);
      await deliver(invoice);
      const until = async () => {
        const [m] = await sql`select ends_at from customer_memberships where customer_id = ${member.id} and tier_id = ${tierId}`;
        return (new Date(m.ends_at).getTime() - member.start * 1000) / 86_400_000;
      };
      expect(await until()).toBeGreaterThan(27);
      expect(await until()).toBeLessThan(33);
      expect([...(await used())]).toEqual(once);
      expect(await sql`select 1 from usage_records where dedupe_key = ${`renewal:${invoice.id}`}`).toHaveLength(0);

      /** The reminder a week before (D116) must name what Stripe goes on to charge, tax included. */
      const mail = memberMail(made.id);
      const chargeAt = made.items.data[0].current_period_end * 1000;
      expect(new Date((await mail.row()).first_charge_at).getTime()).toBe(chargeAt);
      expect(await mail.confirm()).toEqual({ result: "sent" });
      expect((await mail.remind(chargeAt - 8 * 86_400_000)).due).toBe(0);
      expect(await mail.remind(chargeAt - 7 * 86_400_000)).toMatchObject({ due: 1, sent: 1, problems: [] });
      expect((await mail.remind(chargeAt - 6 * 86_400_000)).due).toBe(0);
      expect(mail.texts).toHaveLength(2);
      expect(mail.texts[0]).toContain("You paid nothing when you joined");

      const { invoice: renewal, statement } = await renewAsDrafted(member, made.id);
      expect(statement).toMatch(/^\S.{0,9}\* TRIAL OVER$/);
      for (const text of mail.texts) expect(text).toContain(dollars(renewal.total));
      await deliver(renewal);
      expect((await mail.row()).first_charge_at).toBeNull();
      expect(renewal.subtotal).toBe(PRICE);
      expect(renewal.total).toBeGreaterThan(PRICE);
      expect(renewal.amount_paid).toBe(renewal.total);

      // Leaving and joining again does not make another month free.
      await stripe(`/subscriptions/${made.id}`, undefined, "DELETE");
      const back = await basket(member.id, undefined, DENVER);
      const typed = await shopper.post(`/_sites/${slug}/api/cart/${back.token}/discount`, { code: "FREEMONTH" });
      expect(JSON.stringify(typed.json)).toContain("customer_limit_reached");
      expect(typed.json.discount.amountMinor).toBe(0);
    } finally {
      await sql`update tax_settings set provider = 'none' where site_id = ${siteId}`;
    }
  }, 180_000);

  /**
   * The exempt case is what proves the tax code reaches Stripe: the account's own
   * default is for something Colorado taxes, so a code left out would show as tax.
   */
  it.each([
    ["added to", false, "txcd_99999999"],
    ["already inside", true, "txcd_99999999"],
    ["not due on", false, "txcd_00000000"],
  ])("charges the tax the cart shows when tax is %s the price", async (_how, included, taxCode) => {
    await sql`insert into tax_settings (site_id, provider, prices_include_tax, default_tax_code)
      values (${siteId}, 'stripe', ${included}, ${taxCode})
      on conflict (site_id) do update set provider = 'stripe', prices_include_tax = ${included},
        default_tax_code = ${taxCode}, updated_at = now()`;
    try {
      const member = await newMember();
      const cart = await basket(member.id, undefined, DENVER);
      expect(cart.tax.state, JSON.stringify(cart.tax)).toBe("calculated");
      const joined = await join(cart.token);
      const taxed = joined.invoice.total_taxes.reduce((n: number, t: any) => n + t.amount, 0);
      if (taxCode === "txcd_00000000") expect(taxed).toBe(0);
      else expect(taxed).toBeGreaterThan(0);
      expect(joined.invoice.total).toBe(cart.totalMinor);
      expect(cart.totalMinor).toBe(included ? PRICE : PRICE + taxed);

      const renewal = await renew(member, joined.subscription);
      expect(renewal.total).toBe(joined.invoice.total);
    } finally {
      await sql`update tax_settings set provider = 'none' where site_id = ${siteId}`;
    }
  }, 180_000);
});
