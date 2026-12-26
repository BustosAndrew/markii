import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepAbandonedCarts } from "@/lib/email/abandoned-carts";
import { Cleanup, createTestStore, sql } from "./helpers";

/**
 * Who gets an abandoned cart reminder, and that one store cannot hold up another
 * (D102). Calls the sweep itself with a fake sender, so nothing is emailed;
 * `abandoned-cart.test.ts` covers the real send.
 */

const cleanup = new Cleanup();
let store: Awaited<ReturnType<typeof createTestStore>>;
let paused: typeof store;
let n = 0;

type Mail = { to: string; text: string };
type Intent = { ok: true; status: string; paid: boolean } | { ok: false; reason: string; gone?: boolean };

/** One run, and who it wrote to. */
async function run(opts: { intent?: Intent; budgetMs?: number } = {}) {
  const send = vi.fn<(orgId: string, mail: Mail) => Promise<object>>(async () => ({ sent: true, provider: "ses", id: "test" }));
  const intentOf = vi.fn(async () => opts.intent ?? { ok: false, reason: "not asked for" });
  const result = await sweepAbandonedCarts(new Date(), { send: send as never, intentOf: intentOf as never, budgetMs: opts.budgetMs });
  return { result, intentOf, to: send.mock.calls.map(([, m]) => m.to).filter((to) => to.endsWith("@sweep.example")).sort() };
}

const email = (name: string) => `${name}-${n++}@sweep.example`;

async function cart(to: string, opts: { site?: typeof store; quietHours?: number; empty?: boolean; productId?: number; customerId?: number } = {}) {
  const site = opts.site ?? store;
  const quiet = opts.quietHours ?? 3;
  const [c] = await sql`insert into carts (token, site_id, email, customer_id, expires_at, created_at, updated_at)
    values (${`sweep_${Date.now()}_${n++}`}, ${site.site.id}, ${to}, ${opts.customerId ?? null}, now() + interval '10 days',
      now() - make_interval(hours => ${quiet + 1}), now() - make_interval(hours => ${quiet})) returning id`;
  if (!opts.empty) {
    await sql`insert into cart_lines (cart_id, product_id, quantity, unit_price_minor_at_add)
      values (${c.id}, ${opts.productId ?? site.products[0].id}, 1, 1400)`;
  }
  return c.id as number;
}
const customer = async (to: string) =>
  (await sql`insert into customers (site_id, email) values (${store.site.id}, ${to}) returning id`)[0].id as number;
async function order(opts: { email?: string; customerId?: number; hoursAgo?: number; status?: string }) {
  const [o] = await sql`insert into orders (site_id, product_id, customer_id, status, amount_cents, currency, provider, email, created_at)
    values (${store.site.id}, ${store.products[1].id}, ${opts.customerId ?? null}, ${opts.status ?? "success"}, 1900, 'USD', 'stripe', ${opts.email ?? null},
      now() - make_interval(hours => ${opts.hoursAgo ?? 1})) returning id`;
  cleanup.orderIds.push(o.id);
}
const claimed = async (id: number) => (await sql`select abandoned_mail_sent_at from carts where id = ${id}`)[0].abandoned_mail_sent_at !== null;

beforeAll(async () => {
  store = await createTestStore(cleanup, "sweep");
  paused = await createTestStore(cleanup, "sweep-paused");
  await sql`update sites set abandoned_cart_emails = true where id in (${store.site.id}, ${paused.site.id})`;
  await sql`update sites set status = 'paused' where id = ${paused.site.id}`;
});
beforeEach(async () => {
  await sql`delete from checkout_sessions where site_id in (${store.site.id}, ${paused.site.id})`;
  await sql`delete from carts where site_id in (${store.site.id}, ${paused.site.id})`;
});
afterAll(() => cleanup.run());

describe("abandoned cart reminders", () => {
  it("are not held up by a store that is offline, or by empty carts", async () => {
    // More than one run used to take, all older than the cart that should be mailed.
    await sql`with c as (insert into carts (token, site_id, email, expires_at, updated_at)
        select 'sweep_off_' || ${Date.now()}::text || g, ${paused.site.id}, 'off' || g || '@sweep.example', now() + interval '10 days', now() - interval '20 hours'
        from generate_series(1, 220) g returning id)
      insert into cart_lines (cart_id, product_id, quantity, unit_price_minor_at_add) select id, ${paused.products[0].id}, 1, 1400 from c`;
    await sql`insert into carts (token, site_id, email, expires_at, updated_at)
      select 'sweep_empty_' || ${Date.now()}::text || g, ${store.site.id}, 'empty' || g || '@sweep.example', now() + interval '10 days', now() - interval '20 hours'
      from generate_series(1, 220) g`;
    const ada = email("ada");
    const id = await cart(ada);

    const { to, result } = await run();
    expect(to).toEqual([ada]);
    expect(result).toMatchObject({ failed: 0, unfinished: null });
    expect(await claimed(id)).toBe(true);
    // The offline store's stay as they were, so they still go if it comes back in time.
    const [{ held }] = await sql`select count(*)::int as held from carts where site_id = ${paused.site.id} and abandoned_mail_sent_at is null and status = 'open'`;
    expect(held).toBe(220);
    expect((await run()).to).toEqual([]);
  });

  it("reach every cart of a busy store in one run, and say so when time runs out", async () => {
    const all = [];
    for (let i = 0; i < 60; i++) {
      const to = email("busy");
      all.push(to);
      await cart(to);
    }
    const none = await run({ budgetMs: 0 });
    expect(none.to).toEqual([]);
    expect(none.result.unfinished).toMatch(/Ran out of time/);
    expect((await run()).to).toEqual(all.sort());
  });

  it("do not go to someone who bought from another cart in the last day", async () => {
    const [byEmail, byAccount, longAgo, failed] = ["email", "account", "old", "failed"].map(email);
    const account = await customer(byAccount);
    for (const to of [byEmail, longAgo, failed]) await cart(to);
    await cart(`other-${byAccount}`, { customerId: account });
    await order({ email: byEmail.toUpperCase() });
    await order({ customerId: account });
    await order({ email: longAgo, hoursAgo: 48 });
    await order({ email: failed, status: "failed" });
    expect((await run()).to).toEqual([longAgo, failed].sort());
  });

  it("do not go to someone who has just joined what the cart sells", async () => {
    const [joined, member] = ["joined", "member"].map(email);
    const [tier] = await sql`insert into membership_tiers (site_id, name, handle) values (${store.site.id}, 'Club', ${`club-${Date.now()}`}) returning id`;
    const pass = store.products[2].id;
    await sql`update products set grants_tier_id = ${tier.id} where id = ${pass}`;
    for (const [to, updated] of [[joined, "0 hours"], [member, "30 days"]] as const) {
      const who = await customer(to);
      await sql`insert into customer_memberships (customer_id, tier_id, source, stripe_subscription_id, updated_at)
        values (${who}, ${tier.id}, 'purchase', ${`sub_${to}`}, now() - ${updated}::interval)`;
      await cart(to, { customerId: who, productId: pass });
    }
    // A member of old may be coming back to renew.
    expect((await run()).to).toEqual([member]);
  });

  it("go once a day to one person, for the last cart they used", async () => {
    const [two, busy] = ["two", "busy"].map(email);
    const older = await cart(two, { quietHours: 9 });
    const newer = await cart(two.toUpperCase(), { quietHours: 2 });
    await cart(busy, { quietHours: 9 });
    await cart(busy, { quietHours: 0 });
    const first = await run();
    expect(first.result.sent).toBe(1);
    expect(await claimed(newer)).toBe(true);
    expect(await claimed(older)).toBe(false);
    expect((await run()).result.sent).toBe(0);
  });

  it("wait while a payment for the cart may still go through", async () => {
    const to = email("paying");
    const id = await cart(to);
    await sql`insert into integrations (id, org_id, provider, status, config) values (${`int_sweep_${Date.now()}`}, ${store.orgId}, 'stripe', 'connected', ${sql.json({ accountId: "acct_sweep" })})`;
    await sql`insert into checkout_sessions (id, cart_id, site_id, email, provider, status, payment_reference, stripe_account_id, subtotal_minor, total_minor, currency, expires_at)
      values (${`cs_sweep_${Date.now()}`}, ${id}, ${store.site.id}, ${to}, 'stripe', 'expired', 'pi_sweep', 'acct_sweep', 1400, 1400, 'USD', now())`;
    for (const intent of [
      { ok: true, status: "processing", paid: false },
      { ok: true, status: "succeeded", paid: true },
      { ok: false, reason: "Stripe did not answer" },
    ] as Intent[]) {
      const waited = await run({ intent });
      expect(waited.intentOf).toHaveBeenCalledWith("acct_sweep", "pi_sweep");
      expect(waited.to, JSON.stringify(intent)).toEqual([]);
      expect(await claimed(id)).toBe(false);
    }
    expect((await run({ intent: { ok: true, status: "requires_payment_method", paid: false } })).to).toEqual([to]);
  });
});
