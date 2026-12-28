import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";
import { agentUsage, db, type AgentKind, type Organization } from "../db";
import { entitlementsFor } from "../plans";
import { AGENT_MODELS, allowanceFor, usagePeriodStart, type AgentAllowance } from "./config";

/**
 * The beta usage ledger (D47) — tokens per turn, summed per org per month.
 */

/** What a token of each row's model counts for. Rows from before the choice were all Sonnet: 1. */
const rate = sql`case ${agentUsage.model} ${sql.join(
  Object.values(AGENT_MODELS).map((m) => sql`when ${m.id} then ${m.allowanceRate}::numeric`),
  sql` `,
)} else 1 end`;

/** Where the org stands against this month's allowance, which is its current plan's. */
export async function allowanceForOrg(org: Organization, now = new Date()): Promise<AgentAllowance> {
  const [row] = await db
    .select({
      used: sql<string>`ceil(coalesce(sum((${agentUsage.inputTokens} + ${agentUsage.outputTokens}) * ${rate}), 0))`,
    })
    .from(agentUsage)
    .where(and(eq(agentUsage.orgId, org.id), gte(agentUsage.createdAt, usagePeriodStart(now))));
  return allowanceFor(Number(row?.used ?? 0), entitlementsFor(org).aiSonnetTokensPerMonth, now);
}

/**
 * Record one turn's spend.
 *
 * **Never throws.** It runs after the reply has streamed; a failed write must
 * not turn a finished answer into an error. The cost of losing a row is that
 * one turn goes uncounted against a free beta's cap, which is the survivable
 * direction — logged loudly so a pattern of it is noticed.
 */
export async function recordUsage(entry: {
  orgId: string;
  /** Null for a Test Lab run, which has no conversation. */
  sessionId: string | null;
  agent: AgentKind | "test_lab";
  model: string;
  inputTokens: number | undefined;
  outputTokens: number | undefined;
}): Promise<void> {
  try {
    await db.insert(agentUsage).values({
      orgId: entry.orgId,
      sessionId: entry.sessionId,
      agent: entry.agent,
      model: entry.model,
      inputTokens: Math.max(0, Math.trunc(entry.inputTokens ?? 0)),
      outputTokens: Math.max(0, Math.trunc(entry.outputTokens ?? 0)),
    });
  } catch (e) {
    console.error("[agents] could not record usage", { agent: entry.agent, sessionId: entry.sessionId, error: e });
  }
}
