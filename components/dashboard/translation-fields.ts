import type { PageNode } from "@markii/renderer/types";
import type { TranslationField } from "@/lib/api/translations";

const NODE_KEY = /^node\.(n_[a-z0-9]{10})\.([A-Za-z]+)$/;

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  description: "Description",
  title: "Title",
  excerpt: "Excerpt",
  body: "Body",
  coverAlt: "Cover alt text",
  "seo.title": "Search title",
  "seo.description": "Search description",
  submitLabel: "Button",
  successMessage: "Thank-you message",
};

/**
 * Keys that carry a name inside them: a product option (`option.Color`,
 * `option.Color.values`) or a form field (`field.email.label`). Read from the
 * end, because an option's own name may contain a dot.
 */
function namedFieldLabel(key: string): string | null {
  if (key.startsWith("option.")) {
    const rest = key.slice("option.".length);
    return rest.endsWith(".values") ? `${rest.slice(0, -".values".length)} — values` : `Option: ${rest}`;
  }
  const field = /^field\.([a-z][a-z0-9_]*)\.(label|placeholder|options)$/.exec(key);
  if (field) return `Field "${field[1]}" — ${field[2] === "label" ? "label" : field[2] === "placeholder" ? "placeholder" : "choices"}`;
  return null;
}

const BLOCK_LABELS: Record<string, string> = {
  section: "Section",
  heading: "Heading",
  text: "Text",
  image: "Image",
  button: "Button",
  list: "List",
  accordion: "Accordion",
  faq: "FAQ",
  testimonial: "Testimonial",
  video: "Video",
  repeater: "Repeater",
  navMenu: "Menu",
  storeBrand: "Logo",
};

const PROP_LABELS: Record<string, string> = {
  label: "Label",
  text: "Text",
  markdown: "Text",
  alt: "Alt text",
  caption: "Caption",
  items: "Items",
  quote: "Quote",
  author: "Author",
  role: "Role",
  title: "Title",
  emptyText: "Empty text",
  logoAlt: "Logo alt text",
};

export type FieldShape = "text" | "markdown" | "strings" | "objects";

export type FieldGroup = {
  id: string;
  label: string;
  fields: { field: TranslationField; label: string; shape: FieldShape; objectKeys: string[] }[];
};

/** Option values and form choices — outdated until the list is re-translated. */
export function isChoiceListField(key: string): boolean {
  return key.endsWith(".values") || key.endsWith(".options");
}

/** Lists shown only while they match the original: a menu's links (named by `label` alone), and the lists above. */
export function hiddenWhenOutdated(key: string, shape: FieldShape, keys: string[]): boolean {
  return isChoiceListField(key) || shape === "strings" || (shape === "objects" && keys.length === 1 && keys[0] === "label");
}

export function fieldShape(key: string, original: unknown): FieldShape {
  if (key === "body" || key.endsWith(".markdown")) return "markdown";
  if (Array.isArray(original)) {
    if (original.every((item) => typeof item === "string")) return "strings";
    return "objects";
  }
  return "text";
}

export function objectKeys(original: unknown): string[] {
  if (!Array.isArray(original) || original.length === 0) return [];
  const first = original[0];
  if (!first || typeof first !== "object") return [];
  return Object.keys(first as Record<string, unknown>).filter((k) => typeof (first as Record<string, unknown>)[k] === "string");
}

function walk(node: PageNode, visit: (n: PageNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

/** Group `node.*` fields by node, labelled from the published tree's block type. */
export function groupTranslationFields(fields: TranslationField[], tree: PageNode | null): FieldGroup[] {
  const used = new Set<string>();
  const groups: FieldGroup[] = [];

  const pageFields = fields.filter((f) => !NODE_KEY.test(f.key));
  if (pageFields.length) {
    groups.push({
      id: "page",
      label: "Page",
      fields: pageFields.map((field) => {
        used.add(field.key);
        return {
          field,
          label: FIELD_LABELS[field.key] ?? namedFieldLabel(field.key) ?? field.key,
          shape: fieldShape(field.key, field.original),
          objectKeys: objectKeys(field.original),
        };
      }),
    });
  }

  if (tree) {
    walk(tree, (n) => {
      const ofNode = fields.filter((f) => f.key.startsWith(`node.${n.id}.`));
      if (!ofNode.length) return;
      groups.push({
        id: n.id,
        label: BLOCK_LABELS[n.type] ?? n.type,
        fields: ofNode.map((field) => {
          used.add(field.key);
          const prop = NODE_KEY.exec(field.key)?.[2] ?? field.key;
          return {
            field,
            label: PROP_LABELS[prop] ?? prop,
            shape: fieldShape(field.key, field.original),
            objectKeys: objectKeys(field.original),
          };
        }),
      });
    });
  }

  const leftover = fields.filter((f) => !used.has(f.key));
  if (leftover.length) {
    groups.push({
      id: "other",
      label: "Other",
      fields: leftover.map((field) => ({
        field,
        label: FIELD_LABELS[field.key] ?? namedFieldLabel(field.key) ?? field.key,
        shape: fieldShape(field.key, field.original),
        objectKeys: objectKeys(field.original),
      })),
    });
  }

  return groups;
}

export function draftValue(original: unknown, translation: unknown): unknown {
  if (translation != null && translation !== "") return structuredClone(translation);
  if (typeof original === "string") return "";
  if (Array.isArray(original)) {
    return original.map((item) => {
      if (typeof item === "string") return "";
      if (item && typeof item === "object") {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          if (typeof v === "string") out[k] = "";
        }
        return out;
      }
      return item;
    });
  }
  return "";
}

/** What to send: empty text becomes `null` (clears). Arrays stay the same length as the original. */
export function payloadValue(value: unknown): unknown {
  if (typeof value === "string") return value.trim() === "" ? null : value;
  return value;
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function languageStorefrontUrl(storefrontUrl: string, code: string, defaultLanguage: string): string {
  const base = storefrontUrl.replace(/\/$/, "");
  return code === defaultLanguage ? base : `${base}/${code}`;
}

export const KIND_LABEL: Record<string, string> = {
  product: "Product",
  collection: "Collection",
  post: "Post",
  document: "Page",
  form: "Form",
};

export const MAX_EXTRA_LANGUAGES = 6;
