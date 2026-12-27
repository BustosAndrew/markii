import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * The same save sent several times at one moment (D141). One wins, and the rest are
 * told what already exists. Some used to be answered `500`, "Something went wrong".
 */
describe("identical saves at the same moment", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  let siteId: number;

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "conflicts");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    siteId = (await createTestStore(cleanup, "conflicts", { orgId })).site.id;
  }, 120_000);
  afterAll(() => cleanup.run(), 60_000);

  const together = async (send: () => Promise<{ status: number; json: any }>) => {
    const all = await Promise.all(Array.from({ length: 6 }, send));
    expect(all.filter((r) => r.status < 300), JSON.stringify(all.map((r) => r.json))).toHaveLength(1);
    const refused = all.filter((r) => r.status >= 300);
    expect(refused.map((r) => r.status)).toEqual(refused.map(() => 409));
    for (const r of refused) {
      expect(r.json.error.code).toBe("CONFLICT");
      expect(r.json.error.message).toMatch(/already/i);
      expect(r.json.error.message).not.toMatch(/_uq|duplicate key/);
    }
  };

  it("make one product, category, discount and customer, and refuse the rest in words", async () => {
    await together(() => merchant.post("/api/products", { siteId, name: "Lamp", slug: "lamp", priceCents: 900 }));
    await together(() => merchant.post("/api/categories", { siteId, name: "Lights", slug: "lights" }));
    await together(() => merchant.invoke("discounts.create", { siteId, code: "ONCE", title: "Once", type: "percentage", percentageBps: 1000 }));
    await together(() => merchant.invoke("customers.create", { siteId, email: "same@example.com" }));
  }, 90_000);

  it("record each refusal in the activity log as what it was", async () => {
    const rows = await sql`select error_code from action_invocations
      where action_id = 'discounts.create' and ok = false
        and org_id = (select org_id from sites where id = ${siteId})`;
    expect(rows).toHaveLength(5);
    for (const r of rows) expect(r.error_code).toBe("CONFLICT");
  });
});
