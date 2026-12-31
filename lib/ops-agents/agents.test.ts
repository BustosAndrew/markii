import { describe, expect, it } from "vitest";
import { z } from "zod";
import "../actions/index";
import { getAction } from "../actions/registry";
import type { AgentProposal, DiffEntry } from "../db";
import { dashboardPageExists } from "../../tests/stubs/dashboard-routes";
import { assistantTools } from "./assistant/agent";
import { ASSISTANT_PROPOSABLE_ACTIONS } from "./assistant/allowlist";
import { helpTopics } from "./assistant/help";
import { CATALOG_PROPOSABLE_ACTIONS } from "./catalog/allowlist";
import {
  AGENT_MODELS,
  allowanceFor,
  tokensByModel,
  usageAmounts,
  usagePeriodEnd,
  usagePeriodStart,
} from "./config";
import { entitlementsFor, planCatalog } from "../plans";
import { affectedCount, createdItems, describeOutcomes, diffForModel, proposeToolName, sameDiff } from "./proposal-diff";
import { withoutThinking } from "./transcript";

/**
 * Merchant agents (D47) — the parts that decide what an agent may touch,
 * whether an approval still means what the merchant read, and when the beta
 * stops spending.
 */

const d = (path: string, before: unknown, after: unknown, entityId = "7"): DiffEntry => ({
  entity: "product",
  entityId,
  path,
  before,
  after,
});

describe("the Catalog agent's write surface", () => {
  it("names only actions that exist", () => {
    for (const id of CATALOG_PROPOSABLE_ACTIONS) expect(getAction(id), id).toBeDefined();
  });

  /**
   * The allowlist is the enforcement, not the instructions. A model talked
   * into "update the payout address" has no tool that could even propose it.
   */
  it("reaches nothing outside the catalog and stock", () => {
    for (const id of CATALOG_PROPOSABLE_ACTIONS) {
      expect(id, id).toMatch(/^(catalog|inventory)\./);
      expect(getAction(id)!.permission, id).toBe("catalog.write");
    }
  });

  it("holds no action that moves money or grants access", () => {
    for (const id of CATALOG_PROPOSABLE_ACTIONS) {
      expect(getAction(id)!.requiresStepUp ?? false, id).toBe(false);
    }
  });

  /**
   * The receipt's Undo is the safety net, so a change to something that exists
   * must have one. A new item may have been sold by the time anyone presses it:
   * those are named here, and the card offers no Undo (D172).
   */
  it("proposes only undoable changes, apart from new items", () => {
    const cannot = CATALOG_PROPOSABLE_ACTIONS.filter((id) => !getAction(id)!.undoable);
    expect(cannot).toEqual(["catalog.createProduct", "catalog.setProductOptions", "catalog.createCollection"]);
  });

  it("deletes nothing", () => {
    for (const id of CATALOG_PROPOSABLE_ACTIONS) expect(id).not.toMatch(/delete|remove|archive/i);
  });

  it("gives every propose tool a distinct name a model API accepts", () => {
    const names = CATALOG_PROPOSABLE_ACTIONS.map(proposeToolName);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-zA-Z0-9_]{1,64}$/);
  });

  /**
   * The tool's input schema is the action's own; it must survive conversion
   * to JSON Schema, which is what the model is sent. `z.coerce.date()` once
   * broke exactly this for the whole registry.
   */
  it("describes every proposable action as JSON Schema", () => {
    for (const id of CATALOG_PROPOSABLE_ACTIONS) {
      expect(() => z.toJSONSchema(getAction(id)!.input as z.ZodType), id).not.toThrow();
    }
  });
});

describe("the assistant", () => {
  const topics = helpTopics({ rootDomain: "markii.shop" });
  const auth = { org: { id: "org_test" } as never, role: "viewer" as const, storeIds: "all" as const };
  const turn = {
    agent: "assistant" as const,
    orgId: "org_test",
    userId: "user_test",
    sessionId: "as_test",
    actor: { type: "agent" as const, id: "agent:assistant", orgId: "org_test", onBehalfOfUserId: "user_test" },
  };

  /**
   * The allowlist is the enforcement. A model talked into "connect my payout
   * wallet" or "just create the shipping zone" has no tool that could even
   * propose it — see `assistant/allowlist.ts`.
   */
  it("can propose nothing", () => {
    expect(ASSISTANT_PROPOSABLE_ACTIONS).toEqual([]);
    const names = Object.keys(assistantTools(turn, auth, { orgId: "org_test", storeIds: "all" }, topics));
    expect(names.filter((n) => n.startsWith("propose_"))).toEqual([]);
    expect(names.sort()).toEqual(["get_plans", "list_stores", "read_help", "setup_status", "store_health"]);
  });

  /** What the model is sent. `z.coerce.date()` once broke exactly this for the registry. */
  it("describes every tool's input as JSON Schema", () => {
    const tools = assistantTools(turn, auth, { orgId: "org_test", storeIds: "all" }, topics);
    for (const [name, t] of Object.entries(tools)) {
      expect(() => z.toJSONSchema(t.inputSchema as z.ZodType), name).not.toThrow();
    }
  });

  it("gives every help topic a distinct id a tool enum accepts", () => {
    const ids = topics.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z_]+$/);
  });

  /** A link the assistant repeats to a merchant is a claim; a 404 is a broken one. */
  it("links only to dashboard pages that exist", () => {
    for (const t of topics) {
      for (const link of t.links) expect(dashboardPageExists(link.href), `${t.id}: ${link.href}`).toBe(true);
    }
  });

  /**
   * Prices live in `lib/plans.ts` and reach the assistant through `get_plans`.
   * A dollar figure written into a help topic is a second copy that will go
   * stale the day pricing changes.
   */
  it("keeps prices out of the help topics", () => {
    for (const t of topics) expect(`${t.summary} ${t.body}`, t.id).not.toMatch(/\$\d/);
  });

  it("quotes plan prices from the plan catalog, formatted for the currency", async () => {
    const tools = assistantTools(turn, auth, { orgId: "org_test", storeIds: "all" }, topics);
    const result = (await tools.get_plans.execute!({}, { toolCallId: "t", messages: [], context: {} } as never)) as {
      plans: { plan: string; monthly: string; feeAboveThreshold: { physical: string; digital: string } }[];
    };
    const starter = result.plans.find((p) => p.plan === "starter")!;
    expect(starter.monthly).toBe("$19.00");
    expect(starter.feeAboveThreshold).toEqual({ physical: "1.5%", digital: "3%" });
  });
});

describe("sameDiff — whether an approval still means what the merchant read", () => {
  it("accepts the same changes in a different order", () => {
    expect(sameDiff([d("name", "A", "B"), d("priceCents", 100, 200)], [d("priceCents", 100, 200), d("name", "A", "B")])).toBe(true);
  });

  it("refuses when the before has moved — someone edited it since", () => {
    expect(sameDiff([d("priceCents", 100, 200)], [d("priceCents", 150, 200)])).toBe(false);
  });

  it("refuses when a field dropped out — it already holds the proposed value", () => {
    expect(sameDiff([d("name", "A", "B"), d("sku", null, "X")], [d("name", "A", "B")])).toBe(false);
  });

  it("refuses the same field on a different product", () => {
    expect(sameDiff([d("name", "A", "B", "7")], [d("name", "A", "B", "8")])).toBe(false);
  });

  it("treats null and absent as the same value, as the action records them", () => {
    expect(sameDiff([d("sku", undefined, "X")], [d("sku", null, "X")])).toBe(true);
  });
});

describe("sameDiff for something new (D172)", () => {
  const made = (entityId: string, after: unknown, entity = "product"): DiffEntry => ({ entity, entityId, path: "created", before: null, after, isNew: true });

  /** A dry run takes the next number and gives it back to nobody, so no two runs agree on it. */
  it("accepts the same new item under another number and address", () => {
    expect(sameDiff([made("41", { name: "Candle", slug: "candle", priceCents: 2400 })], [made("57", { name: "Candle", slug: "candle-2", priceCents: 2400 })])).toBe(true);
  });

  it("refuses when what would be made is different", () => {
    expect(sameDiff([made("41", { name: "Candle", priceCents: 2400 })], [made("57", { name: "Candle", priceCents: 2600 })])).toBe(false);
    expect(sameDiff([made("41", "S", "variant")], [made("57", "S", "variant"), made("58", "M", "variant")])).toBe(false);
  });

  it("still holds an existing item to its own number", () => {
    expect(sameDiff([d("name", "A", "B", "7")], [{ ...d("name", "A", "B", "8"), isNew: true }])).toBe(false);
  });

  /** The proposal comes back from `jsonb`, which keeps neither key order nor dates. */
  it("reads a stored change as the one just made", () => {
    const stored = [made("41", { priceCents: 2400, name: "Candle" }), d("publishedAt", null, "2026-12-30T10:00:00.000Z")];
    const fresh = [d("publishedAt", null, new Date("2026-12-30T10:05:00Z")), made("42", { name: "Candle", priceCents: 2400 })];
    expect(sameDiff(stored, fresh)).toBe(true);
    // Hiding it is not showing it.
    expect(sameDiff([d("publishedAt", null, "2026-12-30T10:00:00.000Z")], [d("publishedAt", null, null)])).toBe(false);
  });

  it("never gives the model a number that will not exist", () => {
    expect(diffForModel([made("41", { name: "Candle" })])[0].id).toBe("new");
  });
});

describe("what the agent is told became of its cards (D172)", () => {
  const card = (summary: string, status: AgentProposal["status"], more = {}) => ({
    summary, status, error: null, undoneByInvocationId: null, created: [], ...more,
  });

  it("names what was made by its real number, and what was not", () => {
    const told = describeOutcomes([
      card("Add Cedar", "executed", { created: [{ entity: "product", id: "12" }] }),
      card("Add Fig", "rejected"),
      card("Add Moss", "executed", { created: [{ entity: "product", id: "13" }], undoneByInvocationId: "inv_1" }),
      card("Add Rose", "failed", { error: "This store already has a product called \"Rose\"." }),
    ]);
    expect(told).toContain('- "Add Cedar": approved and applied (product #12)');
    expect(told).toContain('- "Add Fig": rejected');
    expect(told).toContain('- "Add Moss": approved, then undone by them');
    expect(told).not.toContain("#13");
    expect(told).toContain('could not be applied: This store already has a product called "Rose".');
  });

  it("says nothing when there were none", () => expect(describeOutcomes([])).toBe(""));

  it("lists a product once, not each of its combinations", () => {
    const made = (entity: string, entityId: string): DiffEntry => ({ entity, entityId, path: "created", before: null, after: null, isNew: true });
    expect(createdItems([made("product", "12"), made("variant", "30"), made("inventoryLevel", "30@1"), d("name", "A", "B")])).toEqual([{ entity: "product", id: "12" }]);
  });
});

describe("proposal shapes", () => {
  it("counts entities, not fields", () => {
    expect(affectedCount([d("name", 1, 2, "7"), d("sku", 1, 2, "7"), d("name", 1, 2, "8")])).toBe(2);
  });

  it("clips long values for the model, saying how long they were", () => {
    const [entry] = diffForModel([d("description", null, "x".repeat(1_000))]);
    expect(String(entry.after)).toContain("(1000 characters)");
    expect(String(entry.after).length).toBeLessThan(500);
  });
});

describe("choosing a model (D119)", () => {
  /** Anthropic's list prices per million tokens, in and out. Check them when a model changes. */
  const prices = { haiku: [0.1, 0.5], sonnet: [2, 10], opus: [4, 20] };

  it("counts each model by its price, so none costs Markii more than another", () => {
    for (const [key, [input, output]] of Object.entries(prices)) {
      const { allowanceRate } = AGENT_MODELS[key as keyof typeof AGENT_MODELS];
      expect(allowanceRate, key).toBeCloseTo(input / prices.sonnet[0]);
      expect(allowanceRate, key).toBeCloseTo(output / prices.sonnet[1]);
    }
  });

  it("states what a month includes from the same numbers", () => {
    expect(tokensByModel(1_000_000)).toEqual({ haiku: 20_000_000, sonnet: 1_000_000, opus: 500_000 });
    expect(usageAmounts(tokensByModel(1_000_000))).toBe(
      "20 million tokens with Haiku 5.5, 1 million tokens with Sonnet 5.6, or 500 thousand tokens with Opus 5.6",
    );
  });

  /** Owner, 2026-12-26: 1, 3 and 10 million. What is published is what is enforced. */
  it("gives each plan its own amount, and Enterprise Scale's", () => {
    const org = { planGivenAt: null, enterpriseTerms: null, addOnAgentOps: false, addOnChargebackAssist: false, extraStorefronts: 0 };
    const terms = {
      monthlyPriceMinor: 49_900,
      gmvThresholdMinor: 50_000_000,
      overageRateBps: { physical: 25, digital: 50 },
      storeLimit: 40,
      media: { storageGb: 1000, monthlyEgressGb: 5000 },
    };
    expect(planCatalog().map((p) => p.aiTokensPerMonth.sonnet)).toEqual([1_000_000, 3_000_000, 10_000_000]);
    for (const p of planCatalog()) {
      expect(entitlementsFor({ ...org, planId: p.planId }).aiSonnetTokensPerMonth).toBe(p.aiTokensPerMonth.sonnet);
    }
    expect(entitlementsFor({ ...org, planId: "enterprise", enterpriseTerms: terms }).aiSonnetTokensPerMonth).toBe(10_000_000);
  });

  it("sends no earlier thinking back, and keeps everything else", () => {
    const text = { type: "text" as const, text: "Done." };
    const sent = withoutThinking([
      { id: "1", role: "user", parts: [text] },
      { id: "2", role: "assistant", parts: [{ type: "reasoning", text: "Hmm" }, text] },
    ]);
    expect(sent.map((m) => m.parts)).toEqual([[text], [text]]);
  });
});

describe("the beta allowance", () => {
  const now = new Date("2026-10-15T12:00:00Z");

  it("allows a turn while tokens remain and stops at the cap", () => {
    expect(allowanceFor(999, 1_000, now).allowed).toBe(true);
    expect(allowanceFor(1_000, 1_000, now).allowed).toBe(false);
    expect(allowanceFor(1_500, 1_000, now).remainingTokens).toBe(0);
  });

  it("measures over the UTC calendar month and says when it resets", () => {
    expect(usagePeriodStart(now).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(usagePeriodEnd(now).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(usagePeriodEnd(new Date("2026-12-31T23:59:00Z")).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});
