import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { conflict, notFound } from "../../api";
import { sites, testScenarios } from "../../db";
import { ownSites, siteScope } from "../../tenancy";
import { QUERY_MAX, SCENARIO_NAME_MAX, SCENARIOS_PER_STORE, SHOPPER_KEYS } from "../../test-lab/types";
import { defineAction } from "../registry";

/**
 * Questions kept in the Test Lab to ask again (D162). Running one is not an action:
 * it changes nothing in the store, and only a signed-in person may spend the
 * model allowance (`POST /api/test-lab/run`).
 */
const scenario = {
  name: z.string().trim().min(1).max(SCENARIO_NAME_MAX),
  query: z.string().trim().min(1).max(QUERY_MAX),
  shopper: z.enum(SHOPPER_KEYS),
};

export const saveScenario = defineAction({
  id: "testLab.saveScenario",
  description:
    `Keep a Test Lab question for a store so it can be asked again: a name, what the shopper asks, and who is shopping. At most ` +
    `${SCENARIOS_PER_STORE} per store. It does not run the test: a person does that in the dashboard.`,
  input: z.object({ siteId: z.number().int().positive(), ...scenario }).strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  inverse: (r) => ({
    actionId: "testLab.deleteScenario",
    input: { scenarioId: (r.result as { id: number }).id },
    conflictCheck: "none",
  }),
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Site");
    const [site] = await ctx.db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(ctx.actor.orgId)))
      .limit(1);
    if (!site) throw notFound("Site");
    const [{ n }] = await ctx.db.select({ n: count() }).from(testScenarios).where(eq(testScenarios.siteId, input.siteId));
    if (Number(n) >= SCENARIOS_PER_STORE) {
      throw conflict(`This store already keeps ${SCENARIOS_PER_STORE} questions. Delete one first.`);
    }
    const [taken] = await ctx.db
      .select({ id: testScenarios.id })
      .from(testScenarios)
      .where(and(eq(testScenarios.siteId, input.siteId), eq(testScenarios.name, input.name)))
      .limit(1);
    if (taken) throw conflict("A saved question with that name already exists on this store.");
    const [row] = await ctx.db
      .insert(testScenarios)
      .values({
        siteId: input.siteId,
        name: input.name,
        query: input.query,
        profile: input.shopper,
        createdBy: `${ctx.actor.type}:${ctx.actor.id}`,
      })
      .returning();
    ctx.recordDiff({
      entity: "test_scenario",
      entityId: String(row.id),
      path: "scenario",
      before: null,
      after: { siteId: input.siteId, name: input.name, query: input.query, shopper: input.shopper },
    });
    return { id: row.id, siteId: row.siteId, name: row.name, query: row.query, shopper: input.shopper };
  },
});

export const deleteScenario = defineAction({
  id: "testLab.deleteScenario",
  description: "Delete a saved Test Lab question. Results already recorded from it stay.",
  input: z.object({ scenarioId: z.number().int().positive() }).strict(),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  inverse: (r) => {
    const was = r.diff.find((d) => d.path === "scenario")?.before as Record<string, unknown> | null | undefined;
    return was ? { actionId: "testLab.saveScenario", input: was, conflictCheck: "none" } : null;
  },
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Saved question");
    const [row] = await ctx.db
      .delete(testScenarios)
      .where(and(eq(testScenarios.id, input.scenarioId), siteScope(ctx.actor.orgId, testScenarios.siteId)))
      .returning();
    if (!row) throw notFound("Saved question");
    ctx.recordDiff({
      entity: "test_scenario",
      entityId: String(row.id),
      path: "scenario",
      before: { siteId: row.siteId, name: row.name, query: row.query, shopper: row.profile },
      after: null,
    });
    return { id: row.id, deleted: true };
  },
});
