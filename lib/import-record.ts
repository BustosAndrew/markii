import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AuthContext } from "./auth/session";
import { actionInvocations, db, type DiffEntry } from "./db";

/**
 * One line in the change history for each import (D156).
 *
 * `/api/import/commit` writes products itself, not through the registry, so the
 * history said nothing about them. It writes this instead. **One for the whole
 * import**: the dashboard sends a large one in batches, all carrying the same
 * `importId`, and each batch adds to the line the first one wrote.
 */

/** What `action_id` says. Not in the registry: it cannot be run or undone from there. */
export const IMPORT_ACTION = "catalog.import";

/** A batch this long after the first is another import, whatever id it carries. */
const SAME_IMPORT_MS = 24 * 60 * 60 * 1000;

export type ImportTotals = {
  /** Where it came from: `shopify: tea.example`, or `csv`. */
  sources: string[];
  /** Per store, by id. */
  stores: Record<string, { products: number[]; categories: number[] }>;
  /** Lines that were not saved, or not whole. */
  problems: number;
};

/** What one request saved. `siteIds` are the stores it was for, and `items` the staged ones, for where they came from. */
export function importTotals(
  siteIds: number[],
  items: { source?: string | null; sourceUrl?: string | null }[],
  products: { id: number; siteId: number }[],
  categories: { id: number; siteId: number }[],
  problems: number,
): ImportTotals {
  // Every store it was for, so an import that saved nothing still says where it was meant to go.
  const stores: ImportTotals["stores"] = Object.fromEntries(siteIds.map((id) => [id, { products: [], categories: [] }]));
  const at = (siteId: number) => (stores[siteId] ??= { products: [], categories: [] });
  for (const p of products) at(p.siteId).products.push(p.id);
  for (const c of categories) at(c.siteId).categories.push(c.id);
  const from = items.flatMap((i) => {
    const host = i.sourceUrl && URL.canParse(i.sourceUrl) ? new URL(i.sourceUrl).host : null;
    return i.source || host ? [[i.source, host].filter(Boolean).join(": ")] : [];
  });
  return { sources: [...new Set(from)], stores, problems };
}

export function addTotals(a: ImportTotals, b: ImportTotals): ImportTotals {
  const stores = structuredClone(a.stores);
  for (const [id, made] of Object.entries(b.stores)) {
    const have = (stores[id] ??= { products: [], categories: [] });
    have.products.push(...made.products);
    have.categories.push(...made.categories);
  }
  return { sources: [...new Set([...a.sources, ...b.sources])], stores, problems: a.problems + b.problems };
}

/** What the change history shows. */
export function importDiff({ sources, stores, problems }: ImportTotals): DiffEntry[] {
  const first = Object.keys(stores)[0];
  const about = (path: string, after: unknown): DiffEntry[] =>
    first === undefined ? [] : [{ entity: "site", entityId: first, path, before: null, after }];
  return [
    ...Object.entries(stores).flatMap(([entityId, made]) => [
      { entity: "site", entityId, path: "productsImported", before: null, after: made.products.length },
      ...(made.categories.length > 0
        ? [{ entity: "site", entityId, path: "categoriesImported", before: null, after: made.categories.length }]
        : []),
    ]),
    ...(sources.length > 0 ? about("importedFrom", sources.join(", ")) : []),
    ...(problems > 0 ? about("importProblems", problems) : []),
  ];
}

export async function recordImport(session: AuthContext, importId: string | undefined, batch: ImportTotals): Promise<void> {
  const { actor } = session;
  // Made from who is importing as well, so nobody's batch can land on another person's line.
  const key = [actor.orgId, actor.type, actor.id, importId ?? randomUUID()].join(":");
  const id = `imp_${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
  const row = (totals: ImportTotals) => ({ result: totals, diff: importDiff(totals) });

  await db.transaction(async (tx) => {
    const line = {
      actionId: IMPORT_ACTION,
      actorType: actor.type,
      actorId: actor.id,
      orgId: actor.orgId,
      riskTier: "medium" as const,
      input: { importId: importId ?? null },
      ok: true,
      undoable: false,
      ipAddress: actor.request?.ip ?? null,
      userAgent: actor.request?.userAgent ?? null,
      ...row(batch),
    };
    const [first] = await tx.insert(actionInvocations).values({ id, ...line }).onConflictDoNothing().returning({ id: actionInvocations.id });
    if (first) return;
    const [before] = await tx.select().from(actionInvocations).where(eq(actionInvocations.id, id)).for("update");
    if (Date.now() - before.occurredAt.getTime() > SAME_IMPORT_MS) {
      await tx.insert(actionInvocations).values({ id: `imp_${randomUUID().replaceAll("-", "").slice(0, 24)}`, ...line });
      return;
    }
    await tx.update(actionInvocations).set(row(addTotals(before.result as ImportTotals, batch))).where(eq(actionInvocations.id, id));
  });
}
