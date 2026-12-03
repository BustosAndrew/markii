import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { contentTranslations, db } from "@/lib/db";
import type { StoredFields, TranslationKind } from "./content";

/**
 * One store's translations of one kind into one language, by entity id — one
 * query however many products or nodes a page draws, and once per request.
 */
export const translationsFor = cache(async (siteId: number, language: string, kind: TranslationKind): Promise<Map<number, StoredFields>> => {
  const rows = await db
    .select({ entityId: contentTranslations.entityId, fields: contentTranslations.fields })
    .from(contentTranslations)
    .where(and(eq(contentTranslations.siteId, siteId), eq(contentTranslations.language, language), eq(contentTranslations.kind, kind)));
  return new Map(rows.map((r) => [r.entityId, r.fields]));
});

/** The translations of a few entities, every language — the dashboard's editor reads these. */
export async function translationRows(siteId: number, kind: TranslationKind, entityIds: number[]) {
  if (entityIds.length === 0) return [];
  return db
    .select()
    .from(contentTranslations)
    .where(and(eq(contentTranslations.siteId, siteId), eq(contentTranslations.kind, kind), inArray(contentTranslations.entityId, entityIds)));
}
