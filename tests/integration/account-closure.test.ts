import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL } from "./setup";
import { Cleanup, Client, signUpMerchant, sql } from "./helpers";

/**
 * Closing an account (D70), end to end: who may, what stops, what comes back,
 * and what is left once its 30 days are up.
 */
describe("closing an account", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  const stamp = Date.now();
  const slug = `closing-${stamp}`;
  let email: string;
  let orgId: string;
  let userId: string;
  let siteId: number;
  let bearer: string;
  let orderId: number;

  const storefront = async () => (await fetch(`${BASE_URL}/_sites/${slug}/api/products`)).status;
  const erase = async () => {
    const res = await fetch(`${BASE_URL}/api/cron/account-erasure?orgId=${orgId}`, {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    return { status: res.status, json: await res.json() };
  };

  beforeAll(async () => {
    if (!process.env.CRON_SECRET) throw new Error("CRON_SECRET is required — the sweep refuses without it.");
    ({ email } = await signUpMerchant(merchant, "closing"));
    cleanup.merchantEmails.push(email);
    const me = (await merchant.get("/api/me")).json;
    orgId = me.org.id;
    userId = me.user.id;
    cleanup.orgIds.push(orgId);
    const token = await merchant.post("/api/org/tokens", { label: "x", role: "administrator" });
    expect(token.status, JSON.stringify(token.json)).toBeLessThan(300);
    bearer = token.json.token;
    const site = await merchant.post("/api/sites", { name: `Closing ${stamp}`, slug });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    siteId = site.json.id;
    // Live without the publish button, so no address is asked of a host.
    await sql`update sites set status = 'live' where id = ${siteId}`;
    [{ id: orderId }] = await sql`insert into orders (site_id, amount_cents, email) values (${siteId}, 500, 'shopper@example.com') returning id`;
    cleanup.orderIds.push(orderId);
  }, 180_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("is the owner's alone: an administrator's token cannot even propose it", async () => {
    const res = await fetch(`${BASE_URL}/api/actions/org.close?dryRun=1`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
      body: "{}",
    });
    expect(res.status).toBe(403);
  });

  it("counts first, then takes the stores offline and holds changes while everything can still be read", async () => {
    const dry = await merchant.post("/api/actions/org.close?dryRun=1", {});
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    expect(dry.json.result).toMatchObject({ closed: false, impact: { stores: 1, orders: 1, planEndsAt: null } });
    expect(await storefront()).toBe(200);

    const closed = await merchant.post("/api/actions/org.close", {});
    expect(closed.status, JSON.stringify(closed.json)).toBe(200);
    expect(await storefront()).not.toBe(200);
    const edit = await merchant.patch(`/api/sites/${siteId}`, { indexed: false });
    expect(edit.status).toBe(403);
    expect(edit.json.error.code).toBe("ACCOUNT_CLOSED");
    expect((await merchant.get("/api/me")).json.standing).toMatchObject({ state: "closed", eraseAt: closed.json.result.eraseAt });
    expect((await merchant.get("/api/orders")).status).toBe(200);
  });

  it("deletes nothing before its time, and comes back whole", async () => {
    expect((await erase()).json).toMatchObject({ due: 0, erased: 0 });
    const back = await merchant.post("/api/actions/org.reopen", {});
    expect(back.status, JSON.stringify(back.json)).toBe(200);
    expect(await storefront()).toBe(200);
    expect((await merchant.patch(`/api/sites/${siteId}`, { indexed: false })).status).toBe(200);
  });

  it("deletes everything after 30 days, the sign-in included, and keeps an empty record", async () => {
    expect((await merchant.post("/api/actions/org.close", {})).status).toBe(200);
    await sql`update organizations set closed_at = now() - interval '31 days' where id = ${orgId}`;
    expect((await merchant.post("/api/actions/org.reopen", {})).status).toBe(409);

    const swept = await erase();
    expect(swept.status).toBe(200);
    expect(swept.json, JSON.stringify(swept.json)).toMatchObject({ due: 1, erased: 1 });
    const [org] = await sql`select name, owner_id, billing_email, erased_at from organizations where id = ${orgId}`;
    expect(org).toMatchObject({ name: "Closed account", owner_id: "", billing_email: "" });
    expect(org.erased_at).toBeTruthy();
    expect((await sql`select 1 from sites where org_id = ${orgId}`).length).toBe(0);
    expect((await sql`select 1 from orders where id = ${orderId}`).length).toBe(0);
    expect((await sql`select 1 from action_invocations where org_id = ${orgId}`).length).toBe(0);
    expect((await sql`select 1 from auth.users where id = ${userId}`).length).toBe(0);
    expect((await merchant.get("/api/me")).status).toBe(401);
  });
});
