import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { isLanguageCode, LANGUAGE_CODES } from "@markii/renderer/languages";
import { ApiError, badRequest, notFound } from "../../api";
import { contentTranslations, sites } from "../../db";
import {
  checkField,
  fieldStatuses,
  isBlankTranslation,
  sourceHash,
  TranslationInputError,
  type StoredFields,
  type TranslationKind,
} from "../../i18n/content";
import { translationSource } from "../../i18n/sources";
import { ownSites } from "../../tenancy";
import { defineAction } from "../registry";
import type { ActionContext, RecordedInvocation } from "../types";

/**
 * Multi-language content (migration 0057, `docs/API.md` §30).
 *
 * Two kinds of write. **Which languages a store offers** is a store setting
 * (`translations.setLanguages`): the store's own language — the one its
 * originals are written in, served unprefixed — and up to six more, each
 * served under `/{code}/`. **What a thing says in one of them** is a
 * translation (`translations.setCatalog` for products and collections,
 * `translations.setContent` for posts and builder documents), split by kind
 * only because the two halves belong to different roles: a catalog manager
 * translates products, a developer or editor translates pages.
 *
 * **Translations are live when saved** — like redirects, and unlike the
 * design. A translation can only replace text the original already shows
 * (`lib/i18n/content.ts`), so it cannot add a page, a link or a block, and
 * there is nothing for a publish step to protect. Per store (`ownSites`,
 * D52). Not on any agent's allowlist yet.
 */

const siteId = z.number().int().positive();
const languageCode = z
  .string()
  .refine(isLanguageCode, { message: `One of ${LANGUAGE_CODES.join(", ")}.` })
  .describe(`A storefront language: ${LANGUAGE_CODES.join(", ")}.`);

/** The store's own language plus at most this many — every one is a full copy of the storefront to keep current. */
export const MAX_EXTRA_LANGUAGES = 6;

async function ownedSite(ctx: ActionContext, id: number) {
  if (!ctx.actor.orgId) throw notFound("Site");
  const [row] = await ctx.db
    .select({ id: sites.id, defaultLanguage: sites.defaultLanguage, languages: sites.languages })
    .from(sites)
    .where(and(eq(sites.id, id), ownSites(ctx.actor.orgId)))
    .limit(1);
  if (!row) throw notFound("Site");
  return row;
}

type LanguageSettings = { defaultLanguage: string; languages: string[] };

export const setLanguages = defineAction({
  id: "translations.setLanguages",
  description:
    "Choose the languages a storefront is offered in: its own language (what its products and pages are " +
    "written in, served at the store's plain address) and up to six more, each served under /{code}/ — " +
    "/fr/, /de/ — with a language switcher, hreflang links and its own llms.txt. Anything not yet " +
    "translated shows in the store's own language. Fixed storefront labels (Add to cart, Checkout) are " +
    "translated by Markii.",
  input: z
    .object({
      siteId,
      defaultLanguage: languageCode.optional(),
      languages: z.array(languageCode).max(MAX_EXTRA_LANGUAGES),
    })
    .strict(),
  permission: "cms.write",
  /** Adds or takes away whole copies of the storefront, live: every page under `/fr/` appears or answers 404. */
  riskTier: "medium",
  undoable: true,
  inverse: (r: RecordedInvocation) => {
    const input = r.input as { siteId: number };
    const before = r.diff.find((d) => d.path === "languages")?.before as LanguageSettings | undefined;
    if (!before) return null;
    return { actionId: "translations.setLanguages", input: { siteId: input.siteId, ...before } };
  },
  async run(input, ctx) {
    const site = await ownedSite(ctx, input.siteId);
    const defaultLanguage = input.defaultLanguage ?? site.defaultLanguage;
    if (new Set(input.languages).size !== input.languages.length) throw badRequest("A language is listed twice.");
    if (input.languages.includes(defaultLanguage)) {
      throw badRequest(`"${defaultLanguage}" is the store's own language; list only the others.`);
    }
    const before: LanguageSettings = { defaultLanguage: site.defaultLanguage, languages: site.languages ?? [] };
    const after: LanguageSettings = { defaultLanguage, languages: input.languages };
    await ctx.db.update(sites).set({ defaultLanguage, languages: input.languages, updatedAt: new Date() }).where(eq(sites.id, site.id));
    ctx.recordDiff({ entity: "site", entityId: String(site.id), path: "languages", before, after });
    return { siteId: site.id, ...after };
  },
});

/** A translated value: text, a list of text, or a list of item fields — `null` or empty text clears it. */
const fieldValue = z.union([
  z.string().max(50_000),
  z.array(z.string().max(5000)).max(200),
  z.array(z.record(z.string(), z.string().max(5000))).max(200),
  z.null(),
]);

const fieldsInput = z
  .record(z.string().min(1).max(80), fieldValue)
  .refine((f) => Object.keys(f).length >= 1 && Object.keys(f).length <= 500, { message: "Between 1 and 500 fields." })
  .describe(
    'Field key → translated value. Keys are the original\'s: "name"/"description" and "option.{name}" / ' +
      '"option.{name}.values" (products — values a list, one per original value, in order), "title"/"description" ' +
      '(collections), "title"/"excerpt"/"body"/"coverAlt"/"seo.title"/"seo.description" (posts), for builder ' +
      'documents "title", "seo.*" and "node.{nodeId}.{prop}", and for forms "name"/"submitLabel"/"successMessage" and ' +
      '"field.{fieldName}.label|placeholder|options" — read the keys from GET …/translations/{kind}/{id}. ' +
      "null or empty text removes a translation, so the original shows again.",
  );

const setInput = <K extends readonly [TranslationKind, ...TranslationKind[]]>(kinds: K) =>
  z
    .object({
      siteId,
      language: languageCode,
      kind: z.enum(kinds),
      entityId: z.number().int().positive(),
      fields: fieldsInput,
    })
    .strict();

type SetInput = { siteId: number; language: string; kind: TranslationKind; entityId: number; fields: Record<string, unknown> };

/** Clears rather than stores — a list of blank items included, which the dashboard sends when every item is emptied. */
const isEmpty = isBlankTranslation;

async function setTranslation(input: SetInput, ctx: ActionContext) {
  const site = await ownedSite(ctx, input.siteId);
  if (input.language === site.defaultLanguage) {
    throw badRequest(`"${input.language}" is the store's own language — edit the original instead.`);
  }
  const loaded = await translationSource(ctx.db, site.id, input.kind, input.entityId);
  if (!loaded) {
    throw notFound(input.kind === "document" ? "Published page" : input.kind[0].toUpperCase() + input.kind.slice(1));
  }
  const where = and(
    eq(contentTranslations.siteId, site.id),
    eq(contentTranslations.language, input.language),
    eq(contentTranslations.kind, input.kind),
    eq(contentTranslations.entityId, input.entityId),
  );
  const [existing] = await ctx.db.select({ id: contentTranslations.id, fields: contentTranslations.fields }).from(contentTranslations).where(where).limit(1);
  const fields: StoredFields = { ...(existing?.fields ?? {}) };
  const entityRef = `${input.kind}:${input.entityId}:${input.language}`;
  const saved: string[] = [];
  const cleared: string[] = [];

  for (const [key, value] of Object.entries(input.fields)) {
    const before = fields[key]?.value ?? null;
    let after: unknown = null;
    if (isEmpty(value)) {
      delete fields[key];
      cleared.push(key);
    } else {
      try {
        after = checkField(input.kind, key, value, loaded.source, loaded.tree);
      } catch (err) {
        if (err instanceof TranslationInputError) {
          throw new ApiError("VALIDATION_ERROR", 400, err.message, { field: `fields.${err.field}` });
        }
        throw err;
      }
      fields[key] = { value: after, source: sourceHash(loaded.source[key]) };
      saved.push(key);
    }
    ctx.recordDiff({ entity: "translation", entityId: entityRef, path: key, before, after });
  }

  const updatedBy = `${ctx.actor.type}:${ctx.actor.id}`;
  if (Object.keys(fields).length === 0) {
    if (existing) await ctx.db.delete(contentTranslations).where(eq(contentTranslations.id, existing.id));
  } else if (existing) {
    await ctx.db.update(contentTranslations).set({ fields, updatedBy, updatedAt: new Date() }).where(eq(contentTranslations.id, existing.id));
  } else {
    await ctx.db.insert(contentTranslations).values({
      siteId: site.id,
      language: input.language,
      kind: input.kind,
      entityId: input.entityId,
      fields,
      updatedBy,
    });
  }

  const statuses = fieldStatuses(loaded.source, fields);
  return {
    siteId: site.id,
    language: input.language,
    kind: input.kind,
    entityId: input.entityId,
    label: loaded.label,
    saved,
    cleared,
    /** How complete this thing is in this language, after the change. */
    fieldCount: statuses.length,
    missing: statuses.filter((s) => s.state === "missing").length,
    outdated: statuses.filter((s) => s.state === "outdated").length,
  };
}

/** Undo puts each changed field back as it was — a field that had no translation is cleared again. */
function setInverse(actionId: string) {
  return (r: RecordedInvocation) => {
    const input = r.input as SetInput;
    const fields: Record<string, unknown> = {};
    for (const d of r.diff) if (d.entity === "translation") fields[d.path] = d.before ?? null;
    if (Object.keys(fields).length === 0) return null;
    return {
      actionId,
      input: { siteId: input.siteId, language: input.language, kind: input.kind, entityId: input.entityId, fields },
    };
  };
}

export const setCatalogTranslation = defineAction({
  id: "translations.setCatalog",
  description:
    "Save a product's or collection's text in another of the store's languages — live on its /{code}/ " +
    "pages as soon as it is saved, and in a shopper's cart in that language. A product's option names and " +
    "values are translated for display only: the variant a shopper picks, its price and its address stay the original's.",
  input: setInput(["product", "collection"] as const),
  permission: "catalog.write",
  riskTier: "low",
  undoable: true,
  inverse: setInverse("translations.setCatalog"),
  run: (input, ctx) => setTranslation(input, ctx),
});

export const setContentTranslation = defineAction({
  id: "translations.setContent",
  description:
    "Save a blog post's, a published builder page's (or template's, or header/footer's) or a form's text in " +
    "another of the store's languages — live on its /{code}/ pages as soon as it is saved. Text only: links, " +
    "images, layout, a members-only gate and the values a form's choices submit stay the original's.",
  input: setInput(["post", "document", "form"] as const),
  permission: "cms.write",
  riskTier: "low",
  undoable: true,
  inverse: setInverse("translations.setContent"),
  run: (input, ctx) => setTranslation(input, ctx),
});
