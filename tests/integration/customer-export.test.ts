import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import type { CustomerExportResult } from "@/lib/actions/definitions/customer-export";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/** The customer list as a file (D82): the list's own rows, for people who may have it, and never in the audit log. */

const cleanup = new Cleanup();
const token = `mk_live_test_${randomUUID()}`;
const viewer = `mk_live_test_${randomUUID()}`;
async function call(t: string, path: string, body?: object) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}
let orgId: string;
let siteId: number;
let stranger: number;

const exported = async (input: object = {}, dryRun = false) =>
  (await invokeAction<CustomerExportResult>("customers.export", input, { actor: { type: "system", id: "test", orgId }, dryRun })).result!;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "customer-export");
  siteId = store.site.id;
  orgId = store.site.org_id;
  const other = await createTestStore(cleanup, "customer-export-other");
  stranger = other.site.id;
  for (const [t, role] of [[token, "administrator"], [viewer, "viewer"]]) {
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${`tok_${randomUUID()}`}, ${orgId}, 'export test', ${role}, ${hashToken(t)}, 'mk_live_test')`;
  }
  const [ann] = await sql`insert into customers (site_id, email, first_name, phone, accepts_marketing, tags, note, created_at)
    values (${siteId}, 'ann@example.com', '=1+1', '+1 555 0100', true, ${sql.json(["vip", "early"])}, 'private note', '2026-03-10T23:30:00Z')
    returning id`;
  await sql`insert into customers (site_id, email, created_at) values (${siteId}, 'bob@example.com', '2026-05-01T00:00:00Z')`;
  await sql`insert into customers (site_id, email) values (${stranger}, 'stranger@example.com')`;
  // The last is a test payment: an order she made, and no money.
  for (const [amount, currency, status, provider, refunded] of [
    [1050, "USD", "success", "stripe", 0], [500, "USD", "success", "stripe", 300], [1500, "JPY", "success", "stripe", 0],
    [9999, "USD", "failed", "stripe", 0], [7777, "USD", "success", "x402", 0],
  ] as const) {
    await sql`insert into orders (site_id, customer_id, amount_cents, currency, status, provider, refunded_minor)
      values (${siteId}, ${ann.id}, ${amount}, ${currency}, ${status}, ${provider}, ${refunded})`;
  }
});
afterAll(() => cleanup.run());

describe("the customer export", () => {
  it("holds this organization's customers, with spend per currency and nothing private", async () => {
    const { csv, customers, fileName } = await exported();
    const [header, bob, ann, end] = csv.split("\r\n");
    expect(customers).toBe(2);
    expect(fileName).toMatch(/^markii-customers-\d{4}-\d\d-\d\d\.csv$/);
    expect(header).toBe("id,created_at,store,email,first_name,last_name,phone,accepts_marketing,marketing_consent_at,tags,orders,total_spent,currency");
    expect(bob).toMatch(/bob@example\.com,,,,false,,,0,,$/);
    expect(ann).toMatch(/ann@example\.com,'=1\+1,,\+1 555 0100,true,,"vip, early",4,1500; 12\.50,JPY; USD$/);
    expect(end).toBe("");
    expect(csv).not.toContain("private note");
    expect(csv).not.toContain("stranger@example.com");
  });

  it("matches the list for the same filters, the last day included", async () => {
    for (const query of ["q=ann", "from=2026-03-10&to=2026-03-10", "from=2026-04-01", `siteId=${siteId}`]) {
      const list = await call(token, `/api/customers?${query}`);
      expect(list.status).toBe(200);
      const input = Object.fromEntries([...new URLSearchParams(query)].map(([k, v]) => [k, k === "siteId" ? Number(v) : v]));
      const file = await exported(input);
      expect(file.customers, query).toBe(list.json.total);
      for (const c of list.json.items) expect(file.csv, query).toContain(c.email);
    }
  });

  it("reports spend per currency on the list too", async () => {
    const { json } = await call(token, "/api/customers?q=ann");
    expect(json.items[0]).toMatchObject({ ordersCount: 4, spent: [{ currency: "JPY", minor: 1500 }, { currency: "USD", minor: 1250 }] });
  });

  it("gives a token a count and never the file, and a viewer neither", async () => {
    const dry = await call(token, "/api/actions/customers.export?dryRun=1", {});
    expect(dry.status).toBe(200);
    expect(dry.json.result).toMatchObject({ customers: 2, csv: "" });
    const real = await call(token, "/api/actions/customers.export", {});
    expect(real.status).toBe(403);
    expect(real.json.error.code).toBe("HUMAN_APPROVAL_REQUIRED");
    expect((await call(viewer, "/api/actions/customers.export?dryRun=1", {})).status).toBe(403);
  });

  it("records who took it and how many, never the file or the search", async () => {
    await exported({ q: "ann@example.com" });
    const [row] = await sql`select input, result, diff from action_invocations
      where org_id = ${orgId} and action_id = 'customers.export' and ok order by occurred_at desc limit 1`;
    expect(row.result).toMatchObject({ customers: 1, csv: "[not stored]" });
    expect(row.diff[0]).toMatchObject({ path: "customersExported", after: 1 });
    expect(JSON.stringify(row)).not.toContain("ann@example.com");
  });

  it("refuses an empty export, and another organization's store", async () => {
    await expect(exported({ q: "nobody" })).rejects.toThrow(/No customers match/);
    await expect(exported({ siteId: stranger })).rejects.toThrow(/No customers match/);
  });
});
