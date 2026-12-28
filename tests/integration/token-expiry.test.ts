import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, Client, createTestStore, sql } from "./helpers";

/** API tokens with an expiry date (D153). */
describe("an API token that expires", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const token = `mk_live_test${randomUUID()}`;
  const id = `tok_${randomUUID()}`;
  const auth = { authorization: `Bearer ${token}` };
  let siteId: number;
  const expire = (when: string) => sql`update api_tokens set expires_at = now() + ${when}::interval where id = ${id}`;
  const mcp = () => client.call<any>("POST", "/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, auth);

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "expiry");
    siteId = store.site.id;
    await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
      values (${id}, ${store.orgId}, 'expiry test', 'administrator', ${hashToken(token)}, 'mk_live_test')`;
  }, 60_000);
  afterAll(() => cleanup.run());

  it("works until then, and is refused everywhere from then on, saying why", async () => {
    await expire("1 hour");
    expect((await client.call("GET", "/api/sites", undefined, auth)).status).toBe(200);
    expect((await mcp()).status).toBe(200);

    await expire("-1 second");
    const read = await client.call<any>("GET", "/api/sites", undefined, auth);
    expect(read.status).toBe(401);
    expect(read.json.error.message).toMatch(/^This API token expired on \d{4}-\d\d-\d\d\./);
    const write = await client.call<any>("POST", "/api/actions/inventory.createLocation", { siteId, name: "X" }, auth);
    expect(write.status).toBe(401);
    const agent = await mcp();
    expect(agent.status).toBe(401);
    expect(JSON.stringify(agent.json)).toMatch(/expired on/);
  });

  /** The registry checks for itself: a token can run out between arriving and acting. */
  it("authorizes nothing in the registry either", async () => {
    const { invokeAction } = await import("@/lib/actions");
    const [{ org_id: orgId }] = await sql`select org_id from api_tokens where id = ${id}`;
    const act = () => invokeAction("inventory.createLocation", { siteId, name: `Y${randomUUID()}` }, { actor: { type: "token", id, orgId }, dryRun: true });
    await expire("-1 second");
    await expect(act()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expire("1 hour");
    await expect(act()).resolves.toMatchObject({ ok: true });
  });
});
