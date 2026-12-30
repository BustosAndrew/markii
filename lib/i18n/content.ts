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

export const TRANSLATION_KINDS = ["product", "collection", "post", "document", "form"] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

export type StoredField = { value: unknown; source: string };
export type StoredFields = Record<string, StoredField>;

/** Fixed fields per kind, with the longest value each accepts — the original field's own limit. */
export const FIELD_LIMITS: Record<TranslationKind, Record<string, number>> = {
  product: { name: 200, description: 10_000 },
  collection: { title: 200, description: 5000 },
  post: { title: 200, excerpt: 300, body: 50_000, coverAlt: 300, "seo.title": 120, "seo.description": 320 },
  document: { title: 120, "seo.title": 120, "seo.description": 320 },
  form: { name: 120, submitLabel: 40, successMessage: 500 },
};

/** A form field's text limits — `@markii/renderer/forms` `formFieldSchema`'s own. */
const FORM_FIELD_LIMITS = { label: 80, placeholder: 120, option: 80 } as const;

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
  navMenu: { label: "text", items: ["label"] },
  storeBrand: { logoAlt: "text" },
};

/** A list's items with only what may be translated: a menu link's name, never its address. */
function textOnly(value: unknown, spec: "text" | "texts" | readonly string[]): unknown {
  if (typeof spec === "string" || !Array.isArray(value)) return value;
  return value.map((item) =>
    item && typeof item === "object" ? Object.fromEntries(Object.entries(item).filter(([k]) => spec.includes(k))) : item,
  );
}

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

/** A product option as the original has it — `{ name: "Color", values: ["Navy", "Red"] }`. */
export type OptionSource = { name: string; values: string[] };

/** The option limits of `catalog.setProductOptions`, which a translation may not exceed. */
export const OPTION_NAME_LIMIT = 60;
export const OPTION_VALUE_LIMIT = 120;

/**
 * The keys of an option's translation. **Keyed by the option's name, never its
 * id**: `catalog.setProductOptions` deletes and re-inserts every option row, so
 * an id would orphan every translation the first time a merchant added a size.
 * A renamed option is a different option and starts untranslated.
 */
export const optionNameKey = (name: string) => `option.${name}`;
export const optionValuesKey = (name: string) => `option.${name}.values`;

export function productSource(p: { name: string; description: string | null }, options: OptionSource[] = []): Translatable {
  const out: Translatable = { name: p.name, description: p.description ?? "" };
  for (const o of options) {
    out[optionNameKey(o.name)] = o.name;
    if (o.values.length > 0) out[optionValuesKey(o.name)] = o.values;
  }
  return out;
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

/**
 * A storefront form's name, button and thank-you text, and each field's label,
 * placeholder and choices — keyed by the field's `name`, which is the key its
 * answers are stored under and so does not change while the field exists.
 */
export function formSource(f: {
  name: string;
  submitLabel: string;
  successMessage: string;
  fields: { name: string; label: string; placeholder?: string; options?: string[] }[];
}): Translatable {
  const out: Translatable = { name: f.name, submitLabel: f.submitLabel, successMessage: f.successMessage };
  for (const field of f.fields) {
    out[`field.${field.name}.label`] = field.label;
    if (field.placeholder) out[`field.${field.name}.placeholder`] = field.placeholder;
    if (field.options?.length) out[`field.${field.name}.options`] = field.options;
  }
  return out;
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
        const v = textOnly(n.props?.[prop], spec[prop]);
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
  if (kind === "product" && key.startsWith("option.")) return checkOptionField(key, value, source[key]);
  if (kind === "form") return checkFormField(key, value, source[key]);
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

/** A text, or a list of texts one per original item, each within `limit`. */
function checkTextOrList(key: string, value: unknown, original: unknown, limit: number): unknown {
  if (Array.isArray(original)) {
    if (!isStringArray(value)) throw new TranslationInputError(`"${key}" takes a list of text.`, key);
    if (value.length !== original.length) {
      throw new TranslationInputError(`"${key}" needs one translation per item (${original.length}).`, key);
    }
    const long = value.findIndex((v) => v.length > limit);
    if (long >= 0) throw new TranslationInputError(`"${key}" item ${long + 1} is at most ${limit} characters.`, key);
    return value;
  }
  if (typeof value !== "string") throw new TranslationInputError(`"${key}" takes text.`, key);
  if (value.length > limit) throw new TranslationInputError(`"${key}" is at most ${limit} characters.`, key);
  return value;
}

function checkOptionField(key: string, value: unknown, original: unknown): unknown {
  return checkTextOrList(key, value, original, Array.isArray(original) ? OPTION_VALUE_LIMIT : OPTION_NAME_LIMIT);
}

function checkFormField(key: string, value: unknown, original: unknown): unknown {
  const prop = key.slice(key.lastIndexOf(".") + 1);
  const limit = prop === "options" ? FORM_FIELD_LIMITS.option : prop === "placeholder" ? FORM_FIELD_LIMITS.placeholder : FORM_FIELD_LIMITS.label;
  return checkTextOrList(key, value, original, limit);
}

/**
 * A list translation laid over its original, item by item — **only while it is
 * current**. Lists of choices are matched to the original by position, so a
 * list translated before the merchant reordered or renamed a choice would put
 * one choice's label on another: "Bleu" on the red shirt. An outdated list
 * shows the original until it is re-translated. Blank items fall back one by one.
 */
export function currentList(original: string[], field: StoredField | undefined): string[] | undefined {
  if (!field || !Array.isArray(field.value) || field.value.length !== original.length) return undefined;
  if (field.source !== sourceHash(original)) return undefined;
  const value = field.value as unknown[];
  return original.map((o, i) => (typeof value[i] === "string" && (value[i] as string).trim() !== "" ? (value[i] as string) : o));
}

/** An option with what a shopper reads: `label` for its name, `valueLabels[i]` for `values[i]`. The values themselves never change. */
export type LabelledOption<T extends OptionSource = OptionSource> = T & { label?: string; valueLabels?: string[] };

export function translateOptions<T extends OptionSource>(options: T[], fields: StoredFields | undefined): LabelledOption<T>[] {
  if (!fields) return options;
  return options.map((o) => {
    const label = text(fields, optionNameKey(o.name));
    const valueLabels = currentList(o.values, fields[optionValuesKey(o.name)]);
    return { ...o, ...(label ? { label } : {}), ...(valueLabels ? { valueLabels } : {}) };
  });
}

/** A variant's title in the shopper's language — `variantTitle`'s shape ("Marine / L") from translated values. */
export function translatedVariantTitle(
  optionValues: Record<string, string>,
  options: (LabelledOption & { position: number })[],
  fallback: string,
): string {
  const ordered = [...options].sort((a, b) => a.position - b.position);
  const parts = ordered
    .map((o) => {
      const v = optionValues[o.name];
      if (!v) return null;
      const i = o.values.indexOf(v);
      return (i >= 0 ? o.valueLabels?.[i] : undefined) ?? v;
    })
    .filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join(" / ") : fallback;
}

/** A form with its text translated; field names, types and the values a choice submits are the original's. */
export function applyForm<
  T extends { name: string; submitLabel: string; successMessage?: string; fields: { name: string; label: string; placeholder?: string; options?: string[] }[] },
>(form: T, fields: StoredFields | undefined): T & { optionLabels?: Record<string, string[]> } {
  if (!fields) return form;
  const optionLabels: Record<string, string[]> = {};
  const translatedFields = form.fields.map((f) => {
    const opts = f.options ? currentList(f.options, fields[`field.${f.name}.options`]) : undefined;
    if (opts) optionLabels[f.name] = opts;
    return {
      ...f,
      label: text(fields, `field.${f.name}.label`) ?? f.label,
      ...(f.placeholder ? { placeholder: text(fields, `field.${f.name}.placeholder`) ?? f.placeholder } : {}),
    };
  });
  return {
    ...form,
    name: text(fields, "name") ?? form.name,
    submitLabel: text(fields, "submitLabel") ?? form.submitLabel,
    ...(form.successMessage !== undefined ? { successMessage: text(fields, "successMessage") ?? form.successMessage } : {}),
    fields: translatedFields,
    ...(Object.keys(optionLabels).length ? { optionLabels } : {}),
  };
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

/** A product's or variant's name in the store's language and in another. */
export type NamedInLanguage = { original: string; translated: string };

/**
 * A cart or order line's title in translation — **only while it is still the
 * shape pricing gave it** (`name` or `name — variant`, which an order line
 * snapshots too). Anything else — "Unavailable item", a product renamed since
 * the sale — is left exactly as it was rather than translated into something else.
 */
export function renamedTitle(title: string, product: NamedInLanguage, variant: NamedInLanguage | null): string {
  if (variant && title === `${product.original} — ${variant.original}`) {
    return `${product.translated} — ${variant.translated}`;
  }
  return title === product.original ? product.translated : title;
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
  const byNode = new Map<string, Record<string, StoredField>>();
  for (const [key, f] of Object.entries(fields)) {
    const m = NODE_KEY.exec(key);
    if (!m) continue;
    const props = byNode.get(m[1]) ?? {};
    props[m[2]] = f;
    byNode.set(m[1], props);
  }
  if (byNode.size === 0) return tree;
  const visit = (n: PageNode): PageNode => {
    const t = byNode.get(n.id);
    const spec = NODE_TEXT_PROPS[n.type];
    let props = n.props;
    if (t && spec) {
      for (const [prop, field] of Object.entries(t)) {
        const s = spec[prop];
        // Matched by position: once a menu is reordered, an old name could sit on another link.
        if (!s || (n.type === "navMenu" && prop === "items" && field.source !== sourceHash(textOnly(n.props[prop], s)))) continue;
        props = applyNodeProp(props, prop, s, field.value);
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
