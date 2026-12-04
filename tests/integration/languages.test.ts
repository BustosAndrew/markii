import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Multi-language content (D55, migration 0057) against a real database and
 * dev server. The rules are unit-tested (`lib/i18n/content.test.ts`); what only
 * this can show is the wiring — the proxy's prefix, `loadSite`'s 404s, a
 * translation reaching the product page, the published page, the sitemap and
 * `llms.txt`, and the original showing wherever nothing is translated.
 */

/**
 * The switcher element, not its class name: the theme stylesheet is inlined on
 * every page and carries `.sf-languages` rules, so a bare class match passes
 * with or without a switcher.
 */
const SWITCHER = '<nav class="sf-languages"';

describe("multi-language storefronts", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();
  let siteId: number;
  let slug: string;
  let product: { id: number; slug: string; name: string };
  let other: { slug: string; name: string };
  let pageId: number;
  let headingId: string;
  let buttonId: string;

  const act = (id: string, input: unknown, dryRun = false) => merchant.post(`/api/actions/${id}${dryRun ? "?dryRun=1" : ""}`, input);
  const ok = async (id: string, input: unknown) => {
    const res = await act(id, input);
    expect(res.status, `${id}: ${JSON.stringify(res.json)}`).toBe(200);
    return res.json;
  };
  const storefront = (path = "") => shopper.getRaw(`/_sites/${slug}${path}`);

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "languages");
    cleanup.merchantEmails.push(email);
    const orgId = (await merchant.get("/api/me")).json.org.id;
    const store = await createTestStore(cleanup, "languages", { orgId });
    siteId = store.site.id;
    slug = store.slug;
    product = store.products[0] as unknown as typeof product;
    other = store.products[1] as unknown as typeof other;

    await ok("builder.startDesign", { siteId });
    const page = await ok("builder.createPage", { siteId, handle: "about", title: "About us" });
    pageId = page.result.pageId;
    const section = (await merchant.get(`/api/builder/sites/${siteId}/pages/${pageId}`)).json.tree.children[0];
    await ok("builder.insertNodes", {
      siteId,
      pageId,
      placements: [
        { parentId: section.id, node: { type: "heading", props: { text: "Our story", level: 1 } } },
        { parentId: section.id, node: { type: "button", props: { label: "Shop the range", href: "/collections" } } },
      ],
    });
    const tree = (await merchant.get(`/api/builder/sites/${siteId}/pages/${pageId}`)).json.tree;
    const nodes = tree.children[0].children as { id: string; type: string }[];
    headingId = nodes.find((n) => n.type === "heading")!.id;
    buttonId = nodes.find((n) => n.type === "button")!.id;
    await ok("builder.publish", { siteId });
  }, 180_000);

  afterAll(async () => cleanup.run(), 120_000);

  it("serves no language prefix until the store offers one", async () => {
    expect((await storefront(`/p/${product.slug}`)).status).toBe(200);
    expect((await storefront(`/fr/p/${product.slug}`)).status).toBe(404);
    const site = (await merchant.get(`/api/sites/${siteId}`)).json;
    expect(site).toMatchObject({ defaultLanguage: "en", languages: [] });
  });

  it("refuses the language fields on the site PATCH — they move only through the action", async () => {
    const res = await merchant.patch(`/api/sites/${siteId}`, { languages: ["fr"] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.json)).toContain("translations.setLanguages");
  });

  it("refuses a language listed twice, the store's own, or one not offered", async () => {
    expect((await act("translations.setLanguages", { siteId, languages: ["fr", "fr"] })).status).toBe(400);
    expect((await act("translations.setLanguages", { siteId, languages: ["en", "fr"] })).status).toBe(400);
    expect((await act("translations.setLanguages", { siteId, languages: ["xx"] })).status).toBe(400);
  });

  it("offers French: /fr/ answers with Markii's labels, the original text, hreflang and a switcher", async () => {
    await ok("translations.setLanguages", { siteId, languages: ["fr"] });
    const fr = await storefront(`/fr/p/${product.slug}`);
    expect(fr.status).toBe(200);
    expect(fr.text).toContain("Ajouter au panier");
    // Untranslated: the original shows, never a blank.
    expect(fr.text).toContain(product.name);
    expect(fr.text).toMatch(/lang="fr"/);
    expect(fr.text).toMatch(new RegExp(`hrefLang="fr" href="[^"]*/fr/p/${product.slug}"`, "i"));
    expect(fr.text).toMatch(/hrefLang="x-default"/i);
    expect(fr.text).toContain(SWITCHER);

    // The store's own language is never prefixed — one address per page per language.
    expect((await storefront(`/en/p/${product.slug}`)).status).toBe(404);
    // A language the store does not offer is not there.
    expect((await storefront(`/de/p/${product.slug}`)).status).toBe(404);
  });

  it("will not take the language from a header a client sent", async () => {
    const res = await fetch(`${BASE_URL}/_sites/${slug}/p/${product.slug}`, {
      headers: { "x-markii-lang": "fr", "x-forwarded-for": "203.0.113.91" },
    });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain("Ajouter au panier");
  });

  it("translates a product and shows it on /fr/ only — and the other product stays in English", async () => {
    const saved = await ok("translations.setCatalog", {
      siteId,
      language: "fr",
      kind: "product",
      entityId: product.id,
      fields: { name: "Produit d'essai un", description: "Une description en français." },
    });
    expect(saved.result).toMatchObject({ saved: ["name", "description"], missing: 0, outdated: 0 });

    const fr = await storefront(`/fr/p/${product.slug}`);
    expect(fr.text).toContain("Produit d&#x27;essai un");
    expect(fr.text).toContain("Une description en français.");
    const en = await storefront(`/p/${product.slug}`);
    expect(en.text).toContain(product.name);
    expect(en.text).not.toContain("Une description en français.");
    expect((await storefront(`/fr/p/${other.slug}`)).text).toContain(other.name);
  });

  it("checks every field: an unknown key, a wrong shape, text past the limit", async () => {
    const unknown = await act("translations.setCatalog", { siteId, language: "fr", kind: "product", entityId: product.id, fields: { price: "1" } });
    expect(unknown.status).toBe(400);
    expect(unknown.json.error.details.field).toBe("fields.price");

    const long = await act("translations.setCatalog", { siteId, language: "fr", kind: "product", entityId: product.id, fields: { name: "x".repeat(201) } });
    expect(long.status).toBe(400);

    // The store's own language is edited on the original.
    expect((await act("translations.setCatalog", { siteId, language: "en", kind: "product", entityId: product.id, fields: { name: "Hi" } })).status).toBe(400);
    // Posts and pages are the other action, with the other permission.
    expect((await act("translations.setCatalog", { siteId, language: "fr", kind: "document", entityId: pageId, fields: { title: "x" } })).status).toBe(400);
  });

  it("translates a published page's text, leaving its links alone", async () => {
    const entity = (await merchant.get(`/api/sites/${siteId}/translations/document/${pageId}`)).json;
    const keys = entity.languages[0].fields.map((f: { key: string }) => f.key);
    expect(keys).toEqual(expect.arrayContaining(["title", `node.${headingId}.text`, `node.${buttonId}.label`]));
    expect(keys.some((k: string) => k.endsWith(".href"))).toBe(false);

    await ok("translations.setContent", {
      siteId,
      language: "fr",
      kind: "document",
      entityId: pageId,
      fields: { title: "À propos", [`node.${headingId}.text`]: "Notre histoire", [`node.${buttonId}.label`]: "Voir la gamme" },
    });
    const fr = await storefront("/fr/pages/about");
    expect(fr.status).toBe(200);
    expect(fr.text).toContain("Notre histoire");
    expect(fr.text).toContain("Voir la gamme");
    // The button's link is the original's, kept in the shopper's language.
    expect(fr.text).toMatch(/href="[^"]*\/fr\/collections"/);
    expect((await storefront("/pages/about")).text).toContain("Our story");
  });

  it("lists every language in the sitemap and links the others from llms.txt", async () => {
    const sitemap = await storefront("/sitemap.xml");
    expect(sitemap.text).toContain("xmlns:xhtml");
    expect(sitemap.text).toMatch(/<loc>[^<]*\/fr\/pages\/about<\/loc>/);
    expect(sitemap.text).toMatch(/hreflang="fr"/);
    expect((await storefront("/fr/sitemap.xml")).text).toBe(sitemap.text);

    const llms = await storefront("/fr/llms.txt");
    expect(llms.status).toBe(200);
    expect(llms.text).toContain("À propos");
    expect(llms.text).toContain("## Other languages");
    expect(llms.text).toContain("English");
  });

  it("marks a translation outdated when its original changes, and shows the overview", async () => {
    const renamed = await merchant.patch(`/api/products/${product.id}`, { name: "Test Product One (new)" });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    const entity = (await merchant.get(`/api/sites/${siteId}/translations/product/${product.id}`)).json;
    const fr = entity.languages.find((l: { code: string }) => l.code === "fr");
    expect(fr.offered).toBe(true);
    expect(fr.fields.find((f: { key: string }) => f.key === "name")).toMatchObject({ state: "outdated", translation: "Produit d'essai un" });
    expect(fr.fields.find((f: { key: string }) => f.key === "description").state).toBe("current");

    const overview = (await merchant.get(`/api/sites/${siteId}/translations`)).json;
    expect(overview).toMatchObject({ defaultLanguage: "en", languages: ["fr"] });
    expect(overview.available.map((l: { code: string }) => l.code)).toContain("ja");
    expect(overview.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "product", entityId: product.id, language: "fr", outdated: 1 }),
        expect.objectContaining({ kind: "document", entityId: pageId, language: "fr", label: "About us" }),
      ]),
    );
  });

  it("undo puts a cleared field back; a dry run saves nothing", async () => {
    const dry = await act("translations.setCatalog", { siteId, language: "fr", kind: "product", entityId: product.id, fields: { name: "Brouillon" } }, true);
    expect(dry.status).toBe(200);
    expect((await storefront(`/fr/p/${product.slug}`)).text).not.toContain("Brouillon");

    const cleared = await ok("translations.setCatalog", { siteId, language: "fr", kind: "product", entityId: product.id, fields: { description: null } });
    expect(cleared.result.cleared).toEqual(["description"]);
    expect((await storefront(`/fr/p/${product.slug}`)).text).not.toContain("Une description en français.");

    const undo = await merchant.post("/api/actions/translations.setCatalog/undo", { invocationId: cleared.invocationId });
    expect(undo.status, JSON.stringify(undo.json)).toBe(200);
    expect((await storefront(`/fr/p/${product.slug}`)).text).toContain("Une description en français.");
  });

  it("taking a language away takes its pages with it, and undo brings them back", async () => {
    const off = await ok("translations.setLanguages", { siteId, languages: [] });
    expect((await storefront(`/fr/p/${product.slug}`)).status).toBe(404);
    expect((await storefront(`/p/${product.slug}`)).text).not.toContain(SWITCHER);
    const undo = await merchant.post("/api/actions/translations.setLanguages/undo", { invocationId: off.invocationId });
    expect(undo.status, JSON.stringify(undo.json)).toBe(200);
    expect((await storefront(`/fr/p/${product.slug}`)).status).toBe(200);
  });
});
