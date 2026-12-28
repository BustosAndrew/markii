import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * A Test Lab run (D162), with the scripted model of `lib/ops-agents/mock-model.ts`:
 * the server needs `MARKII_AGENT_MOCK_MODEL=1`. Everything but the model is real,
 * which is what the run promises: facts come from the store, not from the model.
 */
describe("the Test Lab", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  let orgId: string;
  let siteId: number;
  let products: any[];
  let foreign: number;

  const run = (calls: { toolName: string; input: unknown }[], extra: object = {}) =>
    merchant.post("/api/test-lab/run", { siteId, shopper: "gift", query: `MOCK:${JSON.stringify({ toolCalls: calls })}`, ...extra });
  const answer = (over: object = {}) => ({
    toolName: "submit_result",
    input: { answer: "Take the first one.", picks: [], rejected: [], missing: [], ...over },
  });

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "testlab");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "testlab", { orgId });
    siteId = store.site.id;
    products = store.products;
    foreign = (await createTestStore(cleanup, "testlab-other")).products[0].id;
  }, 180_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("reports the store's own prices, and drops a product it was never shown", async () => {
    const res = await run([
      { toolName: "search_store", input: { query: "one" } },
      answer({ picks: [{ productId: foreign, reason: "No such thing here." }, { productId: products[0].id, reason: "It fits." }], missing: ["Return policy"] }),
    ]);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const { result } = res.json.run;
    expect(result.picked).toEqual([expect.objectContaining({ id: products[0].id, name: "Test Product One", priceMinor: 1400, currency: "USD", reason: "It fits." })]);
    expect(result.looked).toEqual({ searches: [{ query: "one", found: 1 }], productsRead: 0, readPages: false });
    expect(result.missing).toEqual(["Return policy"]);
    // This store has no way to take a card, whatever the model said.
    expect(result.checkout.ready).toBe(false);
    expect(result.checkout.blockers).toContainEqual({ text: "The store cannot take card payments yet.", fix: "payments" });
  });

  it("does not count as traffic or as a shopper's search, and does count against the allowance", async () => {
    const [{ n: views }] = await sql`select count(*)::int n from agent_traffic where site_id = ${siteId}`;
    const [{ n: terms }] = await sql`select count(*)::int n from search_terms where site_id = ${siteId}`;
    expect([views, terms]).toEqual([0, 0]);
    const spent = await sql`select agent, session_id from agent_usage where org_id = ${orgId}`;
    expect(spent.length).toBeGreaterThan(0);
    expect(spent.every((u) => u.agent === "test_lab" && u.session_id === null)).toBe(true);
  });

  it("is kept, newest first, beside the question it came from", async () => {
    const saved = await merchant.post("/api/actions/testLab.saveScenario", { siteId, name: "Gift", query: "a gift", shopper: "gift" });
    const res = await run([{ toolName: "read_product", input: { slug: products[1].slug } }, answer({ rejected: [{ productId: products[1].id, reason: "Too dear.", missing: ["Size"] }] })], {
      scenarioId: saved.json.result.id,
    });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const runs = (await merchant.get(`/api/test-lab/runs?siteId=${siteId}`)).json;
    expect(runs.total).toBe(2);
    expect(runs.items[0].result.rejected[0]).toMatchObject({ id: products[1].id, missing: ["Size"] });
    const [scenario] = (await merchant.get(`/api/test-lab/scenarios?siteId=${siteId}`)).json.items;
    expect(scenario.lastRun).toMatchObject({ id: runs.items[0].id, picked: [] });
  });

  it("says the test failed, and keeps nothing, when the model gives no answer", async () => {
    const res = await run([{ toolName: "search_store", input: { query: "one" } }]);
    expect(res.status).toBe(502);
    expect(res.json.error.message).toContain("did not finish");
    expect((await merchant.get(`/api/test-lab/runs?siteId=${siteId}`)).json.total).toBe(2);
  });

  it("refuses another organization's store", async () => {
    const [other] = await sql`select site_id from products where id = ${foreign}`;
    expect((await run([answer()], { siteId: other.site_id })).status).toBe(404);
  });
});
