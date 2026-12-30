import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import { getAction, invokeAction } from "../actions";
import { ApiError, conflict, notFound } from "../api";
import type { AuthContext } from "../auth/session";
import type { HostOutcome } from "../actions/definitions/sites";
import { mainCurrency } from "../commerce/store-currency";
import {
  actionInvocations,
  agentProposals,
  agentSessions,
  db,
  products,
  shippingZones,
  variants,
  type AgentKind,
  type AgentProposal,
  type DiffEntry,
  type Site,
} from "../db";
import { storefrontUrl } from "../queries";
import { affectedCount, createdItems, describeOutcomes, sameDiff } from "./proposal-diff";

/**
 * Agent proposals (D47) — a stored dry run waiting for a person.
 *
 * The agent creates these and can do nothing else to them. Approval, the only
 * path to a write, runs as the **approving person** through `invokeAction`, so
 * their permission, their step-up and their name are what the audit row holds.
 */

function newProposalId() {
  return `ap_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

export async function createProposal(input: {
  sessionId: string;
  orgId: string;
  agent: AgentKind;
  actionId: string;
  actionInput: unknown;
  diff: DiffEntry[];
  riskTier: AgentProposal["riskTier"];
  summary: string;
  rationale: string | null;
}): Promise<AgentProposal> {
  const [row] = await db
    .insert(agentProposals)
    .values({
      id: newProposalId(),
      sessionId: input.sessionId,
      orgId: input.orgId,
      agent: input.agent,
      actionId: input.actionId,
      input: input.actionInput,
      diff: input.diff,
      riskTier: input.riskTier,
      summary: input.summary,
      rationale: input.rationale,
      affectedCount: affectedCount(input.diff),
    })
    .returning();
  return row;
}

/** The product ids an input names, for the card to show by name. */
const productIdsIn = (input: unknown): number[] => {
  const ids = (input as { productIds?: unknown } | null)?.productIds;
  return Array.isArray(ids) ? ids.filter((id): id is number => Number.isInteger(id)) : [];
};

/**
 * What the amounts in each proposal are in. An action takes them as whole minor
 * units, and only the product or the store says of what.
 */
async function currenciesOf(rows: AgentProposal[]): Promise<Map<string, string>> {
  const field = (p: AgentProposal, key: string) => {
    const value = (p.input as Record<string, unknown> | null)?.[key];
    return typeof value === "number" ? value : null;
  };
  const wanted = (key: string) => [...new Set(rows.map((p) => field(p, key)).filter((id): id is number => id !== null))];
  const [productIds, variantIds, zoneIds] = [wanted("productId"), wanted("variantId"), wanted("zoneId")];
  const [ofProduct, ofVariant, zones] = await Promise.all([
    productIds.length ? db.select({ id: products.id, currency: products.currency }).from(products).where(inArray(products.id, productIds)) : [],
    variantIds.length
      ? db
          .select({ id: variants.id, currency: products.currency })
          .from(variants)
          .innerJoin(products, eq(products.id, variants.productId))
          .where(inArray(variants.id, variantIds))
      : [],
    zoneIds.length ? db.select({ id: shippingZones.id, siteId: shippingZones.siteId }).from(shippingZones).where(inArray(shippingZones.id, zoneIds)) : [],
  ]);
  const siteOf = (p: AgentProposal) => field(p, "siteId") ?? zones.find((z) => z.id === field(p, "zoneId"))?.siteId ?? null;
  const ofSite = new Map(
    await Promise.all(
      [...new Set(rows.map(siteOf).filter((id): id is number => id !== null))].map(async (id) => [id, await mainCurrency(id)] as const),
    ),
  );
  const found = new Map<string, string>();
  for (const p of rows) {
    const own = (p.input as { currency?: unknown } | null)?.currency;
    const currency =
      (typeof own === "string" ? own.toUpperCase() : null) ??
      ofProduct.find((r) => r.id === field(p, "productId"))?.currency ??
      ofVariant.find((r) => r.id === field(p, "variantId"))?.currency ??
      ofSite.get(siteOf(p) ?? -1);
    if (currency) found.set(p.id, currency);
  }
  return found;
}

/**
 * Proposals as a card draws them, with what is read rather than stored:
 * whether the applied change was later undone, what it made, and what the
 * numbers in it stand for. The undo lives on the invocation, not the proposal:
 * `undoInvocation` is the ordinary registry undo and knows nothing about
 * agents, so a copy here could drift.
 */
export async function serializeProposals(rows: AgentProposal[]) {
  const invocationIds = rows.flatMap((p) => p.invocationId ?? []);
  const productIds = [...new Set(rows.flatMap((p) => productIdsIn(p.input)))];
  const [applied, named, currencies] = await Promise.all([
    invocationIds.length
      ? db
          .select({ id: actionInvocations.id, diff: actionInvocations.diff, undoneBy: actionInvocations.undoneByInvocationId })
          .from(actionInvocations)
          .where(inArray(actionInvocations.id, invocationIds))
      : [],
    productIds.length ? db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds)) : [],
    currenciesOf(rows),
  ]);

  return rows.map((p) => {
    const invocation = applied.find((a) => a.id === p.invocationId);
    const names = new Set(productIdsIn(p.input));
    return {
      id: p.id,
      sessionId: p.sessionId,
      agent: p.agent,
      actionId: p.actionId,
      input: p.input,
      riskTier: p.riskTier,
      summary: p.summary,
      rationale: p.rationale,
      diff: p.diff,
      affectedCount: p.affectedCount,
      status: p.status,
      /**
       * The audit row approval produced. Undo is `POST /api/actions/{actionId}/undo`
       * with `{ invocationId }` — the receipt's Undo button needs both.
       */
      invocationId: p.invocationId,
      /** The invocation that reversed it, once undone — the card then offers no second Undo. */
      undoneByInvocationId: invocation?.undoneBy ?? null,
      /** Whether an approval can be undone. A new product cannot: it may have been sold by then. */
      undoable: getAction(p.actionId)?.undoable ?? false,
      /** What approving it made, by the numbers it was saved under. */
      created: createdItems((invocation?.diff ?? []) as DiffEntry[]),
      /** What its amounts are in, or null when it has none to show. */
      currency: currencies.get(p.id) ?? null,
      /** The products its input names. */
      products: named.filter((n) => names.has(n.id)),
      error: p.error,
      decidedAt: p.decidedAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
    };
  });
}
export type SerializedProposal = Awaited<ReturnType<typeof serializeProposals>>[number];

const serializeProposal = async (row: AgentProposal) => (await serializeProposals([row]))[0];

export const proposalsForSession = async (sessionId: string): Promise<SerializedProposal[]> =>
  serializeProposals(
    await db.select().from(agentProposals).where(eq(agentProposals.sessionId, sessionId)).orderBy(asc(agentProposals.createdAt)),
  );

/** The newest cards are the ones a reply is about, and an old conversation can hold hundreds. */
const OUTCOMES_TOLD = 60;

/** `describeOutcomes` for a conversation, or "" when it has no cards. */
export async function proposalOutcomes(sessionId: string): Promise<string> {
  return describeOutcomes((await proposalsForSession(sessionId)).slice(-OUTCOMES_TOLD));
}

/**
 * A proposal, if it belongs to a session this person owns.
 *
 * Owner-only in the beta: the person who asked the agent is the person who
 * decides. Anyone else gets the `404` an unknown id gets.
 */
async function ownedProposal(id: string, owner: { orgId: string; userId: string }) {
  const [row] = await db
    .select({ proposal: agentProposals })
    .from(agentProposals)
    .innerJoin(agentSessions, eq(agentSessions.id, agentProposals.sessionId))
    .where(
      and(
        eq(agentProposals.id, id),
        eq(agentProposals.orgId, owner.orgId),
        eq(agentSessions.userId, owner.userId),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Proposal");
  return row.proposal;
}

/**
 * Refusals that leave the proposal **pending**, because the merchant can fix
 * them and approve again: a second factor, a plan, a card, or an agent still
 * editing the draft it would publish. Anything else is a real failure of this
 * change and is recorded as one.
 */
const RETRYABLE = new Set(["AGENT_EDITING", "MFA_REQUIRED", "TRIAL_ENDED", "PAYMENT_PAST_DUE", "ACCOUNT_CLOSED", "RATE_LIMITED"]);

function ownerOf(auth: AuthContext) {
  if (!auth.user) {
    // Routes refuse tokens before this; asserted again because the owner check
    // below is meaningless without a person.
    throw new ApiError("UNAUTHORIZED", 401, "Agent proposals are decided by a signed-in person.");
  }
  return { orgId: auth.org.id, userId: auth.user.id };
}

/** Where a store that was just opened answers, or why it does not yet: opening it and reaching it are two facts. */
const openedStore = ({ site, host }: { site: Site; host: HostOutcome }) => ({
  url: storefrontUrl(site),
  problem: host.hostAttached ? null : host.hostProblem,
});

export async function approveProposal(id: string, auth: AuthContext) {
  const owner = ownerOf(auth);
  const proposal = await ownedProposal(id, owner);
  if (proposal.status !== "pending") {
    throw conflict(`This proposal is already ${proposal.status}.`);
  }

  // Claim it, so a second click — or a second tab — cannot execute it twice.
  const [claimed] = await db
    .update(agentProposals)
    .set({ status: "approving" })
    .where(and(eq(agentProposals.id, id), eq(agentProposals.status, "pending")))
    .returning();
  if (!claimed) throw conflict("This proposal is already being decided.");

  const settle = (patch: Partial<typeof agentProposals.$inferInsert>) =>
    db
      .update(agentProposals)
      .set(patch)
      .where(eq(agentProposals.id, id))
      .returning()
      .then(([row]) => row);

  let fresh: DiffEntry[];
  try {
    /**
     * The same input, dry-run again **as the approver**. Their permission is
     * checked here first, and the diff is what this exact invocation would
     * write right now.
     */
    fresh = (await invokeAction(proposal.actionId, proposal.input, { actor: auth.actor, dryRun: true }))
      .diff;
  } catch (e) {
    await settleRefusal(e);
    throw e;
  }

  if (!sameDiff(fresh, proposal.diff)) {
    await settle({ status: "stale", decidedByUserId: owner.userId, decidedAt: new Date() });
    throw new ApiError(
      "CONFLICT",
      409,
      "The store changed after this was proposed, so the change shown is no longer the change " +
        "that would be made. Nothing was applied. Ask the agent to propose it again.",
      { proposalId: id, status: "stale", proposed: proposal.diff, current: fresh },
    );
  }

  try {
    const outcome = await invokeAction(proposal.actionId, proposal.input, { actor: auth.actor });
    const row = await settle({
      status: "executed",
      invocationId: outcome.invocationId,
      decidedByUserId: owner.userId,
      decidedAt: new Date(),
      error: null,
    });
    return {
      proposal: await serializeProposal(row),
      invocation: {
        id: outcome.invocationId,
        undoable: outcome.undoable,
        diff: outcome.diff,
      },
      opened: proposal.actionId === "sites.publish" ? openedStore(outcome.result as { site: Site; host: HostOutcome }) : null,
    };
  } catch (e) {
    await settleRefusal(e);
    throw e;
  }

  async function settleRefusal(e: unknown) {
    if (e instanceof ApiError && RETRYABLE.has(e.code)) {
      await settle({ status: "pending" });
      return;
    }
    await settle({
      status: "failed",
      error: e instanceof Error ? e.message : String(e),
      decidedByUserId: owner.userId,
      decidedAt: new Date(),
    });
  }
}

export async function rejectProposal(id: string, auth: AuthContext) {
  const owner = ownerOf(auth);
  await ownedProposal(id, owner);
  const [row] = await db
    .update(agentProposals)
    .set({ status: "rejected", decidedByUserId: owner.userId, decidedAt: new Date() })
    .where(and(eq(agentProposals.id, id), eq(agentProposals.status, "pending")))
    .returning();
  if (!row) throw conflict("Only a pending proposal can be rejected.");
  return serializeProposal(row);
}
