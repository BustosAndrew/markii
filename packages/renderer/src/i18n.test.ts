import { describe, expect, it } from "vitest";
import { fill, LABEL_CATALOGUES, labelsFor } from "./i18n";
import { isLanguageCode, languagePath, splitLanguagePrefix, STORE_LANGUAGES } from "./languages";

/**
 * Storefront labels (multi-language content). Every language must say every
 * thing English says, with the same placeholders — a missing key renders
 * `undefined` to a shopper, and a dropped `{amount}` hides what they are
 * being asked to pay.
 */

type Tree = { [k: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === "string") out.set(`${prefix}${k}`, v);
    else for (const [kk, vv] of leaves(v, `${prefix}${k}.`)) out.set(kk, vv);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("storefront label catalogues", () => {
  const english = leaves(labelsFor("en") as unknown as Tree);

  it("has one for every language a store may offer", () => {
    for (const l of STORE_LANGUAGES) expect(LABEL_CATALOGUES[l.code], l.code).toBeDefined();
  });

  for (const l of STORE_LANGUAGES.filter((x) => x.code !== "en")) {
    it(`${l.code} says everything English does, with the same placeholders`, () => {
      const other = leaves(labelsFor(l.code) as unknown as Tree);
      expect([...other.keys()].sort()).toEqual([...english.keys()].sort());
      for (const [key, en] of english) {
        const v = other.get(key)!;
        expect(v.trim(), `${l.code} ${key}`).not.toBe("");
        expect(placeholders(v), `${l.code} ${key}`).toEqual(placeholders(en));
      }
    });
  }

  it("falls back to English for a code it does not know", () => {
    expect(labelsFor("xx").cart.checkout).toBe(labelsFor("en").cart.checkout);
    expect(labelsFor(undefined).cart.checkout).toBe(labelsFor("en").cart.checkout);
  });

  it("fills placeholders and leaves unknown ones visible", () => {
    expect(fill("Order #{id} is confirmed.", { id: 42 })).toBe("Order #42 is confirmed.");
    expect(fill("Hi {name}", {})).toBe("Hi {name}");
  });
});

describe("language paths", () => {
  it("reads a listed language prefix and nothing else", () => {
    expect(splitLanguagePrefix("/fr/p/shirt")).toEqual({ lang: "fr", rest: "/p/shirt" });
    expect(splitLanguagePrefix("/fr")).toEqual({ lang: "fr", rest: "/" });
    expect(splitLanguagePrefix("/fr/")).toEqual({ lang: "fr", rest: "/" });
    // A path that merely starts with two letters is a path.
    expect(splitLanguagePrefix("/frames")).toEqual({ lang: null, rest: "/frames" });
    // Not a language a store may offer.
    expect(splitLanguagePrefix("/xx/p/shirt")).toEqual({ lang: null, rest: "/xx/p/shirt" });
    expect(splitLanguagePrefix("/")).toEqual({ lang: null, rest: "/" });
  });

  it("prefixes every language but the store's own", () => {
    expect(languagePath("/p/shirt", "en", "en")).toBe("/p/shirt");
    expect(languagePath("/p/shirt", "fr", "en")).toBe("/fr/p/shirt");
    expect(languagePath("/", "fr", "en")).toBe("/fr");
    expect(languagePath("/", "en", "fr")).toBe("/en");
  });

  it("round-trips", () => {
    for (const l of STORE_LANGUAGES) {
      const p = languagePath("/blog/hello", l.code, "en");
      const split = splitLanguagePrefix(p);
      expect(split.rest).toBe("/blog/hello");
      expect(split.lang).toBe(l.code === "en" ? null : l.code);
    }
  });

  it("knows only its listed codes", () => {
    expect(isLanguageCode("fr")).toBe(true);
    expect(isLanguageCode("FR")).toBe(false);
    expect(isLanguageCode("xx")).toBe(false);
    expect(isLanguageCode(7)).toBe(false);
  });
});
