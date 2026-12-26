import type { UIMessage } from "ai";

/**
 * Earlier replies without the model's thinking.
 *
 * Claude's thinking is signed against everything sent before it, the instructions and
 * tools included, and a request that changes any of that and still carries it is refused.
 * An agent's instructions are rebuilt every turn and a person may switch model between
 * messages, so it could never be sent back. Within one turn nothing changes, and the
 * SDK keeps it from step to step.
 */
export function withoutThinking(messages: UIMessage[]): UIMessage[] {
  return messages.map((m) =>
    m.role === "assistant" ? { ...m, parts: m.parts.filter((part) => part.type !== "reasoning") } : m,
  );
}
