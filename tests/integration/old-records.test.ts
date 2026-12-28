import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteOldRecords } from "@/lib/cron/old-records";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Page views past 13 months and Stripe contents past 90 days go; everything
 * newer stays (D77). The rows here are dated so that only they can be old enough
 * in a database that has been swept.
 */

const cleanup = new Cleanup();
const client = new Client();
const stamp = Date.now();
const NOW = new Date();
let siteId: number;
let slug: string;

const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const view = (days: number, path: string) =>
  sql`insert into agent_traffic (site_id, path, agent_name, created_at) values (${siteId}, ${path}, 'Claude', ${ago(days)})`;
const event = (name: string, days: number, status = "processed") =>
  sql`insert into stripe_webhook_events (id, type, livemode, status, detail, payload, received_at, processed_at)
    values (${`evt_old_${stamp}_${name}`}, 'invoice.paid', false, ${status}, 'what happened', ${sql.json({ name })}, ${ago(days)}, ${ago(days)})`;
const events = async () =>
  Object.fromEntries(
    (await sql`select id, payload, status, detail from stripe_webhook_events where id like ${`evt_old_${stamp}_%`}`).map((r) => [
      (r.id as string).split("_").at(-1),
      r,
    ]),
  );

beforeAll(async () => {
  const { email } = await signUpMerchant(client, "old-records");
  cleanup.merchantEmails.push(email);
  const orgId = (await client.get("/api/me")).json.org.id;
  const store = await createTestStore(cleanup, "old-records", { orgId });
  siteId = store.site.id;
  slug = store.slug;
}, 60_000);

afterAll(async () => {
  await sql`delete from stripe_webhook_events where id like ${`evt_old_${stamp}_%`}`;
  await cleanup.run();
});

describe("clearing out old records", () => {
  it("does not count a page view that is due to go, even before it has gone", async () => {
    await Promise.all([view(500, "/a"), view(401, "/b"), view(390, "/c"), view(1, "/d")]);
    const summary = (await client.get(`/api/sites/${slug}/summary`)).json;
    expect(summary.traffic).toMatchObject({ total: 2, last7d: 1 });
    expect((await client.get("/api/overview")).json.traffic.total).toBe(2);
    const asked = (await client.get(`/api/analytics/sites/${slug}?from=2020-01-01`)).json;
    expect(asked.total).toBe(2);
    const everySite = (await client.get("/api/analytics/overview")).json;
    expect(everySite.sites).toEqual([expect.objectContaining({ siteId, total: 1, last7d: 1 })]);
  });

  it("deletes page views past 13 months, in batches, and keeps the rest", async () => {
    const result = await deleteOldRecords(NOW, { batch: 1 });
    expect(result.pageViews).toBeGreaterThanOrEqual(2);
    expect(result.finished).toBe(true);
    const left = await sql`select path from agent_traffic where site_id = ${siteId} order by path`;
    expect(left.map((r) => r.path)).toEqual(["/c", "/d"]);
  });

  it("empties Stripe's contents past 90 days and keeps the event itself", async () => {
    await Promise.all([event("old", 91), event("failed", 200, "failed"), event("new", 89)]);
    await deleteOldRecords(NOW);
    const after = await events();
    expect(after.old).toMatchObject({ payload: {}, status: "processed", detail: "what happened" });
    expect(after.failed).toMatchObject({ payload: {}, status: "failed", detail: "what happened" });
    expect(after.new.payload).toEqual({ name: "new" });
    expect((await deleteOldRecords(NOW)).stripeContents).toBe(0);
  });

  it.skipIf(!process.env.STRIPE_CONNECT_WEBHOOK_SECRET)("still knows an emptied event when Stripe sends it again", async () => {
    const body = JSON.stringify({
      id: `evt_old_${stamp}_old`,
      object: "event",
      type: "invoice.paid",
      account: "acct_old_records",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { object: { id: "in_old" } },
    });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", process.env.STRIPE_CONNECT_WEBHOOK_SECRET!).update(`${t}.${body}`).digest("hex");
    const res = await fetch(`${BASE_URL}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${sig}` },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ duplicate: true });
    expect((await events()).old.payload).toEqual({});
  });

  it("stops when its time is up, and says it is not finished", async () => {
    await view(500, "/late");
    expect(await deleteOldRecords(NOW, { budgetMs: 0 })).toEqual({ pageViews: 0, shopRecords: 0, stripeContents: 0, finished: false });
    expect(await sql`select id from agent_traffic where site_id = ${siteId} and path = '/late'`).toHaveLength(1);
  });

  it.skipIf(!process.env.CRON_SECRET)("runs with the nightly job", async () => {
    const res = await fetch(`${BASE_URL}/api/cron/t12-rollup`, {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect((await res.json()).oldRecords).toMatchObject({ finished: true });
    expect(await sql`select id from agent_traffic where site_id = ${siteId} and path = '/late'`).toHaveLength(0);
  });
});
