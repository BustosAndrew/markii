import { dryRunAction, invokeAction } from "./actions";
import { apiGet } from "./client";
import { callWhenLive } from "./planned";

const SECTION = "API §30 (multi-language content)";

/**
 * ✅ LIVE — `GET /api/sites/:idOrSlug/translations[/:kind/:entityId]` and the
 * three `translations.*` actions (2026-12-03). **Needs migration 0057.**
 *
 * A store has its own language (what its originals are written in, served at
 * its plain address) and up to six more, each served under `/{code}/` —
 * `/fr/p/shirt` — with a language switcher, hreflang links and its own
 * `llms.txt`. **Anything not translated shows in the store's own language**,
 * so a half-translated store is complete, never broken; the fixed storefront
 * labels (Add to cart, Checkout, the cart page) are translated by Markii.
 *
 * Translations are **text only** — price, images, links, layout and a
 * members-only gate stay the original's — and **live when saved**, not part
 * of the draft design. A builder document is translated from its **published**
 * copy; an unpublished page answers 404 here.
 *
 * Validation refusals are `400 VALIDATION_ERROR` with `details.field`
 * (`fields.{key}`) and a sentence to show beside that field.
 */
const TRANSLATIONS_API_LIVE = true;

export type TranslationKind = "product" | "collection" | "post" | "document" | "form";

export type StoreLanguageOption = { code: string; name: string; nativeName: string };

export type TranslationOverviewItem = {
  language: string;
  kind: TranslationKind;
  entityId: number;
  /** The thing's name in the store's own language. Templates and regions read `template: product`, `region: header`. */
  label: string;
  fieldCount: number;
  translated: number;
  /** Translated, but the original has changed since — worth a second look. */
  outdated: number;
  updatedBy: string;
  updatedAt: string;
};

export type TranslationOverview = {
  siteId: number;
  defaultLanguage: string;
  languages: string[];
  /** Every language a store may offer, for the settings picker. */
  available: StoreLanguageOption[];
  /** Only things holding at least one translation; a thing absent here is untranslated in every language. */
  items: TranslationOverviewItem[];
};

/**
 * One field's original and its translation. Values are text, except list
 * fields: `node.{id}.items` on a list block is `string[]`; on an accordion or
 * FAQ it is `{ title, body }[]` / `{ question, answer }[]` — one per original
 * item, in order.
 */
export type TranslationField = {
  key: string;
  original: unknown;
  translation: unknown;
  state: "missing" | "current" | "outdated";
};

export type EntityTranslations = {
  siteId: number;
  kind: TranslationKind;
  entityId: number;
  label: string;
  defaultLanguage: string;
  /** Offered languages first, then any holding translations the store does not offer yet (`offered: false`). */
  languages: {
    code: string;
    offered: boolean;
    fields: TranslationField[];
    updatedBy: string | null;
    updatedAt: string | null;
  }[];
};

export function getTranslationOverview(site: number | string, init?: RequestInit) {
  return callWhenLive(TRANSLATIONS_API_LIVE, SECTION, () => apiGet<TranslationOverview>(`/api/sites/${site}/translations`, undefined, init));
}

/** `document` takes a builder document's id — a page, template or region. */
export function getEntityTranslations(site: number | string, kind: TranslationKind, entityId: number, init?: RequestInit) {
  return callWhenLive(TRANSLATIONS_API_LIVE, SECTION, () =>
    apiGet<EntityTranslations>(`/api/sites/${site}/translations/${kind}/${entityId}`, undefined, init),
  );
}

export type LanguageSettings = { siteId: number; defaultLanguage: string; languages: string[] };

/**
 * `languages` excludes `defaultLanguage` and holds at most six. `cms.write`,
 * medium risk, undoable. Adding a language makes every `/{code}/` page live at
 * once, in the store's own language wherever nothing is translated yet.
 */
export function setStoreLanguages(body: { siteId: number; defaultLanguage?: string; languages: string[] }, init?: RequestInit) {
  return invokeAction<LanguageSettings>("translations.setLanguages", body, init);
}

export type TranslationSaveBody = {
  siteId: number;
  /** Any storefront language but the store's own — a store may prepare one before offering it. */
  language: string;
  kind: TranslationKind;
  entityId: number;
  /** Key → value, keys as `getEntityTranslations` lists them. `null` or empty text removes one. */
  fields: Record<string, unknown>;
};

export type TranslationSaveResult = {
  siteId: number;
  language: string;
  kind: TranslationKind;
  entityId: number;
  label: string;
  saved: string[];
  cleared: string[];
  fieldCount: number;
  missing: number;
  outdated: number;
};

/** Products and collections need `catalog.write`; posts and documents `cms.write` — so the action differs by kind. */
function actionFor(kind: TranslationKind) {
  return kind === "product" || kind === "collection" ? "translations.setCatalog" : "translations.setContent";
}

/** Saves and goes live. Undoable — undo puts back each changed field as it was. */
export function saveTranslation(body: TranslationSaveBody, init?: RequestInit) {
  return invokeAction<TranslationSaveResult>(actionFor(body.kind), body, init);
}

/** Validate without saving — every field is checked as a save would check it. */
export function checkTranslation(body: TranslationSaveBody, init?: RequestInit) {
  return dryRunAction<TranslationSaveResult>(actionFor(body.kind), body, init);
}
