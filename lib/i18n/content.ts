import { createHash } from "node:crypto";
import { getBlock } from "@markii/renderer/blocks";
import type { PageNode, PageSeo } from "@markii/renderer/types";

/**
 * Multi-language content (migration 0057) — **what may be translated, and
 * how a translation lands**. Pure, so the action, the storefront and the tests
 * share one copy.
 *
 * Translations replace **text only**. Prices, images, links, slugs, layout and
 * styles are the store's, in every language: a translation of a navigation
 * menu changes its labels and never where they point. Anything not
 * translated — a field, a node, a whole page — shows in the store's own
 * language, so a half-translated store is complete, never broken.
 */

export const TRANSLATION_KINDS = ["product", "collection", "post", "document"] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

export type StoredField = { value: unknown; source: string };
export type StoredFields = Record<string, StoredField>;

/** Fixed fields per kind, with the longest value each accepts — the original field's own limit. */
export const FIELD_LIMITS: Record<TranslationKind, Record<string, number>> = {
  product: { name: 200, description: 10_000 },
  collection: { title: 200, description: 5000 },
  post: { title: 200, excerpt: 300, body: 50_000, coverAlt: 300, "seo.title": 120, "seo.description": 320 },
  document: { title: 120, "seo.title": 120, "seo.description": 320 },
};

/**
 * The text props of each block type a translation may replace. `"text"` is
 * one string, `"texts"` an array of strings, and an array of names is an
 * array of objects whose named keys are text (the rest — a link's `href` —
 * always come from the original).
 */
export const NODE_TEXT_PROPS: Record<string, Record<string, "text" | "texts" | readonly string[]>> = {
  section: { label: "text" },
  heading: { text: "text" },
  text: { markdown: "text" },
  image: { alt: "text", caption: "text" },
  button: { label: "text" },
  list: { items: "texts" },
  accordion: { items: ["title", "body"] },
  faq: { items: ["question", "answer"] },
  testimonial: { quote: "text", author: "text", role: "text" },
  video: { title: "text" },
  repeater: { emptyText: "text" },
  navMenu: { label: "text", links: ["label"] },
  storeBrand: { logoAlt: "text" },
};

const NODE_KEY = /^node\.(n_[a-z0-9]{10})\.([A-Za-z]+)$/;

/** A short, stable digest of an original value — how an outdated translation is noticed. */
export function sourceHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value ?? null))
    .digest("hex")
    .slice(0, 16);
}

function walk(node: PageNode, visit: (n: PageNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function seoValue(seo: PageSeo | null | undefined, key: string): unknown {
  if (key === "seo.title") return seo?.title;
  if (key === "seo.description") return seo?.description;
  return undefined;
}

/** What each translatable field of a thing says in the store's own language. */
export type Translatable = Record<string, unknown>;

export function productSource(p: { name: string; description: string | null }): Translatable {
  return { name: p.name, description: p.description ?? "" };
}

export function collectionSource(c: { title: string; description: string | null }): Translatable {
  return { title: c.title, description: c.description ?? "" };
}

export function postSource(p: { title: string; excerpt: string; body: string; coverAlt: string; seo: PageSeo | null }): Translatable {
  return {
    title: p.title,
    excerpt: p.excerpt,
    body: p.body,
    coverAlt: p.coverAlt,
    "seo.title": seoValue(p.seo, "seo.title") ?? "",
    "seo.description": seoValue(p.seo, "seo.description") ?? "",
  };
}

/** A builder document's title, SEO and every text prop of every node, keyed `node.{id}.{prop}`. */
export function documentSource(d: { title: string; seo: PageSeo | null; tree: PageNode | null }): Translatable {
  const out: Translatable = {
    title: d.title,
    "seo.title": seoValue(d.seo, "seo.title") ?? "",
    "seo.description": seoValue(d.seo, "seo.description") ?? "",
  };
  if (d.tree) {
    walk(d.tree, (n) => {
      const spec = NODE_TEXT_PROPS[n.type];
      if (!spec) return;
      for (const prop of Object.keys(spec)) {
        const v = n.props?.[prop];
        if (v !== undefined && v !== null && v !== "") out[`node.${n.id}.${prop}`] = v;
      }
    });
  }
  return out;
}

export class TranslationInputError extends Error {
  constructor(
    message: string,
    readonly field: string,
  ) {
    super(message);
    this.name = "TranslationInputError";
  }
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/**
 * Check one translated value against the field it translates, and return
 * what is stored. Refuses a field the thing does not have (a typo, or a node
 * since deleted), a value of the wrong shape, and anything longer than the
 * original field accepts. A node prop is re-validated by its block's own
 * schema with the translation applied, so a translation can never produce a
 * node the editor itself could not.
 */
export function checkField(kind: TranslationKind, key: string, value: unknown, source: Translatable, tree: PageNode | null): unknown {
  if (!(key in source)) throw new TranslationInputError(`Nothing to translate at "${key}".`, key);
  const limit = FIELD_LIMITS[kind][key];
  if (limit !== undefined) {
    if (typeof value !== "string") throw new TranslationInputError(`"${key}" takes text.`, key);
    if (value.length > limit) throw new TranslationInputError(`"${key}" is at most ${limit} characters.`, key);
    return value;
  }
  const m = NODE_KEY.exec(key);
  if (kind !== "document" || !m || !tree) throw new TranslationInputError(`Nothing to translate at "${key}".`, key);
  const [, nodeId, prop] = m;
  let node: PageNode | null = null;
  walk(tree, (n) => {
    if (n.id === nodeId) node = n;
  });
  const found = node as PageNode | null;
  const spec = found ? NODE_TEXT_PROPS[found.type]?.[prop] : undefined;
  if (!found || !spec) throw new TranslationInputError(`Nothing to translate at "${key}".`, key);
  const original = source[key];
  let stored: unknown;
  if (spec === "text") {
    if (typeof value !== "string") throw new TranslationInputError(`"${key}" takes text.`, key);
    stored = value;
  } else if (spec === "texts") {
    if (!isStringArray(value)) throw new TranslationInputError(`"${key}" takes a list of text.`, key);
    if (!Array.isArray(original) || value.length !== original.length) {
      throw new TranslationInputError(`"${key}" needs one translation per item (${Array.isArray(original) ? original.length : 0}).`, key);
    }
    stored = value;
  } else {
    if (!Array.isArray(value) || !Array.isArray(original) || value.length !== original.length) {
      throw new TranslationInputError(`"${key}" needs one translation per item (${Array.isArray(original) ? original.length : 0}).`, key);
    }
    stored = value.map((item, i) => {
      if (!item || typeof item !== "object") throw new TranslationInputError(`"${key}" item ${i + 1} is not an object.`, key);
      const out: Record<string, string> = {};
      for (const k of spec) {
        const v = (item as Record<string, unknown>)[k];
        if (v !== undefined) {
          if (typeof v !== "string") throw new TranslationInputError(`"${key}" item ${i + 1} "${k}" takes text.`, key);
          out[k] = v;
        }
      }
      return out;
    });
  }
  const translated = applyNodeProp(found.props, prop, spec, stored);
  const block = getBlock(found.type);
  const parsed = block?.schema.safeParse(translated);
  if (!parsed?.success) {
    const issue = parsed?.error.issues[0];
    throw new TranslationInputError(`"${key}": ${issue?.message ?? "not valid for this block"}.`, key);
  }
  return stored;
}

function applyNodeProp(props: Record<string, unknown>, prop: string, spec: "text" | "texts" | readonly string[], value: unknown): Record<string, unknown> {
  const original = props[prop];
  if (spec === "text") return typeof value === "string" && value !== "" ? { ...props, [prop]: value } : props;
  if (!Array.isArray(original) || !Array.isArray(value) || value.length !== original.length) return props;
  if (spec === "texts") return { ...props, [prop]: value.map((v, i) => (typeof v === "string" && v !== "" ? v : original[i])) };
  return {
    ...props,
    [prop]: original.map((item, i) => {
      const t = value[i] as Record<string, unknown> | undefined;
      if (!item || typeof item !== "object" || !t) return item;
      const merged: Record<string, unknown> = { ...(item as Record<string, unknown>) };
      for (const k of spec) if (typeof t[k] === "string" && t[k] !== "") merged[k] = t[k];
      return merged;
    }),
  };
}

/**
 * A value that translates nothing: `null`, blank text, or a list whose every
 * item is blank — each blank item shows the original, so an all-blank list
 * shows the original whole. Saving one clears the field rather than storing a
 * translation the storefront would never show, and a stored one reads as
 * `missing`, never "translated".
 */
export function isBlankTranslation(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) {
    return value.every((item) =>
      item && typeof item === "object" ? Object.values(item as Record<string, unknown>).every(isBlankTranslation) : isBlankTranslation(item),
    );
  }
  return false;
}

/** A stored text field, or undefined when missing or empty — empty means "not translated", never "blank". */
function text(fields: StoredFields | undefined, key: string): string | undefined {
  const v = fields?.[key]?.value;
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

export function applyProduct<T extends { name: string; description: string | null }>(p: T, fields: StoredFields | undefined): T {
  if (!fields) return p;
  return { ...p, name: text(fields, "name") ?? p.name, description: text(fields, "description") ?? p.description };
}

export function applyCollection<T extends { title: string; description: string | null }>(c: T, fields: StoredFields | undefined): T {
  if (!fields) return c;
  return { ...c, title: text(fields, "title") ?? c.title, description: text(fields, "description") ?? c.description };
}

function applySeo(seo: PageSeo | null | undefined, fields: StoredFields): PageSeo {
  const out: PageSeo = { ...(seo ?? {}) };
  const t = text(fields, "seo.title");
  const d = text(fields, "seo.description");
  if (t) out.title = t;
  if (d) out.description = d;
  return out;
}

export function applyPost<T extends { title: string; excerpt: string; body: string; coverAlt: string; seo: PageSeo | null }>(
  p: T,
  fields: StoredFields | undefined,
): T {
  if (!fields) return p;
  return {
    ...p,
    title: text(fields, "title") ?? p.title,
    excerpt: text(fields, "excerpt") ?? p.excerpt,
    body: text(fields, "body") ?? p.body,
    coverAlt: text(fields, "coverAlt") ?? p.coverAlt,
    seo: applySeo(p.seo, fields),
  };
}

/** Text replaced node by node; ids, structure, styles and links untouched. */
export function applyTree(tree: PageNode, fields: StoredFields | undefined): PageNode {
  if (!fields) return tree;
  const byNode = new Map<string, Record<string, unknown>>();
  for (const [key, f] of Object.entries(fields)) {
    const m = NODE_KEY.exec(key);
    if (!m) continue;
    const props = byNode.get(m[1]) ?? {};
    props[m[2]] = f.value;
    byNode.set(m[1], props);
  }
  if (byNode.size === 0) return tree;
  const visit = (n: PageNode): PageNode => {
    const t = byNode.get(n.id);
    const spec = NODE_TEXT_PROPS[n.type];
    let props = n.props;
    if (t && spec) {
      for (const [prop, value] of Object.entries(t)) {
        const s = spec[prop];
        if (s) props = applyNodeProp(props, prop, s, value);
      }
    }
    const children = n.children?.map(visit);
    return props === n.props && children === undefined ? n : { ...n, props, ...(children ? { children } : {}) };
  };
  return visit(tree);
}

export function applyDocument<T extends { title: string; seo: PageSeo; tree: PageNode }>(d: T, fields: StoredFields | undefined): T {
  if (!fields) return d;
  return { ...d, title: text(fields, "title") ?? d.title, seo: applySeo(d.seo, fields), tree: applyTree(d.tree, fields) };
}

/**
 * Per field: translated and current, translated but the original has changed
 * since (`outdated`), or not translated. What the dashboard's translation
 * screen shows beside each field.
 */
export type FieldStatus = { key: string; original: unknown; translation: unknown; state: "missing" | "current" | "outdated" };

export function fieldStatuses(source: Translatable, fields: StoredFields | undefined): FieldStatus[] {
  return Object.entries(source).map(([key, original]) => {
    const f = fields?.[key];
    const has = f && !isBlankTranslation(f.value);
    return {
      key,
      original,
      translation: has ? f.value : null,
      state: !has ? "missing" : f.source === sourceHash(original) ? "current" : "outdated",
    };
  });
}
