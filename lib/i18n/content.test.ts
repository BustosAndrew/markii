import { describe, expect, it } from "vitest";
import { getBlock } from "@markii/renderer/blocks";
import { emptyRoot, insertNodes, type IdGenerator, type NodeInput } from "@markii/renderer/tree";
import type { PageNode } from "@markii/renderer/types";
import {
  applyDocument,
  applyForm,
  applyProduct,
  applyTree,
  checkField,
  documentSource,
  fieldStatuses,
  formSource,
  isBlankTranslation,
  NODE_TEXT_PROPS,
  productSource,
  renamedTitle,
  sourceHash,
  TranslationInputError,
  translatedVariantTitle,
  translateOptions,
  type StoredFields,
} from "./content";

/**
 * Multi-language content (migration 0057): what a translation may say and how
 * it lands. The rule under test throughout is **text only** — a translation
 * never moves a link, an image or a block, and anything untranslated shows in
 * the store's own language.
 */

function ids(): IdGenerator {
  let n = 0;
  return () => `n_${String(++n).padStart(10, "0")}`;
}

function page(nodes: NodeInput[]): PageNode {
  const id = ids();
  const root = emptyRoot(id);
  return insertNodes(root, nodes.map((node) => ({ parentId: root.id, node })), id).root;
}

function find(tree: PageNode, type: string): PageNode {
  let hit: PageNode | null = null;
  const walk = (n: PageNode) => {
    if (!hit && n.type === type) hit = n;
    n.children?.forEach(walk);
  };
  walk(tree);
  if (!hit) throw new Error(`no ${type}`);
  return hit;
}

const tree = page([
  {
    type: "section",
    children: [
      { type: "heading", props: { text: "Welcome", level: 1 } },
      { type: "button", props: { label: "Shop now", href: "/collections" } },
      { type: "faq", props: { items: [{ question: "How long?", answer: "Three days." }] } },
      { type: "image", props: { src: "https://cdn.test/a.jpg", alt: "A teapot" } },
    ],
  },
]);
const heading = find(tree, "heading");
const button = find(tree, "button");
const faq = find(tree, "faq");
const doc = { title: "Home", seo: { title: "Leaf & Co" }, tree };
const source = documentSource(doc);

const stored = (entries: Record<string, unknown>, src = source): StoredFields =>
  Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, { value: v, source: sourceHash(src[k]) }]));

describe("what a document offers to translate", () => {
  it("lists the title, SEO and every text prop by node, and nothing that is not text", () => {
    expect(source.title).toBe("Home");
    expect(source[`node.${heading.id}.text`]).toBe("Welcome");
    expect(source[`node.${button.id}.label`]).toBe("Shop now");
    expect(source[`node.${faq.id}.items`]).toEqual([{ question: "How long?", answer: "Three days." }]);
    expect(Object.keys(source).some((k) => k.endsWith(".href") || k.endsWith(".src"))).toBe(false);
  });
});

describe("checking a translated field", () => {
  it("refuses a key the thing does not have", () => {
    expect(() => checkField("document", "node.n_9999999999.text", "Hola", source, tree)).toThrow(TranslationInputError);
    expect(() => checkField("product", "price", "10", productSource({ name: "Tea", description: null }), null)).toThrow(TranslationInputError);
  });

  it("refuses text past the original field's limit", () => {
    const p = productSource({ name: "Tea", description: null });
    expect(checkField("product", "name", "Thé", p, null)).toBe("Thé");
    expect(() => checkField("product", "name", "x".repeat(201), p, null)).toThrow(/at most 200/);
  });

  it("checks a node prop against its block's own schema", () => {
    expect(checkField("document", `node.${heading.id}.text`, "Bienvenue", source, tree)).toBe("Bienvenue");
    expect(() => checkField("document", `node.${heading.id}.text`, 7, source, tree)).toThrow(/takes text/);
  });

  it("needs one translation per list item, and keeps only the item's text fields", () => {
    const key = `node.${faq.id}.items`;
    expect(() => checkField("document", key, [], source, tree)).toThrow(/one translation per item/);
    expect(checkField("document", key, [{ question: "Combien ?", answer: "Trois jours.", extra: "x" }], source, tree)).toEqual([
      { question: "Combien ?", answer: "Trois jours." },
    ]);
  });
});

describe("applying a translation", () => {
  it("replaces text and leaves links, structure and ids alone", () => {
    const fields = stored({ [`node.${button.id}.label`]: "Acheter", title: "Accueil" });
    const out = applyDocument({ ...doc, seo: doc.seo }, fields);
    const b = find(out.tree, "button");
    expect(out.title).toBe("Accueil");
    expect(b.props.label).toBe("Acheter");
    expect(b.props.href).toBe("/collections");
    expect(b.id).toBe(button.id);
    // Untranslated: the original shows.
    expect(find(out.tree, "heading").props.text).toBe("Welcome");
    expect(out.seo.title).toBe("Leaf & Co");
  });

  it("treats empty text as untranslated, never as blank", () => {
    const p = { name: "Tea", description: "Green" };
    expect(applyProduct(p, stored({ name: "  " }, productSource(p)))).toEqual(p);
    expect(applyTree(tree, stored({ [`node.${heading.id}.text`]: "" }))).toEqual(tree);
  });

  it("ignores a stored key for a node no longer in the tree", () => {
    const out = applyTree(tree, { "node.n_9999999999.text": { value: "Fantôme", source: "x" } });
    expect(JSON.stringify(out)).not.toContain("Fantôme");
  });
});

describe("a menu's links", () => {
  const items = [
    { label: "Lamps", href: "/collections/lamps" },
    { label: "Bulbs", href: "/collections/bulbs" },
  ];
  const menuTree = page([{ type: "navMenu", props: { label: "Shop", items } }]);
  const menu = find(menuTree, "navMenu");
  const key = `node.${menu.id}.items`;
  const menuSource = documentSource({ title: "Footer", seo: {}, tree: menuTree });
  const french = stored({ [key]: [{ label: "Lampes" }, { label: "Ampoules" }] }, menuSource);

  it("are offered by name, never by address", () => {
    expect(menuSource[key]).toEqual([{ label: "Lamps" }, { label: "Bulbs" }]);
  });

  it("change their names and keep where they point", () => {
    expect(checkField("document", key, [{ label: "Lampes", href: "/x" }, { label: "Ampoules" }], menuSource, menuTree)).toEqual([{ label: "Lampes" }, { label: "Ampoules" }]);
    expect(find(applyTree(menuTree, french), "navMenu").props.items).toEqual([
      { label: "Lampes", href: "/collections/lamps" },
      { label: "Ampoules", href: "/collections/bulbs" },
    ]);
  });

  it("show the original once reordered, rather than name one link after another", () => {
    const reordered = { ...menuTree, children: menuTree.children!.map((n) => (n.id === menu.id ? { ...n, props: { ...n.props, items: [...items].reverse() } } : n)) };
    expect(find(applyTree(reordered, french), "navMenu").props.items).toEqual([...items].reverse());
  });
});

describe("NODE_TEXT_PROPS", () => {
  it("names only props its blocks really have, or their text could never be translated", () => {
    for (const [type, spec] of Object.entries(NODE_TEXT_PROPS)) {
      const shape = (getBlock(type)?.schema as unknown as { shape: Record<string, unknown> }).shape;
      for (const prop of Object.keys(spec)) expect(Object.keys(shape), `${type}.${prop}`).toContain(prop);
    }
  });
});

describe("translation status", () => {
  it("is current, outdated once the original changes, or missing", () => {
    const p = { name: "Tea", description: "Green" };
    const fields = stored({ name: "Thé" }, productSource(p));
    expect(fieldStatuses(productSource(p), fields).map((s) => s.state)).toEqual(["current", "missing"]);
    const renamed = productSource({ ...p, name: "Green tea" });
    expect(fieldStatuses(renamed, fields)[0]).toMatchObject({ key: "name", state: "outdated", translation: "Thé", original: "Green tea" });
  });
});

describe("isBlankTranslation", () => {
  // The dashboard editor sends one row per item, so emptying every item of a
  // list or FAQ arrives as a list of blanks. The storefront shows the original
  // for each blank item — storing it as a translation would badge the field
  // "Translated" while shoppers see none of it.
  it("treats a list whose every item is blank as nothing translated", () => {
    expect(isBlankTranslation(null)).toBe(true);
    expect(isBlankTranslation("  ")).toBe(true);
    expect(isBlankTranslation(["", " "])).toBe(true);
    expect(isBlankTranslation([{ question: "", answer: "" }, { question: " " }])).toBe(true);
    expect(isBlankTranslation(["", "Deux"])).toBe(false);
    expect(isBlankTranslation([{ question: "", answer: "Oui" }])).toBe(false);
    expect(isBlankTranslation("Thé")).toBe(false);
  });

  it("reads a stored all-blank list as missing, not translated", () => {
    const source = { "node.n_abcdefghij.items": ["One", "Two"] };
    const fields: StoredFields = { "node.n_abcdefghij.items": { value: ["", ""], source: sourceHash(["One", "Two"]) } };
    expect(fieldStatuses(source, fields)[0]).toMatchObject({ state: "missing", translation: null });
  });
});

describe("product options (D55)", () => {
  const options = [
    { name: "Color", position: 0, values: ["Navy", "Red"] },
    { name: "Size", position: 1, values: ["S", "L"] },
  ];
  const source = productSource({ name: "Shirt", description: null }, options);
  const stored = (key: string, value: unknown, original: unknown): StoredFields => ({ [key]: { value, source: sourceHash(original) } });

  it("offers each option's name and values, keyed by the option's name — option rows are re-created on every edit", () => {
    expect(source).toMatchObject({ "option.Color": "Color", "option.Color.values": ["Navy", "Red"], "option.Size.values": ["S", "L"] });
  });

  it("checks a name as text and values as one translation per original value, within the option limits", () => {
    expect(checkField("product", "option.Color", "Couleur", source, null)).toBe("Couleur");
    expect(checkField("product", "option.Color.values", ["Marine", "Rouge"], source, null)).toEqual(["Marine", "Rouge"]);
    expect(() => checkField("product", "option.Color.values", ["Marine"], source, null)).toThrow(TranslationInputError);
    expect(() => checkField("product", "option.Color.values", "Marine", source, null)).toThrow(TranslationInputError);
    expect(() => checkField("product", "option.Color", "x".repeat(61), source, null)).toThrow(TranslationInputError);
    expect(() => checkField("product", "option.Fit", "Coupe", source, null)).toThrow(TranslationInputError);
  });

  it("labels values only — the values a picker matches on never change", () => {
    const fields = { ...stored("option.Color", "Couleur", "Color"), ...stored("option.Color.values", ["Marine", ""], ["Navy", "Red"]) };
    const [color, size] = translateOptions(options, fields);
    expect(color).toMatchObject({ name: "Color", label: "Couleur", values: ["Navy", "Red"], valueLabels: ["Marine", "Red"] });
    expect(size).toEqual(options[1]);
  });

  it("drops a values translation the merchant has since reordered under, rather than label Red as Navy", () => {
    const fields = stored("option.Color.values", ["Marine", "Rouge"], ["Navy", "Red"]);
    const reordered = [{ name: "Color", position: 0, values: ["Red", "Navy"] }];
    expect(translateOptions(reordered, fields)[0].valueLabels).toBeUndefined();
    expect(fieldStatuses(productSource({ name: "Shirt", description: null }, reordered), fields).find((f) => f.key === "option.Color.values")?.state).toBe("outdated");
  });

  it("rebuilds a variant title from translated values, in option order", () => {
    const fields = stored("option.Color.values", ["Marine", "Rouge"], ["Navy", "Red"]);
    const shown = translateOptions(options, fields);
    expect(translatedVariantTitle({ Size: "L", Color: "Navy" }, shown, "Navy / L")).toBe("Marine / L");
    expect(translatedVariantTitle({}, shown, "Default")).toBe("Default");
  });
});

describe("forms (D55)", () => {
  const form = {
    name: "Contact",
    submitLabel: "Send",
    successMessage: "Thanks!",
    fields: [
      { name: "email", label: "Email", type: "email" as const, required: true },
      { name: "topic", label: "Topic", type: "select" as const, required: false, placeholder: "Pick one", options: ["Order", "Other"] },
    ],
  };
  const source = formSource(form);

  it("offers the form's own text and each field's label, placeholder and choices, keyed by field name", () => {
    expect(Object.keys(source).sort()).toEqual(
      ["field.email.label", "field.topic.label", "field.topic.options", "field.topic.placeholder", "name", "submitLabel", "successMessage"].sort(),
    );
    expect(() => checkField("form", "field.topic.options", ["Commande"], source, null)).toThrow(TranslationInputError);
    expect(() => checkField("form", "submitLabel", "x".repeat(41), source, null)).toThrow(TranslationInputError);
    expect(checkField("form", "field.email.label", "E-mail", source, null)).toBe("E-mail");
  });

  it("translates what a shopper reads and leaves what a post submits alone", () => {
    const fields: StoredFields = {
      name: { value: "Contactez-nous", source: sourceHash("Contact") },
      "field.topic.label": { value: "Sujet", source: sourceHash("Topic") },
      "field.topic.options": { value: ["Commande", "Autre"], source: sourceHash(["Order", "Other"]) },
    };
    const shown = applyForm(form, fields);
    expect(shown.name).toBe("Contactez-nous");
    expect(shown.submitLabel).toBe("Send");
    expect(shown.fields[1]).toMatchObject({ name: "topic", label: "Sujet", options: ["Order", "Other"], placeholder: "Pick one" });
    expect(shown.optionLabels).toEqual({ topic: ["Commande", "Autre"] });
  });
});

describe("renamedTitle", () => {
  const product = { original: "Shirt", translated: "Chemise" };
  const variant = { original: "Navy / L", translated: "Marine / L" };

  it("renames the shapes pricing writes — which an order line snapshots", () => {
    expect(renamedTitle("Shirt — Navy / L", product, variant)).toBe("Chemise — Marine / L");
    expect(renamedTitle("Shirt", product, null)).toBe("Chemise");
  });

  it("leaves anything else as it was sold", () => {
    expect(renamedTitle("Old shirt — Navy / L", product, variant)).toBe("Old shirt — Navy / L");
    expect(renamedTitle("Unavailable item", product, variant)).toBe("Unavailable item");
  });
});
