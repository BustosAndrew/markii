import { describe, expect, it } from "vitest";
import type { PageNode } from "@markii/renderer/types";
import type { TranslationField } from "@/lib/api/translations";
import {
  draftValue,
  fieldShape,
  groupTranslationFields,
  hiddenWhenOutdated,
  isChoiceListField,
  languageStorefrontUrl,
  payloadValue,
} from "./translation-fields";

function field(key: string, original: unknown, translation: unknown = null, state: TranslationField["state"] = "missing"): TranslationField {
  return { key, original, translation, state };
}

describe("translation field shapes", () => {
  it("treats body and node markdown as Markdown, list items as a row per original", () => {
    expect(fieldShape("body", "hello")).toBe("markdown");
    expect(fieldShape("node.n_abcdefghij.markdown", "hi")).toBe("markdown");
    expect(fieldShape("node.n_abcdefghij.items", ["a", "b"])).toBe("strings");
    expect(fieldShape("node.n_abcdefghij.items", [{ title: "A", body: "B" }])).toBe("objects");
    expect(fieldShape("name", "Shirt")).toBe("text");
  });

  it("groups node fields by the published tree's block type, not the key", () => {
    const tree: PageNode = {
      id: "n_abcdefghij",
      type: "heading",
      props: { text: "Hello" },
      children: [],
    };
    const groups = groupTranslationFields(
      [field("title", "Home"), field("node.n_abcdefghij.text", "Hello")],
      tree,
    );
    expect(groups.map((g) => g.label)).toEqual(["Page", "Heading"]);
    expect(groups[1].fields[0].label).toBe("Text");
  });

  it("sends empty text as null so a field is cleared, and keeps list length", () => {
    expect(payloadValue("")).toBeNull();
    expect(payloadValue("  ")).toBeNull();
    expect(payloadValue("Bonjour")).toBe("Bonjour");
    expect(payloadValue(["", "x"])).toEqual(["", "x"]);
    expect(draftValue("Hello", null)).toBe("");
    expect(draftValue(["a", "b"], null)).toEqual(["", ""]);
  });

  it("puts an extra language on /{code}/ and leaves the store language unprefixed", () => {
    expect(languageStorefrontUrl("https://quiet.markii.shop/", "en", "en")).toBe("https://quiet.markii.shop");
    expect(languageStorefrontUrl("https://quiet.markii.shop/", "fr", "en")).toBe("https://quiet.markii.shop/fr");
  });

  it("treats option values and form choices as lists that go stale on reorder", () => {
    expect(isChoiceListField("option.Color.values")).toBe(true);
    expect(isChoiceListField("field.email.options")).toBe(true);
    expect(isChoiceListField("option.Color")).toBe(false);
    expect(isChoiceListField("name")).toBe(false);
    // A menu's links too; an FAQ's old answers still show.
    expect(hiddenWhenOutdated("node.n_abcdefghij.items", "objects", ["label"])).toBe(true);
    expect(hiddenWhenOutdated("node.n_abcdefghij.items", "objects", ["question", "answer"])).toBe(false);
  });
});
