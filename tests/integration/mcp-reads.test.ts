import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Whether an MCP client can learn everything the write tools ask it for (§22).
 *
 * `lib/mcp/reads.test.ts` holds each id to a read tool by name. This holds the
 * loop itself: an agent with nothing but a token starts a design, finds the
 * page and node ids, places a block and checks the result, with no id supplied
 * from outside MCP. Until 2026-12-22 the builder's tools were listed and no
 * read returned a single id they take.
 */
describe("MCP reads", () => {
  const merchant = new Client();
  const cleanup = new Cleanup();
  let orgId: string;
  let token: string;
  let siteId: number;
  let productId: number;
  let otherSiteId: number;

  async function call(name: string, args: Record<string, unknown> = {}) {
    const json = await rpc("tools/call", { name, arguments: args });
    expect(json.error, `${name}: ${JSON.stringify(json.error)}`).toBeUndefined();
    return json.result as { isError: boolean; structuredContent: Record<string, never>; content: { text: string }[] };
  }

  async function rpc(method: string, params?: unknown) {
    const res = await fetch(`${BASE_URL}/api/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return res.json();
  }

  /** The result of a call that must succeed. */
  async function ok(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const result = await call(name, args);
    expect(result.isError, `${name} failed: ${result.content[0].text}`).toBe(false);
    return result.structuredContent;
  }

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "mcpreads");
    cleanup.merchantEmails.push(email);
    orgId = (await merchant.get("/api/me")).json.org.id;
    const [store, other] = await Promise.all([
      createTestStore(cleanup, "mcpreads", { orgId }),
      createTestStore(cleanup, "mcpreadsother"),
    ]);
    siteId = store.site.id;
    productId = store.products[0].id;
    otherSiteId = other.site.id;

    const created = await merchant.post("/api/org/tokens", { label: "mcp-reads", role: "administrator" });
    expect(created.status).toBeLessThan(300);
    token = created.json.token;
  }, 180_000);

  afterAll(async () => {
    await sql`delete from action_invocations where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("builds a page using only ids it read", async () => {
    const sites = await ok("read_sites");
    const site = sites.items.find((s: { id: number }) => s.id === siteId);
    expect(site).toBeDefined();

    expect(await ok("read_design", { siteId: site.id })).toMatchObject({ started: false });
    await ok("builder_startDesign", { siteId: site.id });

    const design = await ok("read_design", { siteId: site.id });
    const home = design.pages.find((p: { handle: string }) => p.handle === "home");
    expect(home).toBeDefined();

    const page = await ok("read_page", { siteId: site.id, pageId: home.id });
    expect(page.tree.id).toBeTruthy();

    const { blocks } = await ok("read_blocks");
    const heading = blocks.find((b: { type: string }) => b.type === "heading");
    expect(heading.props.properties).toHaveProperty("text");
    expect(heading).not.toHaveProperty("editorPanel");

    // A section holds content; the root does not take a bare heading.
    const section = (await ok("builder_addBlock", {
      siteId: site.id,
      pageId: home.id,
      parentId: page.tree.id,
      type: "section",
    })).result.nodeId;
    const added = (await ok("builder_addBlock", {
      siteId: site.id,
      pageId: home.id,
      parentId: section,
      type: "heading",
      props: { text: "Placed over MCP", level: 2 },
    })).result.nodeId;

    const after = await call("read_page", { siteId: site.id, pageId: home.id });
    expect(after.content[0].text).toContain(added);
    expect(after.content[0].text).toContain("Placed over MCP");

    expect(await ok("read_design_checks", { siteId: site.id })).toMatchObject({ results: expect.any(Array) });

    // Reading more does not mean doing more: publishing is still a person's.
    const publish = await call("builder_publish", { siteId: site.id });
    expect(publish.isError).toBe(true);
    expect(publish.content[0].text).toContain("HUMAN_APPROVAL_REQUIRED");
  }, 180_000);

  it("answers every read tool it lists, and writes no audit row doing it", async () => {
    await ok("builder_startDesign", { siteId });
    const post = (await ok("blog_createPost", { siteId, title: "Read me", body: "Hello." })).result;
    const design = await ok("read_design", { siteId });
    const { tools } = (await rpc("tools/list")).result as {
      tools: { name: string; inputSchema: { required?: string[] } }[];
    };
    const reads = tools.filter((t) => t.name.startsWith("read_") && t.name !== "read_order");
    const [listed] = (await ok("read_posts", { siteId })).items;
    expect(post).toBeTruthy();
    const customer = (await ok("customers_create", { siteId, email: "read-me@example.com" })).result;
    await ok("customers_addAddress", { customerId: customer.id, line1: "1 Elm St", city: "Austin", country: "US" });
    const disputeId = `dp_mcp_reads_${Date.now()}`;
    /** `read_dispute_results` is part of the add-on (D166). */
    await sql`update organizations set add_on_chargeback_assist = true where id = ${orgId}`;
    await sql`insert into disputes (id, org_id, site_id, stripe_account_id, payment_reference, status, reason, amount_minor, currency, livemode, opened_at, last_event_at)
      values (${disputeId}, ${orgId}, ${siteId}, 'acct_none', 'pi_none', 'needs_response', 'general', 100, 'USD', false, now(), now())`;
    const values: Record<string, unknown> = {
      siteId,
      disputeId,
      customerId: customer.id,
      idOrSlug: String(productId),
      pageId: design.pages[0].id,
      postId: listed.id,
      kind: "product",
      entityId: productId,
    };

    const rows = () => sql`select count(*)::int as n from action_invocations where org_id = ${orgId}`;
    const [{ n: before }] = await rows();
    for (let i = 0; i < reads.length; i += 5) {
      await Promise.all(
        reads.slice(i, i + 5).map((t) =>
          ok(t.name, Object.fromEntries((t.inputSchema.required ?? []).map((k) => [k, values[k]]))),
        ),
      );
    }
    const [{ n: after }] = await rows();
    expect(after).toBe(before);

    expect((await ok("read_post", { siteId, postId: listed.id })).body).toBe("Hello.");
    const [address] = (await ok("read_customer", { customerId: customer.id })).addresses;
    expect(address).toMatchObject({ id: expect.any(Number), line1: "1 Elm St" });
  }, 180_000);

  it("names the readiness issues, which the score alone does not", async () => {
    const report = await ok("read_readiness", { siteId });
    expect(report).not.toHaveProperty("items");
    const { items } = await ok("read_readiness_issues", { siteId, limit: 5 });
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]).toMatchObject({ id: expect.any(String), recommendation: expect.any(String) });
  }, 60_000);

  it("refuses another organization's storefront exactly as one that does not exist", async () => {
    // Live first: a refusal means nothing from a token that cannot read at all.
    await ok("read_design", { siteId });
    for (const name of ["read_design", "read_design_checks", "read_posts", "read_forms", "read_redirects", "read_translations"]) {
      const [foreign, invented] = await Promise.all([
        call(name, { siteId: otherSiteId }),
        call(name, { siteId: 2_000_000_000 }),
      ]);
      expect(foreign.isError, name).toBe(true);
      expect(foreign.content[0].text).toContain("NOT_FOUND");
      expect(foreign.content[0].text).toBe(invented.content[0].text);
    }
  }, 120_000);
});
