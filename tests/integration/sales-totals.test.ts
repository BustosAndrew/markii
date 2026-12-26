import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/** Sales totals (D83): per currency, after refunds, and never counting x402's test money. */

const cleanup = new Cleanup();
const token = `mk_live_test_${randomUUID()}`;
let a: number;
let b: number;

const get = async (path: string) => {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { authorization: `Bearer ${token}` } });
  expect(res.status, path).toBe(200);
  return res.json();
};
const order = (siteId: number, amount: number, currency: string, over: { provider?: string; status?: string; refunded?: number; at?: string } = {}) =>
  sql`insert into orders (site_id, amount_cents, currency, provider, status, refunded_minor, created_at)
    values (${siteId}, ${amount}, ${currency}, ${over.provider ?? "stripe"}, ${over.status ?? "success"}, ${over.refunded ?? 0},
      ${over.at ?? new Date().toISOString()})`;

beforeAll(async () => {
  const first = await createTestStore(cleanup, "sales-a");
  a = first.site.id;
  b = (await createTestStore(cleanup, "sales-b", { orgId: first.orgId })).site.id;
  const stranger = (await createTestStore(cleanup, "sales-other")).site.id;
  await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
    values (${`tok_${randomUUID()}`}, ${first.orgId}, 'sales test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
  await order(a, 5000, "USD", { refunded: 1500 });
  await order(a, 2000, "USD", { at: "2026-01-10T12:00:00Z" });
  await order(a, 1500, "JPY");
  await order(a, 9000, "USD", { provider: "x402" });
  await order(a, 7000, "USDC", { provider: "x402", at: "2026-01-10T12:00:00Z" });
  await order(a, 8000, "USD", { status: "pending" });
  await order(b, 300, "USD");
  await order(stranger, 99999, "USD");
}, 60_000);
afterAll(async () => {
  await sql`delete from orders where site_id in (${a}, ${b})`;
  await cleanup.run();
});

const usd = (orderCount: number, grossMinor: number, refundedMinor: number) => ({
  currency: "USD", orderCount, grossMinor, refundedMinor, netMinor: grossMinor - refundedMinor,
});
const jpy = { currency: "JPY", orderCount: 1, grossMinor: 1500, refundedMinor: 0, netMinor: 1500 };

describe("sales totals", () => {
  it("are one amount per currency, after refunds, without test orders", async () => {
    const { finances } = await get("/api/overview");
    expect(finances).toMatchObject({ sales: [usd(3, 7300, 1500), jpy], orderCount: 4, testOrderCount: 2 });
    const store = (id: number) => finances.bySite.find((s: { siteId: number }) => s.siteId === id);
    expect(store(a)).toMatchObject({ sales: [usd(2, 7000, 1500), jpy], orderCount: 3, testOrderCount: 2 });
    expect(store(b)).toMatchObject({ sales: [usd(1, 300, 0)], orderCount: 1, testOrderCount: 0 });
  });

  it("agree on every screen", async () => {
    const all = await get("/api/finances/overview");
    expect(all).toMatchObject({ sales: [usd(3, 7300, 1500), jpy], orderCount: 4, testOrderCount: 2 });
    expect(all.sites.find((s: { siteId: number }) => s.siteId === a)).toMatchObject({ orderCount: 3, pendingCount: 1 });
    expect(await get(`/api/finances/sites/${a}`)).toMatchObject({ sales: [usd(2, 7000, 1500), jpy], testOrderCount: 2 });
    expect(await get(`/api/sites/${a}/summary`)).toMatchObject({
      sales: [usd(2, 7000, 1500), jpy], testOrderCount: 2, purchases: { count: 3, last7d: 2 },
    });
    const { total, totals } = await get(`/api/orders?siteId=${a}`);
    expect(total).toBe(6);
    expect(totals.testOrderCount).toBe(2);
    expect(totals.byCurrency).toEqual([
      { currency: "USD", orderCount: 3, paidOrderCount: 2, grossMinor: 7000, refundedMinor: 1500, netMinor: 5500 },
      { currency: "JPY", orderCount: 1, paidOrderCount: 1, grossMinor: 1500, refundedMinor: 0, netMinor: 1500 },
    ]);
  });

  it("follow the dates asked for", async () => {
    for (const path of ["/api/finances/overview", `/api/finances/sites/${a}`]) {
      const january = await get(`${path}?from=2026-01-01&to=2026-01-31`);
      expect(january, path).toMatchObject({ sales: [usd(1, 2000, 0)], orderCount: 1, testOrderCount: 1 });
    }
  });
});
