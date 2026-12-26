import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { deleteOldCarts } from "@/lib/cron/old-carts";
import { planCatalog } from "@/lib/plans";
import { Cleanup, Client, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Carts nobody bought go once they are older than their store keeps them (D80),
 * and a cart whose checkout still matters never does: its checkouts, and the
 * record of the stock they hold, are deleted with it.
 */

const cleanup = new Cleanup();
const client = new Client();
const token = `mk_live_test_${randomUUID()}`;
const auth = { authorization: `Bearer ${token}` };
const NOW = new Date();
const maxOf = (planId: string) => planCatalog().find((p) => p.planId === planId)!.abandonedCartMaxDays;
let orgId: string;
let siteId: number;
let productId: number;
let n = 0;

const setPlan = (planId: string, terms: object | null = null) =>
  sql`update organizations set plan_id = ${planId}, enterprise_terms = ${terms ? sql.json(terms as never) : null} where id = ${orgId}`;
const keepFor = (days: number) => sql`update sites set abandoned_cart_days = ${days} where id = ${siteId}`;

/** A cart that stopped working this many days ago; negative is one that still works. */
async function cart(daysExpired: number, status = "open") {
  const [row] = await sql`insert into carts (token, site_id, email, status, currency, expires_at)
    values (${`tok_old_${randomUUID()}`}, ${siteId}, 'shopper@example.com', ${status}, 'USD', ${new Date(NOW.getTime() - daysExpired * 864e5)})
    returning id`;
  await sql`insert into cart_lines (cart_id, product_id, quantity, unit_price_minor_at_add) values (${row.id}, ${productId}, 1, 1400)`;
  return row.id as number;
}
async function checkout(cartId: number, opts: { status?: string; problem?: boolean } = {}) {
  const id = `cs_old_${Date.now()}_${n++}`;
  await sql`insert into checkout_sessions (id, cart_id, site_id, provider, status, subtotal_minor, total_minor, currency, payment_problem_at, expires_at)
    values (${id}, ${cartId}, ${siteId}, 'stripe', ${opts.status ?? "expired"}, 1400, 1400, 'USD', ${opts.problem ? NOW : null}, ${NOW})`;
  return id;
}
const left = async () => (await sql`select id from carts where site_id = ${siteId} order by id`).map((r) => r.id as number);

beforeAll(async () => {
  const store = await createTestStore(cleanup, "old-carts");
  siteId = store.site.id;
  orgId = store.site.org_id;
  productId = store.products[0].id;
  await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
    values (${`tok_${randomUUID()}`}, ${orgId}, 'cart test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
});
beforeEach(async () => {
  await sql`delete from carts where site_id = ${siteId}`;
  await setPlan("starter");
  await keepFor(30);
});
afterAll(() => cleanup.run());

describe("deleting abandoned carts", () => {
  it("deletes those past the store's choice, with their lines and checkouts, and keeps the rest", async () => {
    const [old, reminded, recent, working] = [await cart(31), await cart(31, "abandoned"), await cart(29), await cart(-1)];
    const session = await checkout(old);
    const result = await deleteOldCarts(NOW, { batch: 1 });
    expect(result.finished).toBe(true);
    expect(result.deleted).toBeGreaterThanOrEqual(2);
    expect(await left()).toEqual([recent, working]);
    expect(await sql`select id from cart_lines where cart_id in (${old}, ${reminded})`).toHaveLength(0);
    expect(await sql`select id from checkout_sessions where id = ${session}`).toHaveLength(0);
  });

  it("follows the merchant's choice up to the plan's limit, and the limit after moving down", async () => {
    await keepFor(maxOf("scale"));
    const between = await cart(maxOf("starter") + 10);
    await setPlan("scale");
    await deleteOldCarts(NOW);
    expect(await left()).toEqual([between]);
    await setPlan("starter");
    await deleteOldCarts(NOW);
    expect(await left()).toEqual([]);
    // The choice is kept, for when they move back up.
    expect((await sql`select abandoned_cart_days d from sites where id = ${siteId}`)[0].d).toBe(maxOf("scale"));
  });

  it("follows what was agreed on Enterprise", async () => {
    await keepFor(730);
    const kept = await cart(700);
    await cart(731);
    await setPlan("enterprise", {
      monthlyPriceMinor: 49_900, gmvThresholdMinor: 0, overageRateBps: { physical: 0, digital: 0 }, storeLimit: 5,
      media: { storageGb: 1, monthlyEgressGb: 1 }, abandonedCartMaxDays: 730,
    });
    await deleteOldCarts(NOW);
    expect(await left()).toEqual([kept]);
  });

  it("never deletes a cart that was bought, or whose payment is unsettled", async () => {
    const converted = await cart(900, "converted");
    const paid = await cart(900);
    await checkout(paid, { status: "completed" });
    const wrongAmount = await cart(900);
    await checkout(wrongAmount, { problem: true });
    await deleteOldCarts(NOW);
    expect(await left()).toEqual([converted, paid, wrongAmount]);
  });

  it("leaves a cart whose checkout still holds stock until that is released", async () => {
    const id = await cart(900);
    const session = await checkout(id);
    const [v] = await sql`insert into variants (product_id, title, option_values, price_minor, weight_grams, requires_shipping, inventory_policy)
      values (${productId}, 'Held', ${sql.json({ T: "Held" })}, 1400, 1, false, 'deny') returning id`;
    const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Shelf', true) returning id`;
    cleanup.variantIds.push(v.id);
    cleanup.locationIds.push(loc.id);
    await sql`insert into inventory_reservations (checkout_session_id, variant_id, location_id, quantity, expires_at)
      values (${session}, ${v.id}, ${loc.id}, 1, ${new Date(NOW.getTime() - 864e5)})`;
    await deleteOldCarts(NOW);
    expect(await left()).toEqual([id]);
    await sql`update inventory_reservations set status = 'released' where checkout_session_id = ${session}`;
    await deleteOldCarts(NOW);
    expect(await left()).toEqual([]);
  });

  it("stops when its time is up, and says it is not finished", async () => {
    const id = await cart(900);
    expect(await deleteOldCarts(NOW, { budgetMs: 0 })).toEqual({ deleted: 0, finished: false });
    expect(await left()).toEqual([id]);
  });

  it.skipIf(!process.env.CRON_SECRET)("runs with the nightly job", async () => {
    await cart(900);
    const res = await fetch(`${BASE_URL}/api/cron/t12-rollup`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    expect((await res.json()).oldCarts).toMatchObject({ finished: true });
    expect(await left()).toEqual([]);
  });
});

describe("choosing how long", () => {
  const save = (body: object) => client.call("PATCH", `/api/sites/${siteId}`, body, auth);

  it("takes a choice up to the plan's limit, and refuses more by name", async () => {
    const max = maxOf("starter");
    expect((await save({ abandonedCartDays: max })).json.abandonedCartDays).toBe(max);
    const over = await save({ abandonedCartDays: max + 1 });
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.json)).toContain(`up to ${max} days`);
    expect((await save({ abandonedCartDays: 6 })).status).toBe(400);
    await setPlan("growth");
    expect((await save({ abandonedCartDays: max + 1 })).status).toBe(200);
    expect((await client.call("GET", "/api/org", undefined, auth)).json.entitlements.abandonedCartMaxDays).toBe(maxOf("growth"));
  });

  it("still saves other settings when the plan now allows less than was chosen", async () => {
    await keepFor(maxOf("scale"));
    const res = await save({ abandonedCartDays: maxOf("scale"), newOrderEmails: false });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({ newOrderEmails: false, abandonedCartDays: maxOf("scale") });
  });
});
