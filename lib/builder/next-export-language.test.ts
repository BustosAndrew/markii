import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "@/packages/renderer/next-app/proxy";
import { isLanguageParam, labelsOf, languageLinks, languagePrefix, localeOf, OWN_LANGUAGE } from "@/packages/renderer/next-app/lib/language";

/**
 * The Next.js export in the store's languages (D55): its proxy, which routes
 * every page through `app/[lang]`, and the helpers its pages share. Kept here
 * rather than in the scaffold, which ships whole to the merchant.
 */

const rewriteOf = (res: Response) => res.headers.get("x-middleware-rewrite");
const languageHeaderOf = (res: Response) => res.headers.get("x-middleware-request-x-store-language");

describe("the export's proxy", () => {
  it("rewrites the store's own language to `[lang]` = `_`, leaving the address unprefixed", () => {
    const res = proxy(new NextRequest("https://shop.test/p/shirt"));
    expect(new URL(rewriteOf(res)!).pathname).toBe("/_/p/shirt");
    expect(new URL(rewriteOf(proxy(new NextRequest("https://shop.test/")))!).pathname).toBe("/_");
    expect(languageHeaderOf(res)).toBe(OWN_LANGUAGE);
  });

  it("passes a language prefix through untouched", () => {
    const res = proxy(new NextRequest("https://shop.test/fr/p/shirt"));
    expect(rewriteOf(res)).toBeNull();
    expect(languageHeaderOf(res)).toBe("fr");
  });

  it("never lets a client name the language, nor reach the internal form as a second address", () => {
    const res = proxy(new NextRequest("https://shop.test/p/shirt", { headers: { "x-store-language": "fr" } }));
    expect(languageHeaderOf(res)).toBe(OWN_LANGUAGE);
    // `/_/p/shirt` is not a page of its own: it becomes `/_/_/p/shirt`, which nothing answers.
    expect(new URL(rewriteOf(proxy(new NextRequest("https://shop.test/_/p/shirt")))!).pathname).toBe("/_/_/p/shirt");
  });

  it("routes the dotted routes, and leaves any other dotted path to `public/`", () => {
    for (const p of ["/llms.txt", "/llms-full.txt", "/agent.md", "/blog/feed.xml"]) {
      expect(new URL(rewriteOf(proxy(new NextRequest(`https://shop.test${p}`)))!).pathname, p).toBe(`/_${p}`);
    }
    // Next would take a route of that name for a fixed file (`lib/special-routes.test.ts`).
    const map = (path: string) => new URL(rewriteOf(proxy(new NextRequest(`https://shop.test${path}`)))!);
    expect(map("/sitemap.xml?part=2").pathname).toBe("/_/store-map.xml");
    expect(map("/sitemap.xml?part=2").search).toBe("?part=2");
    expect(map("/fr/sitemap.xml").pathname).toBe("/fr/store-map.xml");
    expect(rewriteOf(proxy(new NextRequest("https://shop.test/robots.txt")))).toBeNull();
    expect(rewriteOf(proxy(new NextRequest("https://shop.test/images/logo.png")))).toBeNull();
  });
});

describe("the export's language helpers", () => {
  const store = {
    language: "fr",
    defaultLanguage: "en",
    languages: [
      { code: "en", nativeName: "English", url: "https://leaf.markii.shop" },
      { code: "fr", nativeName: "Français", url: "https://leaf.markii.shop/fr" },
    ],
  };

  it("prefixes every language but the store's own", () => {
    expect(languagePrefix(OWN_LANGUAGE)).toBe("");
    expect(languagePrefix("fr")).toBe("/fr");
    expect(isLanguageParam(OWN_LANGUAGE)).toBe(true);
    expect(isLanguageParam("fr")).toBe(true);
    expect(isLanguageParam("favicon.ico")).toBe(false);
  });

  it("links this page in every language, on this site", () => {
    expect(languageLinks(store, "/p/shirt", "https://shop.test")).toEqual([
      { code: "en", nativeName: "English", href: "https://shop.test/p/shirt", current: false },
      { code: "fr", nativeName: "Français", href: "https://shop.test/fr/p/shirt", current: true },
    ]);
    expect(languageLinks(store, "/", "https://shop.test").map((l) => l.href)).toEqual(["https://shop.test", "https://shop.test/fr"]);
    // Without SITE_URL the links are relative, and the home page is still somewhere.
    expect(languageLinks(store, "/", "").map((l) => l.href)).toEqual(["/", "/fr"]);
    expect(languageLinks({ ...store, languages: store.languages.slice(0, 1) }, "/", "")).toEqual([]);
  });

  it("draws Markii's wording in the answer's language, and English for a Markii that predates languages", () => {
    expect(labelsOf(store).product.addToCart).toBe("Ajouter au panier");
    expect(localeOf(store)).toBe("fr");
    expect(labelsOf({}).product.addToCart).toBe("Add to cart");
  });
});
