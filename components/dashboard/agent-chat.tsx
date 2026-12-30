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
  getAgentSession,
  type AgentDirectory,
  type AgentEditorContext,
  type AgentKind,
  type AgentProposal,
} from "@/lib/api/agents";
import { publicErrorMessage, PUBLIC_CONFIGURATION_RESOLUTION } from "@/lib/api/public-copy";
import { isPaymentPastDue, isTrialEnded } from "@/lib/api/trial-errors";
import { ApiClientError, type ApiErrorBody } from "@/lib/api/types";
import { AgentModelPicker, saveModel, startingModel } from "@/components/dashboard/agent-model-picker";
import { AttachButton, AttachedPictures, PictureLimits, Thumbnail, pastedPictures, useChatPictures } from "@/components/dashboard/chat-pictures";
import { AgentProposalCard } from "@/components/dashboard/agent-proposal-card";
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
};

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

function agentChatTransport(agent: AgentKind, slot: ChatSlot) {
  return new DefaultChatTransport<UIMessage>({
    api: agentChatEndpoint(agent),
    credentials: "same-origin",
    prepareSendMessagesRequest: ({ messages }) => {
      const last = messages.at(-1);
      return {
        body: {
          ...(slot.sessionId ? { sessionId: slot.sessionId } : {}),
          ...(slot.context.current ? { context: slot.context.current() } : {}),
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
    "Ask about products, collections, or stock. The agent proposes edits; nothing changes until you approve a card.",
  assistant:
    "Ask how Markii works, what to set up next, or where to go. The assistant can check your store and point you to a page — it cannot change anything.",
  brand:
    "Describe the look you want, or ask for a change to the selected block. Add photos for it to use. The agent edits your draft while you watch the preview, and looks at the page to check its work; nothing goes live until you publish. You can't edit while it works — press Stop to take over.",
};

const PLACEHOLDER: Record<AgentKind, string> = {
  catalog: "Ask about your catalog…",
  assistant: "Ask about setup, billing, or how Markii works…",
  brand: "Ask for a redesign, new section, or copy change…",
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
  const [draft, setDraft] = useState("");
  const [stopped, setStopped] = useState(false);
  const pictures = useChatPictures();
  /** The other agents have nowhere to put one, and the server refuses it. */
  const takesPictures = agent === "brand";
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
  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    const files = pictures.ready;
    if ((!text && files.length === 0) || pictures.uploading || busy || !canSend || sending.current) return;
    sending.current = true;
    setDraft("");
    pictures.clear();
    clearError();
    try {
      await sendMessage(text ? { text, files } : { files });
    } finally {
      sending.current = false;
    }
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
            const attached = message.parts.filter(isFileUIPart);
            if (!text && attached.length === 0) return null;
            return (
              <div key={message.id} className="flex flex-col items-end gap-2">
                {attached.length > 0 ? (
                  <div className="flex max-w-[90%] flex-wrap justify-end gap-2">
                    {attached.map((part) => (
                      <Thumbnail key={part.url} url={part.url} name={part.filename ?? "Attached picture"} />
                    ))}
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
                        onChange={(next) => {
                          setProposals((current) =>
                            current.map((row) => (row.id === next.id ? next : row)),
                          );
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
                    {name === "view_page" ? viewPageNote(part.input, part.output) : readLabel}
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
      {error ? (
        <p className="mt-3 text-sm leading-6 text-error-text">{chatErrorCopy(agent, error)}</p>
      ) : null}

      <form onSubmit={(event) => void onSubmit(event)} className="mt-4 shrink-0">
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
        <label htmlFor={fieldId} className="sr-only">
          {MESSAGE_LABEL[agent]}
        </label>
        <Textarea
          id={fieldId}
          rows={3}
          value={draft}
          disabled={!canSend || busy}
          placeholder={disabledReason ?? PLACEHOLDER[agent]}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={(event) => {
            const files = takesPictures ? pastedPictures(event.clipboardData) : [];
            if (files.length === 0) return;
            event.preventDefault();
            void pictures.add(files);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {takesPictures ? <AttachedPictures pictures={pictures} disabled={busy} /> : null}
        <div className="mt-2 flex items-center justify-end gap-2">
          {takesPictures ? (
            <div className="mr-auto">
              <AttachButton pictures={pictures} disabled={!canSend || busy} />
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
          <Button type="submit" className="px-3 py-1.5 text-sm" disabled={!canSend || busy || pictures.uploading || (!draft.trim() && pictures.ready.length === 0)}>
            Send
          </Button>
        </div>
        {takesPictures ? <PictureLimits /> : null}
      </form>
    </div>
  );
}
