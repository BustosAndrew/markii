import type { AgentProposal, DiffEntry } from "../db";
import type { SerializedProposal } from "./proposals";

/**
 * The pure half of agent proposals: comparing diffs, counting what they touch,
 * and naming the tools that create them.
 */

/** `jsonb` hands a stored object back with its keys in another order, and a date as text. */
function comparable(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(comparable);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, comparable(v)]),
    );
  }
  return value;
}

/** The address Markii gave a new item, numbered when another item has it. The merchant's own is in the input. */
function withoutAddress(after: unknown): unknown {
  if (!after || typeof after !== "object" || Array.isArray(after)) return after;
  return Object.fromEntries(Object.entries(after).filter(([k]) => k !== "slug" && k !== "handle"));
}

/**
 * A diff entry as a comparable string, without what differs between two runs of
 * the same change: a new row's number and address (D172), and the moment
 * something was put on show, which is when the run happened.
 */
function entryKey(d: DiffEntry): string {
  const at = (v: unknown) => (d.path === "publishedAt" && v ? "set" : v);
  return JSON.stringify(
    comparable([d.entity, d.isNew ? "new" : d.entityId, d.path, d.before, d.isNew ? withoutAddress(d.after) : at(d.after)]),
  );
}

/**
 * Whether a fresh dry run still says what the stored proposal says.
 *
 * **This is what makes "approve" mean what the merchant read.** Between the
 * agent proposing and the merchant approving, someone may have edited the
 * product, sold the last unit, or approved another proposal touching the same
 * field. Executing anyway would apply a change the merchant never saw — the
 * `before` in the card would be fiction. So approval re-runs the dry run and
 * refuses as `stale` unless the two diffs are the same set of changes.
 *
 * Order-insensitive: an action may record its fields in a different order on a
 * second run, and that is not a different change.
 */
export function sameDiff(a: DiffEntry[], b: DiffEntry[]): boolean {
  if (a.length !== b.length) return false;
  const left = a.map(entryKey).sort();
  const right = b.map(entryKey).sort();
  return left.every((key, i) => key === right[i]);
}

/** Distinct entities a diff touches — the "affects N items" on a proposal card. */
export function affectedCount(diff: DiffEntry[]): number {
  return new Set(diff.map((d) => `${d.entity}:${d.entityId}`)).size;
}

/**
 * Tool name for proposing an action: `catalog.updateProduct` →
 * `propose_catalog_updateProduct`.
 *
 * Dots become underscores because several model APIs refuse a dot in a tool
 * name — the same reason, and the same reversibility condition, as the MCP
 * server's tool names: no action id contains an underscore (asserted by the
 * MCP tests).
 */
export function proposeToolName(actionId: string): string {
  return `propose_${actionId.replace(/\./g, "_")}`;
}

/** Longest value rendered in full for the model; past this it gets a length. */
const MAX_VALUE_CHARS = 400;

function clip(value: unknown): unknown {
  if (typeof value === "string" && value.length > MAX_VALUE_CHARS) {
    return `${value.slice(0, MAX_VALUE_CHARS)}… (${value.length} characters)`;
  }
  return value ?? null;
}

/**
 * The diff as the model sees it in a tool result — enough to describe the
 * proposal accurately, clipped so a 10,000-character description does not
 * cost 10,000 characters every time it is mentioned.
 */
export function diffForModel(diff: DiffEntry[]) {
  return diff.map((d) => ({
    entity: d.entity,
    // A dry run's number for a new row is never the one it is saved under.
    id: d.isNew ? "new" : d.entityId,
    field: d.path,
    before: clip(d.before),
    after: clip(d.after),
  }));
}

/** What an approval can make that a later message may need to name. A variant is read through its product. */
const NAMED_ITEMS = new Set(["product", "category", "collection", "blogPost", "form", "shippingZone"]);

/** The items a saved change made, by the numbers they were saved under. */
export function createdItems(diff: DiffEntry[]): { entity: string; id: string }[] {
  return diff.filter((d) => d.isNew && NAMED_ITEMS.has(d.entity)).map((d) => ({ entity: d.entity, id: d.entityId }));
}

const OUTCOME: Record<AgentProposal["status"], string> = {
  pending: "still waiting for them",
  approving: "being applied",
  executed: "approved and applied",
  rejected: "rejected",
  failed: "could not be applied",
  stale: "not applied, because the store changed after you proposed it; read it again and propose it afresh if it still makes sense",
};

/**
 * What became of the cards in this conversation, for the agent's instructions
 * (D172). The transcript only says they were proposed: the merchant decides
 * after the reply ended, and an approved item's number is known only then.
 */
export function describeOutcomes(
  rows: Pick<SerializedProposal, "summary" | "status" | "error" | "undoneByInvocationId" | "created">[],
): string {
  if (rows.length === 0) return "";
  const lines = rows.map((r) => {
    const outcome = r.undoneByInvocationId ? "approved, then undone by them" : OUTCOME[r.status];
    const made = r.created.length && !r.undoneByInvocationId ? ` (${r.created.map((c) => `${c.entity} #${c.id}`).join(", ")})` : "";
    return `- ${JSON.stringify(r.summary)}: ${outcome}${made}${r.status === "failed" && r.error ? `: ${r.error}` : ""}`;
  });
  return `## What became of your proposals\nRead at the start of this message, so trust it over the conversation. Do not propose a rejected change again unless asked.\n${lines.join("\n")}`;
}
