import "server-only";

import { and, eq } from "drizzle-orm";
import { isLanguageCode, STORE_LANGUAGES } from "@markii/renderer/languages";
import { contentTranslations, db, type Site } from "@/lib/db";
import { fieldStatuses, TRANSLATION_KINDS, type FieldStatus, type TranslationKind } from "./content";
import { translationSources } from "./sources";

/**
 * What the dashboard's translation screens read (migration 0057,
 * `docs/API.md` §30). Status is **derived per request** from the stored
 * source hashes — nothing marks a translation outdated when an original
 * changes, so nothing can forget to.
 */

function settings(site: Pick<Site, "defaultLanguage" | "languages">) {
  const defaultLanguage = isLanguageCode(site.defaultLanguage) ? site.defaultLanguage : "en";
  const languages = (site.languages ?? []).filter((l) => l !== defaultLanguage && isLanguageCode(l));
  return { defaultLanguage, languages };
}

export async function translationOverview(site: Site) {
  const { defaultLanguage, languages } = settings(site);
  const rows = await db
    .select({
      language: contentTranslations.language,
      kind: contentTranslations.kind,
      entityId: contentTranslations.entityId,
      fields: contentTranslations.fields,
      updatedBy: contentTranslations.updatedBy,
      updatedAt: contentTranslations.updatedAt,
    })
    .from(contentTranslations)
    .where(eq(contentTranslations.siteId, site.id));

  const items: {
    language: string;
    kind: TranslationKind;
    entityId: number;
    label: string;
    fieldCount: number;
    translated: number;
    outdated: number;
    updatedBy: string;
    updatedAt: string;
  }[] = [];
  for (const kind of TRANSLATION_KINDS) {
    const ofKind = rows.filter((r) => r.kind === kind);
    const sources = await translationSources(db, site.id, kind, [...new Set(ofKind.map((r) => r.entityId))]);
    for (const r of ofKind) {
      // A translation of something since deleted (or unpublished) has nothing to show it on.
      const s = sources.get(r.entityId);
      if (!s) continue;
      const st = fieldStatuses(s.source, r.fields);
      items.push({
        language: r.language,
        kind,
        entityId: r.entityId,
        label: s.label,
        fieldCount: st.length,
        translated: st.filter((x) => x.state !== "missing").length,
        outdated: st.filter((x) => x.state === "outdated").length,
        updatedBy: r.updatedBy,
        updatedAt: r.updatedAt.toISOString(),
      });
    }
  }
  return {
    siteId: site.id,
    defaultLanguage,
    languages,
    /** Every language a store may offer — what the settings screen chooses from. */
    available: STORE_LANGUAGES.map((l) => ({ code: l.code, name: l.name, nativeName: l.nativeName })),
    items,
  };
}

export type EntityTranslations = {
  siteId: number;
  kind: TranslationKind;
  entityId: number;
  label: string;
  defaultLanguage: string;
  /** The store's offered languages, then any it holds translations in but does not offer yet. */
  languages: {
    code: string;
    offered: boolean;
    fields: FieldStatus[];
    updatedBy: string | null;
    updatedAt: string | null;
  }[];
};

export async function entityTranslations(site: Site, kind: TranslationKind, entityId: number): Promise<EntityTranslations | null> {
  const { defaultLanguage, languages } = settings(site);
  const source = (await translationSources(db, site.id, kind, [entityId])).get(entityId);
  if (!source) return null;
  const rows = await db
    .select()
    .from(contentTranslations)
    .where(
      and(eq(contentTranslations.siteId, site.id), eq(contentTranslations.kind, kind), eq(contentTranslations.entityId, entityId)),
    );
  const byLanguage = new Map(rows.map((r) => [r.language, r]));
  const codes = [...languages, ...rows.map((r) => r.language).filter((l) => l !== defaultLanguage && !languages.includes(l))];
  return {
    siteId: site.id,
    kind,
    entityId,
    label: source.label,
    defaultLanguage,
    languages: codes.map((code) => {
      const r = byLanguage.get(code);
      return {
        code,
        offered: languages.includes(code),
        fields: fieldStatuses(source.source, r?.fields),
        updatedBy: r?.updatedBy ?? null,
        updatedAt: r?.updatedAt.toISOString() ?? null,
      };
    }),
  };
}
