import type { Shopper, TestRunResult } from "../test-lab/types";
import { invokeAction } from "./actions";
import { apiGet, apiPost } from "./client";
import { callWhenLive } from "./planned";
import type { Paginated } from "./types";

export type { Blocker, Fix, SeenProduct, Shopper, TestRunResult } from "../test-lab/types";

/**
 * ✅ LIVE — the Test Lab (§12, D162).
 *
 * A run is a real model call on the team's monthly allowance, answered when it has
 * finished: usually under a minute, two and a half at most. Refusals are the agents'
 * own: `409 QUOTA_EXCEEDED`, `429 RATE_LIMITED`, `503 CONFIGURATION_REQUIRED`, and
 * `502 UPSTREAM_ERROR` when the model gave no answer, which says nothing about the store.
 */
const TEST_LAB_API_LIVE = true;
const SECTION = "API §12";

export type TestRun = {
  id: number;
  siteId: number;
  scenarioId: number | null;
  query: string;
  shopper: Shopper;
  shopperName: string;
  modelName: string;
  createdAt: string;
  result: TestRunResult;
};

export type TestScenario = {
  id: number;
  siteId: number;
  name: string;
  query: string;
  shopper: Shopper;
  createdAt: string;
  /** The newest run of it. Null when it has not been run. */
  lastRun: { id: number; createdAt: string; picked: string[]; missing: number } | null;
};

export type TestScenarios = { items: TestScenario[]; shoppers: { id: Shopper; name: string; about: string }[] };

export function runTest(
  body: { siteId: number; query: string; shopper: Shopper; model?: string; scenarioId?: number },
  init?: RequestInit,
) {
  return callWhenLive(TEST_LAB_API_LIVE, SECTION, () => apiPost<{ run: TestRun }>("/api/test-lab/run", body, init));
}

export function listTestScenarios(query?: { siteId?: number }, init?: RequestInit) {
  return callWhenLive(TEST_LAB_API_LIVE, SECTION, () => apiGet<TestScenarios>("/api/test-lab/scenarios", query, init));
}

export function listTestRuns(query?: { siteId?: number; scenarioId?: number; page?: number; limit?: number }, init?: RequestInit) {
  return callWhenLive(TEST_LAB_API_LIVE, SECTION, () => apiGet<Paginated<TestRun>>("/api/test-lab/runs", query, init));
}

/** Undoable. At most 50 per store, and a name is used once per store. */
export function saveTestScenario(body: { siteId: number; name: string; query: string; shopper: Shopper }, init?: RequestInit) {
  return invokeAction<{ id: number; name: string }>("testLab.saveScenario", body, init);
}

/** Undoable. Results already recorded stay. */
export function deleteTestScenario(body: { scenarioId: number }, init?: RequestInit) {
  return invokeAction<{ id: number; deleted: true }>("testLab.deleteScenario", body, init);
}
