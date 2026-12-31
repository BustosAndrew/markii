import "server-only";

import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
  type ModelMessage,
  type ToolSet,
  type UIMessage,
} from "ai";
import { z } from "zod";
import { ApiError, badRequest } from "../api";
import { CHAT_DOCUMENT_TYPES, MAX_CHAT_DOCUMENTS, MAX_CHAT_PICTURES, PHOTO_EXTENSIONS } from "../upload-limits";
import type { AuthContext } from "../auth/session";
import { roleHasPermission } from "../auth/permissions";
import { acquireAgentLease, AGENT_LEASE_RENEW_MS, releaseAgentLease, renewAgentLease } from "../builder/lease";
import { AGENT_KINDS, type AgentKind } from "../db";
import { assistantInstructions, assistantTools } from "./assistant/agent";
import { helpTopics } from "./assistant/help";
import { brandInstructions, brandTools } from "./brand/agent";
import { assertOwnAttachments, isDocument, withAttachmentsForModel } from "./brand/attachments";
import { brandSite, editorContextSchema, liveContext, type EditorContext } from "./brand/context";
import { previousTurnStart } from "./brand/format";
import { catalogInstructions, catalogTools } from "./catalog/agent";
import { listStores } from "./catalog/reads";
import { DOCUMENT_URL } from "./documents/store";
import { setupLines } from "./guide-tools";
import type { TurnContext } from "./propose-tools";
import { proposalOutcomes } from "./proposals";
import {
  AGENT_MAX_OUTPUT_TOKENS,
  AGENT_MAX_STEPS,
  AGENT_MODEL_KEYS,
  AGENT_MODELS,
  BRAND_MAX_OUTPUT_TOKENS,
  BRAND_MAX_STEPS,
  DEFAULT_AGENT_MODEL,
} from "./config";
import { MODEL_OPTIONS, openModel } from "./gate";
import { createSession, ownedSession, saveMessages, titleFrom } from "./sessions";
import { withoutThinking } from "./transcript";
import { recordUsage } from "./usage";

/**
 * Merchant agents (D47). One agent per area — Catalog first — plus the
 * general assistant, all sharing this turn loop, the proposal flow, the audit
 * trail and the beta cap.
 */

export function isAgentKind(value: string): value is AgentKind {
  return (AGENT_KINDS as readonly string[]).includes(value);
}

/**
 * What the dashboard shows about each agent before a conversation starts.
 *
 * `href` is the page an agent lives on; `null` means it belongs on every
 * dashboard page, which is the assistant's whole point.
 */
export const AGENT_DIRECTORY: Record<
  AgentKind,
  {
    name: string;
    description: string;
    beta: true;
    href: string | null;
    /**
     * Where the chat opens: the dashboard's agent drawer, or inside the site
     * editor — the brand agent works on one storefront's design beside its
     * preview, so a drawer on another page has nothing to show it working on.
     */
    surface: "drawer" | "editor";
  }
> = {
  assistant: {
    name: "Assistant",
    description:
      "Answers questions about Markii, walks you through setting up your store, and points you to " +
      "the right page or agent. Read-only — it changes nothing.",
    beta: true,
    href: null,
    surface: "drawer",
  },
  catalog: {
    name: "Catalog agent",
    description:
      "Adds products, categories and collections, finds gaps and proposes fixes to copy, prices and stock. You approve each one.",
    beta: true,
    href: "/dashboard/catalog",
    surface: "drawer",
  },
  brand: {
    name: "Brand agent",
    description:
      "Builds or redesigns your store with you in the site editor, beside a live preview. It edits your " +
      "draft design, and proposes products, posts, forms, delivery and publishing for you to approve.",
    beta: true,
    // The Websites list in its "open the design editor" mode — every consumer of the directory gets it.
    href: "/dashboard/websites?open=design",
    surface: "editor",
  },
};

/** What a brand turn is bound to: one site, and where the merchant is in its editor. */
type BrandBinding = {
  site: Awaited<ReturnType<typeof brandSite>>;
  editor: EditorContext;
  since: Date | null;
  onWrite: () => void;
};

/**
 * One agent's instructions and tools for a turn.
 *
 * Both take the turn, because propose tools write proposal rows to this
 * session — the assistant's allowlist is empty, so it gets none.
 */
async function agentSetup(
  agent: AgentKind,
  turn: TurnContext,
  auth: AuthContext,
  stores: Awaited<ReturnType<typeof listStores>>,
  brand: BrandBinding | null,
): Promise<{ instructions: string; tools: ToolSet; close?: () => Promise<void> }> {
  const scope = { orgId: auth.org.id, storeIds: auth.storeIds };
  const topics = helpTopics({ rootDomain: process.env.ROOT_DOMAIN?.trim() || "markii.shop" });
  switch (agent) {
    case "brand": {
      if (!brand) throw new Error("A brand turn needs its site binding");
      const [live, outcomes, setup] = await Promise.all([
        liveContext({
          orgId: auth.org.id,
          userId: turn.userId,
          sessionId: turn.sessionId,
          site: brand.site,
          editor: brand.editor,
          since: brand.since,
        }),
        proposalOutcomes(turn.sessionId),
        // Only a store that has never opened is being built from the start.
        brand.site.status === "draft" ? setupLines(auth, brand.site.id) : null,
      ]);
      return {
        instructions: brandInstructions({
          siteName: brand.site.name,
          slug: brand.site.slug,
          currency: auth.org.currency,
          live,
          outcomes,
          setup,
          topics,
        }),
        ...brandTools(turn, auth, scope, brand.site, topics, brand.onWrite),
      };
    }
    case "catalog":
      return {
        instructions: catalogInstructions({
          stores,
          currency: auth.org.currency,
          outcomes: await proposalOutcomes(turn.sessionId),
        }),
        tools: catalogTools(turn, scope),
      };
    case "assistant": {
      return {
        instructions: assistantInstructions({
          stores,
          currency: auth.org.currency,
          role: auth.role,
          topics,
        }),
        tools: assistantTools(turn, auth, scope, topics),
      };
    }
  }
}

const textPart = z.object({ type: z.literal("text"), text: z.string().min(1).max(8_000) });
/** A picture already uploaded, for the brand or Catalog agent (D171, D172). Its address is checked before anything reads it. */
const picturePart = z.object({
  type: z.literal("file"),
  mediaType: z.enum(Object.keys(PHOTO_EXTENSIONS) as [string, ...string[]]),
  url: z.string().url().max(2_000),
  filename: z.string().max(200).optional(),
});
/** A document already uploaded and read (D176), by the name `POST /api/agents/documents/:id` gave it. */
const documentPart = z.object({
  type: z.literal("file"),
  mediaType: z.enum(Object.values(CHAT_DOCUMENT_TYPES).map((t) => t.mediaType) as [string, ...string[]]),
  url: z.string().regex(DOCUMENT_URL),
  filename: z.string().max(200).optional(),
});

/**
 * The merchant's new message — and only that.
 *
 * Text, picture and document parts only, role `user` only. The history comes from the database, so
 * a client cannot submit an assistant turn, a tool call, or a tool result: the
 * model only ever sees what this server recorded.
 */
export const chatTurnSchema = z.object({
  sessionId: z.string().regex(/^as_[a-z0-9]{20}$/).optional(),
  /**
   * Where the merchant is in the site editor (brand agent only): site, open
   * page, selected block, breakpoint. Every field is re-checked against the
   * site before it reaches the model — it is a hint about attention, never a
   * grant of scope.
   */
  context: editorContextSchema.optional(),
  /** Which model answers this message. A conversation may change model at any message. */
  model: z.enum(AGENT_MODEL_KEYS).default(DEFAULT_AGENT_MODEL),
  message: z.object({
    id: z.string().min(1).max(100),
    role: z.literal("user"),
    parts: z
      .array(z.union([textPart, picturePart, documentPart]))
      .min(1)
      .max(10 + MAX_CHAT_PICTURES + MAX_CHAT_DOCUMENTS)
      .refine((parts) => parts.filter((p) => p.type === "file" && !isDocument(p)).length <= MAX_CHAT_PICTURES, `Attach at most ${MAX_CHAT_PICTURES} pictures to a message.`)
      .refine((parts) => parts.filter(isDocument).length <= MAX_CHAT_DOCUMENTS, `Attach at most ${MAX_CHAT_DOCUMENTS} documents to a message.`),
  }),
});

/**
 * Run one turn and stream it back.
 *
 * Every refusal happens **before** the stream opens, so it arrives as an
 * ordinary JSON error with a status code rather than as a half-written reply.
 */
export async function runAgentTurn(
  agent: AgentKind,
  auth: AuthContext,
  raw: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const orgId = auth.org.id;
  const body = chatTurnSchema.parse(raw);
  const { model, userId } = await openModel(auth, body.model, {
    what: `agents.${agent}.chat`,
    tokenRefusal:
      "Merchant agents are used from the dashboard. API tokens cannot start agent sessions — " +
      "an MCP client brings its own model (docs/MCP.md).",
  });

  const scope = { orgId, storeIds: auth.storeIds };

  /**
   * The brand agent edits for real, so it runs only for someone who could
   * make the same edits by hand. Checked here rather than left to each
   * action's permission check, because the turn takes the edit lease first —
   * a viewer's turn would otherwise lock the editor against the people who
   * may use it, to make edits that are then all refused.
   */
  let site: Awaited<ReturnType<typeof brandSite>> | null = null;
  if (agent === "brand") {
    if (!body.context) {
      throw new ApiError("VALIDATION_ERROR", 400, "The brand agent works on one site: send `context.siteId`.");
    }
    if (!roleHasPermission(auth.role, "cms.write")) {
      throw new ApiError("FORBIDDEN", 403, "Your role cannot edit site designs, so it cannot use the brand agent.", {
        permission: "cms.write",
      });
    }
    site = await brandSite(scope, body.context.siteId);
  }

  if (agent === "assistant" && body.message.parts.some((p) => p.type === "file")) {
    throw badRequest("The assistant does not take files. The Catalog and Brand agents do.");
  }
  assertOwnAttachments(body.message.parts, orgId);

  const names = body.message.parts.flatMap((p) => (p.type === "file" && isDocument(p) && p.filename ? [p.filename] : []));
  const firstText = body.message.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n").trim() || names.join(", ") || "Pictures";
  const session = body.sessionId
    ? await ownedSession(body.sessionId, { orgId, userId })
    : await createSession({ orgId, userId, agent, siteId: site?.id ?? null, title: titleFrom(firstText) });
  if (session.agent !== agent) {
    throw new ApiError("CONFLICT", 409, `That session belongs to the ${session.agent} agent.`);
  }
  if (site && session.siteId !== site.id) {
    throw new ApiError("CONFLICT", 409, "That conversation is about another site. Start a new one here.");
  }

  const stores = await listStores(scope);
  const turn = {
    agent,
    orgId,
    userId,
    sessionId: session.id,
    /**
     * `id` is the person the agent acts for, which is what the audit log
     * resolves an agent's name through (`lib/org/audit-query.ts`): an agent's
     * row reads as that person's agent rather than an id nobody can name.
     */
    actor: {
      type: "agent" as const,
      id: userId,
      orgId,
      onBehalfOfUserId: userId,
      sessionId: session.id,
      request: auth.actor.request,
    },
  };

  const history = session.messages as UIMessage[];
  const turnStartedAt = new Date();
  /**
   * The new message carries when it was sent. That timestamp is how the next
   * turn knows where "changes since your last reply" begin — kept in the
   * transcript rather than a column so it needs no migration and cannot
   * disagree with the message it describes. The model is kept beside it, so a
   * reopened conversation goes on with the one it was using.
   */
  const userMessage = {
    ...body.message,
    metadata: {
      sentAt: turnStartedAt.toISOString(),
      model: body.model,
      // What it was about, for the chat to show when it is opened again (D175).
      ...(site && body.context?.selectedNodeId && body.context.about ? { about: body.context.about } : {}),
      ...(site && body.context?.selectedNodeId && body.context.property ? { property: body.context.property } : {}),
    },
  } as UIMessage;

  /**
   * Abort when the client goes away **or** the lease is lost. Stop reaches the
   * server as `builder.stopAgent`, which frees the lease; the next renewal
   * notices and ends the turn here even if the chat's own abort never arrived.
   */
  const controller = new AbortController();
  signal?.addEventListener("abort", () => controller.abort(signal.reason), { once: true });

  let closeTools: (() => Promise<void>) | undefined;
  let finish = async () => {};
  if (site) {
    const boundSite = site;
    await acquireAgentLease(boundSite.id, session.id);
    const heartbeat = setInterval(() => {
      void renewAgentLease(boundSite.id, session.id).then(
        (held) => {
          if (!held) controller.abort(new Error("The agent's edit lease was released."));
        },
        () => {},
      );
    }, AGENT_LEASE_RENEW_MS);
    let finished = false;
    finish = async () => {
      if (finished) return;
      finished = true;
      clearInterval(heartbeat);
      void closeTools?.();
      await releaseAgentLease(boundSite.id, session.id);
    };
    controller.signal.addEventListener("abort", () => void finish(), { once: true });
  }

  let instructions: string;
  let tools: ToolSet;
  let messages: UIMessage[];
  let modelMessages: ModelMessage[];
  try {
    const bound = site;
    ({ instructions, tools, close: closeTools } = await agentSetup(
      agent,
      turn,
      auth,
      stores,
      bound && body.context
        ? {
            site: bound,
            editor: body.context,
            since: previousTurnStart(history),
            // Each edit renews the lease too, so a long run of writes cannot outlive it between heartbeats.
            onWrite: () => void renewAgentLease(bound.id, session.id).catch(() => {}),
          }
        : null,
    ));
    // Recorded before the model runs, so a turn that dies mid-stream still marks where it began.
    if (bound) await saveMessages(session.id, [...history, userMessage]);

    /**
     * The stored history is re-validated against **today's** tools. A tool
     * whose schema changed since the session began would otherwise hand the
     * model a call it can no longer make sense of.
     */
    messages = await validateUIMessages({
      messages: [...history, userMessage],
      // Widened only for validation, whose parameter is an index-signature
      // record; `streamText` below keeps the precise types.
      tools: tools as unknown as Parameters<typeof validateUIMessages>[0]["tools"],
    });
    // A stopped reply can end on a tool call that never got its result, which the API refuses.
    modelMessages = await convertToModelMessages(await withAttachmentsForModel(withoutThinking(messages), { orgId, userId }, agent === "brand"), { tools, ignoreIncompleteToolCalls: true });
  } catch (e) {
    // The lease would otherwise be renewed for as long as this server ran.
    await finish();
    throw e;
  }

  const result = streamText({
    model,
    instructions,
    messages: modelMessages,
    tools,
    stopWhen: isStepCount(agent === "brand" ? BRAND_MAX_STEPS : AGENT_MAX_STEPS),
    maxOutputTokens: agent === "brand" ? BRAND_MAX_OUTPUT_TOKENS : AGENT_MAX_OUTPUT_TOKENS,
    providerOptions: MODEL_OPTIONS,
    abortSignal: controller.signal,
    onError: ({ error }) => {
      // The chat only says that it failed. A bad key or an empty Anthropic balance is found here.
      console.error("[agents] model call failed", { agent, model: body.model, error });
      return finish();
    },
    onAbort: () => finish(),
    onEnd: async ({ usage }) => {
      await recordUsage({
        orgId,
        sessionId: session.id,
        agent,
        model: AGENT_MODELS[body.model].id,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      });
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      /**
       * Without this the SDK leaves the reply's id empty, so every stored
       * assistant message shared the id "" and a resumed transcript rendered
       * with duplicate React keys.
       */
      generateMessageId: () => `msg_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      onEnd: async ({ messages: finished }) => {
        // Saved before the lease goes back, so the next turn's "since" never postdates an edit made after it.
        await saveMessages(session.id, finished);
        await finish();
      },
    }),
    headers: {
      /** A new session's id, so the client sends it with the next message. */
      "x-agent-session-id": session.id,
      "cache-control": "no-store",
    },
  });
}
