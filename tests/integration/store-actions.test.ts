import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL } from "./setup";
import { Cleanup, Client, signUpMerchant, sql } from "./helpers";

/**
 * Stores, products and categories through the registry (D65), over the routes
 * the dashboard and integrations call.
 *
 * What a unit test cannot show: that a person's session clears the step-up,
 * that a token is refused the delete but still allowed the rest, and that each
 * route leaves its audit row.
 */
describe("store and catalogue changes are actions", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  const stamp = Date.now();
  let orgId: string;
  let bearer: string;
  let siteId: number;

  const asToken = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: await res.json() };
  };
  const audited = async (actionId: string) =>
    sql`select ok, actor_type, error_code, diff from action_invocations
        where org_id = ${orgId} and action_id = ${actionId} order by occurred_at desc`;

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "store-actions");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
    const token = await merchant.post("/api/org/tokens", { label: "sync", role: "administrator" });
    expect(token.status, JSON.stringify(token.json)).toBeLessThan(300);
    bearer = token.json.token;
    const site = await merchant.post("/api/sites", { name: `Actions ${stamp}`, slug: `actions-${stamp}` });
    expect(site.status, JSON.stringify(site.json)).toBe(201);
    siteId = site.json.id;
  }, 180_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("answers as it always did, and records who did it", async () => {
    const edit = await merchant.patch(`/api/sites/${siteId}`, { indexed: false, newOrderEmails: false });
    expect(edit.status).toBe(200);
    expect(edit.json).toMatchObject({ id: siteId, indexed: false, newOrderEmails: false });
    expect((await audited("sites.create")).length).toBe(1);
    const [row] = await audited("sites.update");
    expect(row.actor_type).toBe("user");
    expect(row.diff.map((d: { path: string }) => d.path).sort()).toEqual(["indexed", "newOrderEmails"]);
    // Still refused by name rather than dropped.
    expect((await merchant.patch(`/api/sites/${siteId}`, { walletAddress: "0x0" })).status).toBe(400);
  });

  it("lets a token go on managing the catalogue", async () => {
    const category = await asToken("POST", "/api/categories", { siteId, name: "Cups" });
    expect(category.status, JSON.stringify(category.json)).toBe(201);
    const product = await asToken("POST", "/api/products", {
      siteId,
      name: "Mug",
      priceCents: 900,
      categoryId: category.json.id,
    });
    expect(product.status, JSON.stringify(product.json)).toBe(201);
    const copy = await asToken("POST", `/api/products/${product.json.id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.json.slug).toBe("mug-copy");
    expect((await asToken("DELETE", `/api/products/${copy.json.id}`)).json).toEqual({ deleted: true, id: copy.json.id });
    expect((await asToken("DELETE", `/api/categories/${category.json.id}`)).status).toBe(200);
    expect((await asToken("GET", `/api/products/${product.json.id}`)).json.categoryId).toBeNull();
    expect((await audited("catalog.deleteProduct"))[0].actor_type).toBe("token");
  });

  it("keeps a product whose licence key somebody bought", async () => {
    const product = (await merchant.post("/api/products", { siteId, name: "Licence", priceCents: 900 })).json;
    await sql`insert into licence_keys (org_id, product_id, key, assigned_at)
              values (${orgId}, ${product.id}, ${`KEY-${stamp}`}, now())`;
    const res = await merchant.del(`/api/products/${product.id}`);
    expect(res.status).toBe(409);
    expect(res.json.error.details).toMatchObject({ reason: "licence_keys_sold", soldKeys: 1 });
    expect((await merchant.get(`/api/products/${product.id}`)).status).toBe(200);
  });

  it("refuses to let a token delete a store, and lets it count what would go", async () => {
    const res = await asToken("DELETE", `/api/sites/${siteId}`);
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("HUMAN_APPROVAL_REQUIRED");
    const dry = await asToken("POST", "/api/actions/sites.delete?dryRun=1", { siteId });
    expect(dry.status, JSON.stringify(dry.json)).toBe(200);
    expect(dry.json.result.removed).toMatchObject({ products: 2, soldLicenceKeys: 1, orders: 0 });
    // Neither of those touched it.
    expect((await merchant.get(`/api/sites/${siteId}`)).status).toBe(200);
  });

  it("deletes it for a person who just proved who they are, and says what went", async () => {
    const res = await merchant.del(`/api/sites/${siteId}`);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toEqual({ deleted: true, id: siteId });
    expect((await merchant.get(`/api/sites/${siteId}`)).status).toBe(404);
    const [done, refusal] = await audited("sites.delete");
    expect(done.ok).toBe(true);
    expect(done.diff[0].before).toMatchObject({ slug: `actions-${stamp}`, products: 2, soldLicenceKeys: 1 });
    expect(refusal).toMatchObject({ ok: false, actor_type: "token", error_code: "HUMAN_APPROVAL_REQUIRED" });
  });
});
