"use client";

import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  getToolName,
  isFileUIPart,
  isTextUIPart,
  isToolUIPart,
  type UIMessage,
  type FileUIPart,
  type TextUIPart,
} from "ai";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  agentChatEndpoint,
  approveAgentProposal,
  getAgentSession,
  type AgentDirectory,
  type AgentEditorContext,
  type AgentKind,
  type AgentProposal,
} from "@/lib/api/agents";
import { publicErrorMessage, PUBLIC_CONFIGURATION_RESOLUTION } from "@/lib/api/public-copy";
import { isPaymentPastDue, isTrialEnded } from "@/lib/api/trial-errors";
import { ApiClientError, type ApiErrorBody } from "@/lib/api/types";
import type { StartMessage } from "@/lib/start-message";
import { MousePointer2, X } from "lucide-react";
import { AgentModelPicker, saveModel, startingModel } from "@/components/dashboard/agent-model-picker";
import { AttachButton, AttachedFiles, DocumentChip, FileLimits, Thumbnail, isDocumentPart, pastedFiles, useChatFiles } from "@/components/dashboard/chat-files";
import { AgentProposalCard, decidedAlone } from "@/components/dashboard/agent-proposal-card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";

function asUiMessages(raw: unknown[]): UIMessage[] {
  return raw
    .filter((row): row is UIMessage => {
      if (!row || typeof row !== "object") return false;
      const message = row as { id?: unknown; role?: unknown; parts?: unknown };
      return (
        typeof message.id === "string" &&
        (message.role === "user" || message.role === "assistant" || message.role === "system") &&
        Array.isArray(message.parts)
      );
    })
    // Transcripts saved before the server assigned reply ids hold "" for every reply.
    .map((message, index) => (message.id ? message : { ...message, id: `stored-${index}` }));
}

function textOf(message: UIMessage): string {
  return message.parts
    .filter(isTextUIPart)
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function proposalIdFromOutput(output: unknown): string | null {
  if (!output || typeof output !== "object") return null;
  const row = output as { status?: unknown; proposalId?: unknown };
  if (row.status === "proposed" && typeof row.proposalId === "string") return row.proposalId;
  return null;
}

function proposeToolNote(output: unknown): string | null {
  if (!output || typeof output !== "object") return null;
  const row = output as { status?: unknown; message?: unknown };
  if (row.status === "limit_reached") {
    // The tool's message is addressed to the model; the merchant gets their own.
    return "The agent reached its limit of proposals for one message. Ask it to continue for the rest.";
  }
  if (row.status === "refused" || row.status === "no_change") {
    return typeof row.message === "string" ? row.message : "The change could not be prepared.";
  }
  return null;
}

const READ_TOOL_LABEL: Record<string, string> = {
  setup_status: "Checked your setup",
  store_health: "Checked store health",
  read_help: "Looked up a help topic",
  get_plans: "Checked plans and prices",
  list_stores: "Listed your stores",
  get_design: "Read the design",
  get_page: "Read the layout",
  list_blocks: "Checked the block library",
  design_checks: "Ran the publish checks",
  search_products: "Looked up products",
  get_product: "Read a product",
  list_categories: "Read your categories",
  list_collections: "Read your collections",
  list_pictures: "Looked through your pictures",
  look_at_picture: "Looked at a picture",
  read_document: "Read your document",
  see_document_pages: "Looked at your document",
  see_document_pictures: "Looked at the pictures in your document",
  use_document_pictures: "Copied pictures from your document to your store",
  list_locations: "Read your stock locations",
  store_content: "Read your forms, posts, delivery and tax",
  get_post: "Read a blog post",
  catalog_issues: "Checked your catalog",
};

/** The cards a reply holds, in the order they were proposed. */
const proposalIds = (message: UIMessage | undefined): string[] =>
  message?.role === "assistant"
    ? message.parts.filter(isToolUIPart).flatMap((p) => (p.state === "output-available" ? (proposalIdFromOutput(p.output) ?? []) : []))
    : [];

const waiting = (p: AgentProposal) => p.status === "pending" || p.status === "approving";

/** Said instead when it did not happen: a document that did not open was not read (D176), and a picture was not copied (D177). */
const UNOPENED: Record<string, string> = {
  read_document: "Could not open that part of your document.",
  see_document_pages: "Could not open that part of your document.",
  see_document_pictures: "Could not open those pictures.",
  use_document_pictures: "Could not copy those pictures.",
};

/** What a finished reading is said to have done. */
function readNote(name: string, label: string, input: unknown, output: unknown): string {
  if (name === "view_page") return viewPageNote(input, output);
  const shown = (output as { status?: unknown } | null)?.status === "shown";
  return shown ? label : (UNOPENED[name] ?? label);
}

/** `view_page` says which size it looked at, or that it could not (D170). */
function viewPageNote(input: unknown, output: unknown): string {
  const asked = (input ?? {}) as { path?: unknown; device?: unknown; nodeId?: unknown };
  const { status, message } = (output ?? {}) as { status?: unknown; message?: unknown };
  if (status === "unavailable") return "Could not see the page: pictures of pages are not available right now.";
  if (status !== "shown") return typeof message === "string" ? `Did not see the page. ${message}` : "Did not see the page.";
  const what = asked.nodeId ? "a block" : asked.path && asked.path !== "/" ? String(asked.path) : "the home page";
  return `Looked at ${what} on a ${asked.device === "phone" ? "phone" : "computer"}`;
}

/**
 * The brand agent's edits (D51) — tools named after the draft actions they
 * run (`builder_setProps`). Unlike a proposal these have **already happened**
 * in the draft, so the line says so; the preview beside the chat shows it.
 */
const DRAFT_TOOL_LABEL: Record<string, string> = {
  builder_addBlock: "Added a block",
  builder_insertNodes: "Added blocks",
  builder_insertPreset: "Added a section",
  builder_removeNodes: "Removed blocks",
  builder_moveNode: "Moved a block",
  builder_moveNodes: "Moved blocks",
  builder_duplicateNode: "Duplicated a block",
  builder_setProps: "Edited a block",
  builder_setStyles: "Restyled a block",
  builder_setTheme: "Changed the theme",
  builder_setThemeTokens: "Changed colours and fonts",
  builder_createPage: "Created a page",
  builder_updatePage: "Updated a page",
  builder_customizeTemplate: "Started customising a template",
  builder_customizeRegion: "Started customising a shared region",
  builder_setBinding: "Connected a block to store data",
  builder_setVisibility: "Set when a block shows",
  builder_setCustomClass: "Set a block's custom class",
};

function draftToolNote(output: unknown): { applied: boolean; note: string | null } {
  if (!output || typeof output !== "object") return { applied: false, note: null };
  const row = output as { status?: unknown; message?: unknown };
  if (row.status === "applied") return { applied: true, note: null };
  if (row.status === "stopped") return { applied: false, note: "Stopped — no further edits from this reply." };
  if (row.status === "limit_reached") {
    return { applied: false, note: "The agent reached its limit of edits for one message. Ask it to continue." };
  }
  return {
    applied: false,
    note: typeof row.message === "string" ? `An edit was refused: ${row.message}` : "An edit was refused.",
  };
}

function linkedChatText(text: string): ReactNode {
  const token =
    /\[([^\]]+)\]\((\/dashboard\/[^)\s]+)\)|(\/dashboard\/[A-Za-z0-9/_-]+)/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  while ((match = token.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const href = match[2] ?? match[3];
    const label = match[1] ?? href;
    if (href) {
      nodes.push(
        <Link
          key={key++}
          href={href}
          className="font-medium text-brand underline-offset-2 hover:underline"
        >
          {label}
        </Link>,
      );
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

async function readChatError(res: Response): Promise<ApiClientError> {
  let code = "INTERNAL";
  let message = res.statusText || "Request failed";
  let details: unknown | undefined;
  try {
    const body = (await res.json()) as ApiErrorBody;
    if (body?.error) {
      code = body.error.code || code;
      message = body.error.message || message;
      details = body.error.details;
    }
  } catch {
    // non-JSON error body
  }
  return new ApiClientError(res.status, code, message, details);
}

function agentNoun(agent: AgentKind): string {
  if (agent === "brand") return "the brand agent";
  return agent === "catalog" ? "the Catalog agent" : "the assistant";
}

function chatErrorCopy(agent: AgentKind, error: unknown): string {
  const who = agentNoun(agent);
  if (isTrialEnded(error)) {
    return `Your free month has ended, so ${who} is paused. Choose a plan on the Billing page to turn it back on. Your products, orders, and customers are still here.`;
  }
  if (isPaymentPastDue(error)) {
    return `A billing payment hasn’t gone through, so ${who} is paused. Update your card on the Billing page. Your products, orders, and customers are still here.`;
  }
  if (error instanceof ApiClientError && error.code === "ACCOUNT_SUSPENDED") {
    return `This account is on hold, so ${who} can’t run. Contact support. Your products, orders, and customers are still here.`;
  }
  if (error instanceof ApiClientError && error.code === "ACCOUNT_CLOSED") {
    return `This account is closed, so ${who} can’t run. The owner can reopen it in Settings → Account.`;
  }
  const fallback = publicErrorMessage(error, "The agent could not reply.");
  if (!(error instanceof ApiClientError)) return fallback;
  if (error.code === "CONFIGURATION_REQUIRED") {
    return PUBLIC_CONFIGURATION_RESOLUTION;
  }
  const details = error.details;
  if (details && typeof details === "object" && !Array.isArray(details)) {
    const resolution = (details as { resolution?: unknown }).resolution;
    if (typeof resolution === "string" && resolution.trim()) {
      return `${fallback} ${resolution}`;
    }
  }
  return fallback;
}

type ChatSlot = {
  sessionId: string | null;
  onSessionId: (id: string) => void;
  onFinished: () => void;
  /** Read at send time, so the message carries where the merchant is *now*. */
  context: { current: (() => AgentEditorContext | undefined) | undefined };
  model: { current: string };
};

/** What a message to the brand agent is about: the element, and one property of it when asked from there (D175). */
type Subject = { about?: string; property?: string };

function subjectOf(message: UIMessage | undefined): Subject {
  const m = message?.metadata as Record<string, unknown> | undefined;
  return {
    ...(typeof m?.about === "string" ? { about: m.about } : {}),
    ...(typeof m?.property === "string" ? { property: m.property } : {}),
  };
}

function withSubject(context: AgentEditorContext | undefined, subject: Subject) {
  return context && { ...context, ...subject };
}

function agentChatTransport(agent: AgentKind, slot: ChatSlot) {
  return new DefaultChatTransport<UIMessage>({
    api: agentChatEndpoint(agent),
    credentials: "same-origin",
    prepareSendMessagesRequest: ({ messages }) => {
      const last = messages.at(-1);
      return {
        body: {
          ...(slot.sessionId ? { sessionId: slot.sessionId } : {}),
          ...(slot.context.current ? { context: withSubject(slot.context.current(), subjectOf(last)) } : {}),
          model: slot.model.current,
          message: {
            id: last?.id ?? crypto.randomUUID(),
            role: "user" as const,
            parts: (last?.parts ?? []).flatMap((part): (TextUIPart | FileUIPart)[] =>
              isTextUIPart(part)
                ? [{ type: "text" as const, text: part.text }]
                : isFileUIPart(part)
                  ? [{ type: "file" as const, mediaType: part.mediaType, url: part.url, filename: part.filename }]
                  : [],
            ),
          },
        },
      };
    },
    // The chat stream is not a JSON service call; this fetch only exists to
    // throw pre-stream JSON refusals and keep the session id from the header.
    fetch: async (input, init) => {
      const res = await fetch(input, init);
      const nextId = res.headers.get("x-agent-session-id");
      if (nextId) {
        slot.sessionId = nextId;
        slot.onSessionId(nextId);
      }
      if (!res.ok) throw await readChatError(res);
      return res;
    },
  });
}

const EMPTY_COPY: Record<AgentKind, string> = {
  catalog:
    "Ask it to add products, or about your products, collections, or stock. Add photos, or a document such as a price list, for it to use. It proposes; nothing changes until you approve a card.",
  assistant:
    "Ask how Markii works, what to set up next, or where to go. The assistant can check your store and point you to a page — it cannot change anything.",
  brand:
    "Tell it about your store and it will build it with you, or ask for a change to the selected block. Add photos and documents, such as a brand guide or a price list, for it to use. It edits your draft design while you watch, and nothing in it goes live until you publish. Products, posts, forms and delivery come as cards for you to approve, and so do publishing and opening the store. You can't edit while it works — press Stop to take over.",
};

const PLACEHOLDER: Record<AgentKind, string> = {
  catalog: "Ask about your catalog…",
  assistant: "Ask about setup, billing, or how Markii works…",
  brand: "Ask for a new section, a product, a page…",
};

const MESSAGE_LABEL: Record<AgentKind, string> = {
  catalog: "Message the Catalog agent",
  assistant: "Message the assistant",
  brand: "Message the brand agent",
};

export function AgentChat({
  agent,
  directory,
  sessionId,
  initialMessages,
  initialProposals,
  canSend,
  disabledReason,
  onSessionId,
  onFinished,
  context,
  onToolResult,
  onStop,
  onBusyChange,
  stopSignal = 0,
  onApplied,
  firstMessage,
  about = null,
  onClearAbout,
  request = null,
  onRequestTaken,
  focusSignal = 0,
}: {
  agent: AgentKind;
  directory: Pick<AgentDirectory, "models" | "defaultModel" | "allowance">;
  sessionId: string | null;
  initialMessages: unknown[];
  initialProposals: AgentProposal[];
  canSend: boolean;
  disabledReason?: string;
  onSessionId: (id: string) => void;
  onFinished: () => void;
  /** Editor context sent with each message — the brand agent requires it. */
  context?: () => AgentEditorContext | undefined;
  /** Called once per tool result as it streams in — the editor refreshes its preview on draft edits. */
  onToolResult?: (toolName: string, output: unknown) => void;
  /**
   * Called when the merchant presses Stop, alongside aborting the stream. The
   * brand agent needs the server told (`builder.stopAgent`): an aborted fetch
   * is not guaranteed to reach it, and the turn would keep the editor locked.
   */
  onStop?: () => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  /** Incremented by a host to abort the stream from outside — the editor's own Stop button. */
  stopSignal?: number;
  /** An approved or undone card changed the store itself, so what is on screen beside the chat may be old. */
  onApplied?: () => void;
  /** Sent once, by itself, when the chat opens (D173). */
  firstMessage?: StartMessage;
  /** The element the next message is about, in words: shown over the box, and kept with the message. */
  about?: string | null;
  onClearAbout?: () => void;
  /** Something asked from outside the box. Sent once; it waits in the box when it cannot be sent now. */
  request?: { text: string; property: string } | null;
  onRequestTaken?: () => void;
  /** Incremented by a host to put the keyboard in the box. */
  focusSignal?: number;
}) {
  const fieldId = useId();
  const [model, setModel] = useState(() =>
    startingModel(initialMessages, directory.models, directory.defaultModel),
  );
  const contextRef = useRef(context);
  const modelRef = useRef(model);
  useEffect(() => {
    contextRef.current = context;
    modelRef.current = model;
  });
  const [slot] = useState<ChatSlot>(() => ({
    sessionId,
    onSessionId,
    onFinished,
    context: contextRef,
    model: modelRef,
  }));

  const [proposals, setProposals] = useState<AgentProposal[]>(initialProposals);
  // A first message that cannot be sent now waits in the box until it can.
  const [draft, setDraft] = useState(() => (firstMessage && !canSend ? firstMessage.text : ""));
  const [approvingAll, setApprovingAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const attached = useChatFiles();
  /** The assistant has nothing to do with one, and the server refuses it. */
  const takesFiles = agent !== "assistant";
  const transport = useMemo(() => agentChatTransport(agent, slot), [agent, slot]);

  const { messages, sendMessage, stop, status, error, clearError } = useChat({
    transport,
    messages: asUiMessages(initialMessages),
    onFinish: async ({ isAbort }) => {
      setStopped(isAbort);
      const id = slot.sessionId;
      if (id) {
        try {
          const detail = await getAgentSession(id);
          setProposals(detail.proposals);
        } catch {
          // The transcript already streamed; a session refetch can wait.
        }
      }
      slot.onFinished();
    },
  });

  const busy = status === "submitted" || status === "streaming";
  const proposalById = new Map(proposals.map((row) => [row.id, row]));

  /** The model can decline, or run out of room while thinking. Either way nothing would show. */
  const last = messages.at(-1);
  const noReply =
    status === "ready" &&
    !stopped &&
    last?.role === "assistant" &&
    !last.parts.some((part) => isToolUIPart(part) || (isTextUIPart(part) && part.text.trim()));
  /** A reply always ends in words, unless it used up the steps one message may take. */
  const ending = last?.parts.findLast((part) => isToolUIPart(part) || (isTextUIPart(part) && part.text.trim()));
  const cutShort = status === "ready" && !stopped && last?.role === "assistant" && ending !== undefined && isToolUIPart(ending);

  const busyRef = useRef(onBusyChange);
  const toolResultRef = useRef(onToolResult);
  useEffect(() => {
    busyRef.current = onBusyChange;
    toolResultRef.current = onToolResult;
  });
  useEffect(() => {
    busyRef.current?.(busy);
  }, [busy]);
  useEffect(() => {
    if (stopSignal > 0) void stop();
  }, [stopSignal, stop]);

  /** Tool results already reported — the transcript re-renders on every streamed token. */
  const reported = useRef<Set<string> | null>(null);
  useEffect(() => {
    const seen = (reported.current ??= new Set(
      // A resumed transcript's results happened in an earlier visit; only new ones are news.
      asUiMessages(initialMessages).flatMap((m) =>
        m.parts.filter(isToolUIPart).map((p) => p.toolCallId),
      ),
    ));
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      for (const part of message.parts) {
        if (!isToolUIPart(part) || part.state !== "output-available" || seen.has(part.toolCallId)) continue;
        seen.add(part.toolCallId);
        toolResultRef.current?.(getToolName(part), part.output);
      }
    }
  }, [messages, initialMessages]);

  /**
   * Set synchronously, because `busy` is not: two submits in one tick (a
   * double Enter) both saw it false and sent the message twice — for the brand
   * agent, two whole turns of edits.
   */
  const sending = useRef(false);
  async function send({ text, files }: StartMessage, property?: string) {
    if ((!text && files.length === 0) || busy || !canSend || sending.current) return;
    sending.current = true;
    clearError();
    setProblem(null);
    try {
      const metadata = about ? { about: about.slice(0, 120), ...(property ? { property } : {}) } : undefined;
      await sendMessage(text ? { text, files, metadata } : { files, metadata });
    } finally {
      sending.current = false;
    }
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const message = { text: draft.trim(), files: attached.ready };
    if ((!message.text && message.files.length === 0) || attached.uploading || busy || !canSend || sending.current) return;
    setDraft("");
    attached.clear();
    void send(message);
  }

  const opened = useRef(false);
  useEffect(() => {
    if (!firstMessage || opened.current) return;
    opened.current = true;
    void send(firstMessage);
    // Once, when the chat opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [seen, setSeen] = useState<typeof request>(null);
  if (request !== seen) {
    setSeen(request);
    // Not lost when it cannot go now: it waits in the box, saying which property it was about.
    if (request && (!canSend || busy)) setDraft(`${request.property}: ${request.text}`);
  }
  const taken = useRef<typeof request>(null);
  useEffect(() => {
    if (!request || taken.current === request) return;
    taken.current = request;
    onRequestTaken?.();
    if (canSend && !busy) void send({ text: request.text, files: [] }, request.property);
    // Only a new request sends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  useEffect(() => {
    if (focusSignal > 0) document.getElementById(fieldId)?.focus();
  }, [focusSignal, fieldId]);

  // ---------- deciding on cards ----------

  /** Publishing and opening the store are the merchant's final say, never swept up with the rest. */
  const together = proposals.filter((p) => p.status === "pending" && !decidedAlone(p));
  const lastCards = proposalIds(last).flatMap((id) => proposalById.get(id) ?? []);
  const allDecided = lastCards.length > 0 && !lastCards.some(waiting);

  async function approveAll() {
    setApprovingAll(true);
    setProblem(null);
    let failed = 0;
    // One after another: a card may depend on the one before it, and each is its own entry in the audit log.
    for (const { id } of together) {
      try {
        const { proposal } = await approveAgentProposal(id);
        setProposals((now) => now.map((p) => (p.id === id ? proposal : p)));
      } catch (e) {
        failed += 1;
        setProblem(publicErrorMessage(e, "A card could not be applied."));
        // The account is on hold, or the second factor was not given: the rest would be refused the same way.
        if (e instanceof ApiClientError && e.status !== 409 && e.status !== 400 && e.status !== 404) break;
      }
    }
    // Refusals are recorded on the cards themselves.
    if (failed && slot.sessionId) {
      await getAgentSession(slot.sessionId).then((d) => setProposals(d.proposals), () => {});
    }
    setApprovingAll(false);
    onApplied?.();
  }

  return (
    <div>
      <div className="space-y-4">
        {messages.length === 0 ? (
          <p className="text-sm leading-6 text-muted">{EMPTY_COPY[agent]}</p>
        ) : null}

        {messages.map((message) => {
          if (message.role === "user") {
            const text = textOf(message);
            const files = message.parts.filter(isFileUIPart);
            const subject = subjectOf(message);
            if (!text && files.length === 0) return null;
            return (
              <div key={message.id} className="flex flex-col items-end gap-2">
                {subject.about ? (
                  <p className="max-w-[90%] truncate text-xs text-muted">
                    {subject.about}
                    {subject.property ? ` → ${subject.property}` : ""}
                  </p>
                ) : null}
                {files.length > 0 ? (
                  <div className="flex max-w-[90%] flex-wrap justify-end gap-2">
                    {files.map((part) =>
                      isDocumentPart(part) ? (
                        <DocumentChip key={part.url} name={part.filename ?? "Attached document"} />
                      ) : (
                        <Thumbnail key={part.url} url={part.url} name={part.filename ?? "Attached picture"} />
                      ),
                    )}
                  </div>
                ) : null}
                {text ? (
                  <p className="max-w-[90%] rounded-[var(--radius-control)] bg-brand px-3 py-2 text-sm leading-6 text-on-brand">
                    {text}
                  </p>
                ) : null}
              </div>
            );
          }

          if (message.role !== "assistant") return null;

          return (
            <div key={message.id} className="space-y-3">
              {message.parts.map((part, index) => {
                if (isTextUIPart(part) && part.text.trim()) {
                  return (
                    <p
                      key={`${message.id}-text-${index}`}
                      className="whitespace-pre-wrap text-sm leading-6 text-foreground"
                    >
                      {linkedChatText(part.text)}
                    </p>
                  );
                }

                if (!isToolUIPart(part)) return null;
                const name = getToolName(part);

                if (name.startsWith("propose_")) {
                  if (part.state === "input-streaming" || part.state === "input-available") {
                    return (
                      <p key={`${message.id}-${name}-${index}`} className="text-sm text-muted">
                        Preparing a proposal…
                      </p>
                    );
                  }

                  if (part.state === "output-error") {
                    return (
                      <p
                        key={`${message.id}-${name}-${index}`}
                        className="text-sm leading-6 text-error-text"
                      >
                        {part.errorText}
                      </p>
                    );
                  }

                  if (part.state !== "output-available") return null;

                  const proposalId = proposalIdFromOutput(part.output);
                  if (proposalId) {
                    const proposal = proposalById.get(proposalId);
                    if (!proposal) {
                      return (
                        <p key={`${message.id}-${proposalId}`} className="text-sm text-muted">
                          Proposal ready.
                        </p>
                      );
                    }
                    return (
                      <AgentProposalCard
                        key={proposal.id}
                        proposal={proposal}
                        disabled={approvingAll}
                        onChange={(next) => {
                          setProposals((current) =>
                            current.map((row) => (row.id === next.id ? next : row)),
                          );
                          if (next.status === "executed") onApplied?.();
                        }}
                      />
                    );
                  }

                  const note = proposeToolNote(part.output);
                  if (!note) return null;
                  return (
                    <p
                      key={`${message.id}-${name}-${index}`}
                      className="text-sm leading-6 text-muted"
                    >
                      {note}
                    </p>
                  );
                }

                const draftLabel = DRAFT_TOOL_LABEL[name];
                if (draftLabel) {
                  if (part.state === "input-streaming" || part.state === "input-available") {
                    return (
                      <p key={`${message.id}-${name}-${index}`} className="text-xs leading-5 text-muted">
                        Editing the draft…
                      </p>
                    );
                  }
                  if (part.state === "output-error") {
                    return (
                      <p key={`${message.id}-${name}-${index}`} className="text-xs leading-5 text-error-text">
                        {part.errorText}
                      </p>
                    );
                  }
                  if (part.state !== "output-available") return null;
                  const { applied, note } = draftToolNote(part.output);
                  return (
                    <p
                      key={`${message.id}-${name}-${index}`}
                      className={applied ? "text-xs leading-5 text-foreground" : "text-xs leading-5 text-muted"}
                    >
                      {applied ? `${draftLabel} in your draft` : note}
                    </p>
                  );
                }

                const readLabel = name === "view_page" ? "Looked at the page" : READ_TOOL_LABEL[name];
                if (!readLabel) return null;
                if (part.state === "input-streaming" || part.state === "input-available") {
                  return (
                    <p key={`${message.id}-${name}-${index}`} className="text-xs leading-5 text-muted">
                      {name === "view_page" ? "Looking at the page…" : "Checking…"}
                    </p>
                  );
                }
                if (part.state === "output-error") {
                  return (
                    <p
                      key={`${message.id}-${name}-${index}`}
                      className="text-xs leading-5 text-muted"
                    >
                      Could not {readLabel.toLowerCase()}.
                    </p>
                  );
                }
                if (part.state !== "output-available") return null;
                return (
                  <p key={`${message.id}-${name}-${index}`} className="text-xs leading-5 text-muted">
                    {readNote(name, readLabel, part.input, part.output)}
                  </p>
                );
              })}
            </div>
          );
        })}
      </div>

      {busy ? (
        <p role="status" className="mt-3 text-xs leading-5 text-muted">
          Working…
        </p>
      ) : null}
      {noReply ? (
        <p className="mt-3 text-sm leading-6 text-muted">
          That message got no reply. Try rewording it, or pick another model.
        </p>
      ) : null}
      {cutShort ? (
        <p className="mt-3 text-sm leading-6 text-muted">It stopped before it was done. Send “continue” to have it go on.</p>
      ) : null}
      {error ? (
        <p className="mt-3 text-sm leading-6 text-error-text">{chatErrorCopy(agent, error)}</p>
      ) : null}

      {!busy && together.length > 1 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-surface-elevated px-3 py-2.5">
          <p className="text-sm text-foreground">{together.length} cards are waiting for you.</p>
          <Button type="button" className="px-3 py-1.5 text-sm" disabled={approvingAll} onClick={() => void approveAll()}>
            {approvingAll ? "Applying…" : `Approve all ${together.length}`}
          </Button>
        </div>
      ) : null}
      {!busy && allDecided && canSend ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-surface-elevated px-3 py-2.5">
          <p className="text-sm text-foreground">You have decided on every card.</p>
          <Button
            type="button"
            className="px-3 py-1.5 text-sm"
            onClick={() => void send({ text: "I have decided on the cards. What is next?", files: [] })}
          >
            Continue
          </Button>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-3 text-sm leading-6 text-error-text">
          {problem}
        </p>
      ) : null}

      <form onSubmit={onSubmit} className="mt-4 shrink-0">
        <AgentModelPicker
          models={directory.models}
          value={model}
          onChange={(id) => {
            setModel(id);
            saveModel(id);
          }}
          disabled={!canSend || busy}
          allowance={directory.allowance}
        />
        {about ? (
          <div className="mb-2 flex max-w-full items-center gap-1.5 rounded-[var(--radius-control)] border border-brand/40 bg-brand/10 py-1 pl-2 pr-1 text-xs text-foreground">
            <MousePointer2 aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand" />
            <span className="min-w-0 flex-1 truncate" title={about}>
              <span className="sr-only">This message is about: </span>
              {about}
            </span>
            {onClearAbout ? (
              <button type="button" onClick={onClearAbout} aria-label="Ask about the whole page instead" title="Ask about the whole page instead" className="shrink-0 rounded p-0.5 text-muted hover:bg-hover hover:text-foreground">
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        ) : null}
        <label htmlFor={fieldId} className="sr-only">
          {MESSAGE_LABEL[agent]}
        </label>
        <Textarea
          id={fieldId}
          rows={3}
          value={draft}
          disabled={!canSend || busy}
          placeholder={disabledReason ?? (about ? "Describe the change to this element…" : PLACEHOLDER[agent])}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={(event) => {
            const files = takesFiles ? pastedFiles(event.clipboardData) : [];
            if (files.length === 0) return;
            event.preventDefault();
            void attached.add(files);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {takesFiles ? <AttachedFiles files={attached} disabled={busy} /> : null}
        <div className="mt-2 flex items-center justify-end gap-2">
          {takesFiles ? (
            <div className="mr-auto">
              <AttachButton files={attached} disabled={!canSend || busy} />
            </div>
          ) : null}
          {busy ? (
            <Button type="button" variant="ghost" className="px-3 py-1.5 text-sm" onClick={() => {
              void stop();
              void onStop?.();
            }}>
              Stop
            </Button>
          ) : null}
          <Button type="submit" className="px-3 py-1.5 text-sm" disabled={!canSend || busy || attached.uploading || (!draft.trim() && attached.ready.length === 0)}>
            Send
          </Button>
        </div>
        {takesFiles ? <FileLimits /> : null}
      </form>
    </div>
  );
}
