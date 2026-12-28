import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@/lib/auth/tokens";
import { Cleanup, Client, createTestStore, sql } from "./helpers";

/** An import in the change history (D156): products it saved were in no entry at all. */
describe("an import in the change history", () => {
  const client = new Client();
  const cleanup = new Cleanup();
  const tokens = [`mk_live_test${randomUUID()}`, `mk_live_test${randomUUID()}`];
  let orgId: string;
  let siteId: number;

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "import-log");
    orgId = store.orgId;
    siteId = store.site.id;
    for (const [i, t] of tokens.entries()) {
      await sql`insert into api_tokens (id, org_id, label, role, token_hash, prefix)
        values (${`tok_${randomUUID()}`}, ${orgId}, ${`import ${i}`}, 'administrator', ${hashToken(t)}, 'mk_live_test')`;
    }
  }, 60_000);
  afterAll(() => cleanup.run());

  const send = async (names: string[], importId?: string, by = 0) => {
    const items = names.map((name) => ({ tempId: name, name, priceCents: 500, currency: "USD", stock: 1, images: [], source: "shopify", sourceId: name, sourceUrl: `https://tea.example/${name}` }));
    const r = await client.call<any>(
      "POST", "/api/import/commit",
      { importId, items, categories: [], allocations: items.map((i) => ({ tempId: i.tempId, siteId })) },
      { authorization: `Bearer ${tokens[by]}` },
    );
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json;
  };
  const entries = () => sql`select actor_id, diff, result, undoable from action_invocations where org_id = ${orgId} and action_id = 'catalog.import' order by occurred_at`;
  const said = (diff: { path: string; after: unknown }[]) => Object.fromEntries(diff.map((d) => [d.path, d.after]));

  it("is one entry, however many batches it was sent in", async () => {
    const importId = randomUUID();
    const a = await send(["green", "black"], importId);
    const b = await send(["white", "green"], importId);
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0].undoable).toBe(false);
    expect(said(rows[0].diff)).toEqual({ productsImported: 3, importedFrom: "shopify: tea.example", importProblems: 1 });
    expect(rows[0].result.stores[siteId].products).toEqual([...a.createdProducts, ...b.createdProducts].map((p: { id: number }) => p.id));

    // Another person's batch never lands on it, whatever id it carries.
    await send(["oolong"], importId, 1);
    // And one with no id is an import of its own.
    await send(["rooibos"]);
    const all = await entries();
    expect(all).toHaveLength(3);
    expect(new Set(all.map((r) => r.actor_id)).size).toBe(2);
  });
});
