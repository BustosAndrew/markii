import { describe, expect, it } from "vitest";
import { emptyRoot, insertNodes, type IdGenerator, type NodeInput } from "@markii/renderer/tree";
import type { PageNode } from "@markii/renderer/types";
import {
  applyDocument,
  applyProduct,
  applyTree,
  checkField,
  documentSource,
  fieldStatuses,
  isBlankTranslation,
  productSource,
  sourceHash,
  TranslationInputError,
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
