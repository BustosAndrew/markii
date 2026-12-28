import "server-only";

import { and, count, desc, eq, inArray } from "drizzle-orm";
import { db, testRuns, testScenarios, type TestRun, type TestScenario } from "../db";
import { AGENT_MODELS } from "../ops-agents/config";
import { siteScope } from "../tenancy";
import { SHOPPERS, type Blocker, type Shopper, type TestRunResult } from "./types";

const modelName = (id: string) => Object.values(AGENT_MODELS).find((m) => m.id === id)?.name ?? id;
const shopperName = (key: string) => SHOPPERS[key as Shopper]?.name ?? key;

/** Runs kept before 2026-12-29 hold each blocker as its sentence alone. */
const readable = (r: TestRunResult): TestRunResult => ({
  ...r,
  checkout: { ...r.checkout, blockers: (r.checkout.blockers as (Blocker | string)[]).map((b) => (typeof b === "string" ? { text: b, fix: null } : b)) },
});

export const runJson = (r: TestRun) => ({
  id: r.id,
  siteId: r.siteId,
  scenarioId: r.scenarioId,
  query: r.query,
  shopper: r.profile as Shopper,
  shopperName: shopperName(r.profile),
  modelName: modelName(r.model),
  createdAt: r.createdAt.toISOString(),
  result: readable(r.result),
});

const scenarioJson = (s: TestScenario, last: TestRun | undefined) => ({
  id: s.id,
  siteId: s.siteId,
  name: s.name,
  query: s.query,
  shopper: s.profile as Shopper,
  createdAt: s.createdAt.toISOString(),
  /** What the newest run of it recommended. Null when it has not been run. */
  lastRun: last
    ? { id: last.id, createdAt: last.createdAt.toISOString(), picked: last.result.picked.map((p) => p.name), missing: last.result.missing.length }
    : null,
});

export async function listScenarios(orgId: string, siteId?: number) {
  const rows = await db
    .select()
    .from(testScenarios)
    .where(and(siteScope(orgId, testScenarios.siteId), siteId ? eq(testScenarios.siteId, siteId) : undefined))
    .orderBy(testScenarios.siteId, testScenarios.name);
  if (rows.length === 0) return [];
  const newest = await db
    .selectDistinctOn([testRuns.scenarioId])
    .from(testRuns)
    .where(inArray(testRuns.scenarioId, rows.map((r) => r.id)))
    .orderBy(testRuns.scenarioId, desc(testRuns.id));
  return rows.map((s) => scenarioJson(s, newest.find((r) => r.scenarioId === s.id)));
}

export async function listRuns(
  orgId: string,
  { siteId, scenarioId, limit, offset }: { siteId?: number; scenarioId?: number; limit: number; offset: number },
) {
  const where = and(
    siteScope(orgId, testRuns.siteId),
    siteId ? eq(testRuns.siteId, siteId) : undefined,
    scenarioId ? eq(testRuns.scenarioId, scenarioId) : undefined,
  );
  const [rows, [{ n }]] = await Promise.all([
    db.select().from(testRuns).where(where).orderBy(desc(testRuns.id)).limit(limit).offset(offset),
    db.select({ n: count() }).from(testRuns).where(where),
  ]);
  return { items: rows.map(runJson), total: Number(n) };
}

