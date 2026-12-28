import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { notFound } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { db, sites, testRuns, testScenarios } from "@/lib/db";
import { AGENT_MODEL_KEYS, AGENT_MODELS, DEFAULT_AGENT_MODEL } from "@/lib/ops-agents/config";
import { openModel } from "@/lib/ops-agents/gate";
import { loadSite } from "@/lib/storefront";
import { ownSites } from "@/lib/tenancy";
import { runJson } from "@/lib/test-lab/queries";
import { runTest } from "@/lib/test-lab/run";
import { QUERY_MAX, SHOPPER_KEYS } from "@/lib/test-lab/types";

/** A run reads several products and thinks about them. It stops itself before this (`TIME_LIMIT_MS`). */
export const maxDuration = 200;

const bodySchema = z
  .object({
    siteId: z.number().int().positive(),
    query: z.string().trim().min(1).max(QUERY_MAX),
    shopper: z.enum(SHOPPER_KEYS),
    model: z.enum(AGENT_MODEL_KEYS).default(DEFAULT_AGENT_MODEL),
    /** The saved question this came from, so its results can be compared over time. */
    scenarioId: z.number().int().positive().optional(),
  })
  .strict();

/**
 * `POST /api/test-lab/run` (§12, D162) — one run, answered when it is finished.
 *
 * **A signed-in person only**, like the agents: it spends the org's model allowance,
 * and an API token brings its own model. It writes its own result and nothing
 * else, so it is not a registry action.
 */
export const POST = orgHandler(
  async (req, { session }) => {
    const input = bodySchema.parse(await req.json());
    const [site] = await db
      .select({ id: sites.id, slug: sites.slug })
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(session.org.id)))
      .limit(1);
    if (!site) throw notFound("Site");
    if (input.scenarioId) {
      const [saved] = await db
        .select({ id: testScenarios.id })
        .from(testScenarios)
        .where(and(eq(testScenarios.id, input.scenarioId), eq(testScenarios.siteId, site.id)))
        .limit(1);
      if (!saved) throw notFound("Saved question");
    }
    const data = await loadSite(site.slug);
    if (!data) throw notFound("Site");

    const { model, userId } = await openModel(session, input.model, {
      what: "testLab.run",
      tokenRefusal: "The Test Lab is used from the dashboard. An API token cannot run a test.",
    });
    const result = await runTest({
      orgId: session.org.id,
      data,
      query: input.query,
      shopper: input.shopper,
      model,
      modelKey: input.model,
      signal: req.signal,
    });
    const [row] = await db
      .insert(testRuns)
      .values({
        siteId: site.id,
        scenarioId: input.scenarioId ?? null,
        query: input.query,
        profile: input.shopper,
        model: AGENT_MODELS[input.model].id,
        result,
        createdBy: userId,
      })
      .returning();
    return NextResponse.json({ run: runJson(row) });
  },
  { permission: "catalog.read" },
);
