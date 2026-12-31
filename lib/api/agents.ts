import { apiGet, apiPost } from "./client";
import { callWhenLive } from "./planned";
import { ApiClientError } from "./types";
import type { DiffEntry } from "./actions";

const AGENTS_SECTION = "API §27";

/**
 * Merchant agents (§27, D47) — the Catalog agent, the assistant and the brand
 * agent (D51), in beta. The Catalog and brand agents propose, new items included (D172).
 *
 * **The chat itself is not a function here.** `POST /api/agents/:agent/chat`
 * streams an AI SDK UI message stream, which is `useChat`'s job — see
 * {@link agentChatEndpoint} and `docs/FRONTEND.md` for the transport. What this
 * service covers is everything around the stream: the directory, the beta
 * allowance, past sessions, and the decision on each proposal.
 *
 * **A proposal is the only thing a screen can act on, and approving it is the
 * only way an agent's suggestion becomes a change.** Render `diff` — the dry
 * run's real output — on the card, never the model's prose about it.
 */

const AGENTS_API_LIVE = true;

/**
 * `assistant` is the dashboard-wide guide (2026-10-17): answers questions,
 * reads the setup checklist, points to pages and agents. It **proposes
 * nothing**, so its transcripts never carry proposal cards.
 */
export type AgentKind = "catalog" | "assistant" | "brand";

/**
 * Where the merchant is in the site editor, sent as `context` with every
 * brand-agent message (D51). `siteId` is required for the brand agent; the
 * rest tells it what "this" means and is re-checked against the site.
 */
export type AgentEditorContext = {
  siteId: number;
  pageId?: number;
  selectedNodeId?: string | null;
  /** Every selected block, when there are several (D175). */
  selectedNodeIds?: string[];
  /** The selected element in words, kept with the message so the chat can show it. The agent is never told it. */
  about?: string;
  /** Asked from this property in the inspector, by the name the inspector gives it. */
  property?: string;
  breakpoint?: "base" | "sm" | "md" | "lg";
  path?: string;
};

/** One of the models a person may pick for any agent (D119). The list comes from the directory. */
export type AgentModel = {
  /** Sent as `model` with each message: `"haiku"`, `"sonnet"` or `"opus"`. */
  id: string;
  name: string;
  /** What it is good for. */
  about: string;
  /** How fast it uses the allowance. **Always shown beside the choice** (owner, 2026-12-26). */
  usage: string;
};

export type AgentAllowance = {
  /** Weighted by the model's price, so show it as a share of `capTokens`, never as a token count. */
  usedTokens: number;
  capTokens: number;
  remainingTokens: number;
  /** False once the month's beta allowance is spent; chat answers `409 QUOTA_EXCEEDED`. */
  allowed: boolean;
  periodStart: string;
  resetsAt: string;
};

export type AgentDirectory = {
  /**
   * `href` is the page the agent lives on (`/dashboard/catalog`); `null` means
   * every dashboard page — the assistant.
   */
  agents: {
    id: AgentKind;
    name: string;
    description: string;
    beta: true;
    href: string | null;
    /**
     * `"editor"` — the brand agent — lives inside the site editor, not the
     * dashboard drawer: picking it from the Agents menu should go to `href`.
     */
    surface: "drawer" | "editor";
  }[];
  /** Markii's deployment can call a model. False → show *configuration required*, not an error. */
  configured: boolean;
  models: AgentModel[];
  /** What to select when the person has not chosen. */
  defaultModel: string;
  /** This org's month. A separate fact from `configured`; never merge them into one "available". */
  allowance: AgentAllowance;
};

export type AgentProposalStatus =
  | "pending"
  /** An approval is in flight. Treat as pending with the buttons disabled. */
  | "approving"
  | "executed"
  | "rejected"
  | "failed"
  /** The store changed after it was proposed; nothing was applied. Offer "ask again", not "retry". */
  | "stale";

export type AgentProposal = {
  id: string;
  sessionId: string;
  agent: AgentKind;
  /** The registry action approval runs — `catalog.createProduct`, `inventory.adjust`, … */
  actionId: string;
  input: unknown;
  riskTier: "read" | "low" | "medium" | "high";
  /** The model's one-liner. Label it as the agent's words. */
  summary: string;
  rationale: string | null;
  /** The dry run's field-level diff — what the card shows and what approval writes. */
  diff: DiffEntry[];
  affectedCount: number;
  status: AgentProposalStatus;
  /** Set once executed. Undo is `POST /api/actions/{actionId}/undo` with `{ invocationId }`. */
  invocationId: string | null;
  /**
   * The invocation that reversed this change, once it has been undone — from
   * anywhere, the card or the audit log. Null otherwise. An undone card shows
   * "Undone" and no Undo button.
   */
  undoneByInvocationId: string | null;
  /** False: once applied it cannot be undone (a new product, a delivery zone), so offer no Undo. */
  undoable: boolean;
  /** What approving it made: `product`, `category`, `collection`, `blogPost`, `form` or `shippingZone`, and its id. Empty until then. */
  created: { entity: string; id: string }[];
  /** What the amounts in `input` and `diff` are in. They are whole minor units. */
  currency: string | null;
  /** The products `input.productIds` names. One that is missing here has been deleted. */
  products: { id: number; name: string }[];
  error: string | null;
  decidedAt: string | null;
  createdAt: string;
};

export type AgentSessionSummary = {
  id: string;
  agent: AgentKind;
  /** The storefront a brand-agent conversation is about; null for the others. */
  siteId: number | null;
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentSessionDetail = AgentSessionSummary & {
  /** AI SDK `UIMessage[]` — pass straight to `useChat({ messages })`. */
  messages: unknown[];
  proposals: AgentProposal[];
};

export type AgentApproval = {
  proposal: AgentProposal;
  invocation: { id: string; undoable: boolean; diff: DiffEntry[] };
  /** For the card that opens a store: its address, and why it does not answer yet, if it does not. */
  opened: { url: string; problem: string | null } | null;
};

/**
 * Where `useChat`'s transport posts. Send `{ sessionId?, model?, message }` — the new
 * message only — and read `x-agent-session-id` off the first response.
 */
export function agentChatEndpoint(agent: AgentKind): string {
  return `/api/agents/${agent}/chat`;
}

export function getAgentDirectory(init?: RequestInit) {
  return callWhenLive(AGENTS_API_LIVE, AGENTS_SECTION, () =>
    apiGet<AgentDirectory>("/api/agents", undefined, init),
  );
}

/**
 * The caller's sessions. **Pass `agent` from a panel** — a session only
 * continues with the agent that started it, so an unfiltered list in the
 * Catalog panel would offer assistant conversations that answer `409`.
 */
export function listAgentSessions(query?: { agent?: AgentKind; siteId?: number }, init?: RequestInit) {
  return callWhenLive(AGENTS_API_LIVE, AGENTS_SECTION, () =>
    apiGet<{ items: AgentSessionSummary[] }>("/api/agents/sessions", query, init),
  );
}

export function getAgentSession(id: string, init?: RequestInit) {
  return callWhenLive(AGENTS_API_LIVE, AGENTS_SECTION, () =>
    apiGet<AgentSessionDetail>(`/api/agents/sessions/${encodeURIComponent(id)}`, undefined, init),
  );
}

/**
 * Apply a proposal. Can answer:
 * - `409` with `details.status === "stale"` — the store changed; nothing applied.
 * - `403 MFA_REQUIRED` — the dashboard's step-up modal handles it; the proposal stays pending.
 * - the action's own refusals (`FORBIDDEN` for a role without `catalog.write`, `TRIAL_ENDED`, …).
 */
export function approveAgentProposal(id: string, init?: RequestInit) {
  return callWhenLive(AGENTS_API_LIVE, AGENTS_SECTION, () =>
    apiPost<AgentApproval>(`/api/agents/proposals/${encodeURIComponent(id)}/approve`, undefined, init),
  );
}

export function rejectAgentProposal(id: string, init?: RequestInit) {
  return callWhenLive(AGENTS_API_LIVE, AGENTS_SECTION, () =>
    apiPost<{ proposal: AgentProposal }>(
      `/api/agents/proposals/${encodeURIComponent(id)}/reject`,
      undefined,
      init,
    ),
  );
}

/** A document an agent can be given (D176). Send `url`, `mediaType` and `name` as a `file` part; `url` is opaque and opens nothing. */
export type AgentDocument = {
  url: string;
  mediaType: string;
  name: string;
  /** "PDF", "Word document". */
  label: string;
  /** "12 pages", "3 sheets", or null. */
  size: string | null;
  /** False for a PDF that is pictures of pages: the agent has to look at each one. */
  hasText: boolean;
};

/**
 * Uploads a document and has it read. State `CHAT_FILES_TEXT` (`lib/upload-limits.ts`)
 * beside every control that calls this. A file that cannot be read is refused with
 * the reason in the message, which is written for the merchant.
 */
export async function addAgentDocument(file: File, init?: RequestInit): Promise<AgentDocument> {
  const name = file.name.slice(-200);
  const slot = await callWhenLive(AGENTS_API_LIVE, AGENTS_SECTION, () =>
    apiPost<{ id: string; uploadUrl: string; method: string; headers: Record<string, string> }>(
      "/api/agents/documents",
      { name, sizeBytes: file.size },
      init,
    ),
  );
  const put = await fetch(slot.uploadUrl, { method: slot.method, headers: slot.headers, body: file, signal: init?.signal }).catch(() => null);
  if (!put?.ok) throw new ApiClientError(502, "UPLOAD_FAILED", "The upload was interrupted. Check your connection and try again.");
  return apiPost<AgentDocument>(`/api/agents/documents/${encodeURIComponent(slot.id)}`, { name }, init);
}
