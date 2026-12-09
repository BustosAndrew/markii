import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Cleanup, Client, createTestStore, signUpMerchant, sql, trackCart, trackOrderCascade } from "./helpers";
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

  it("labels a product's options in French, and the picker still submits the original values", async () => {
    await ok("catalog.setProductOptions", { productId: product.id, options: [{ name: "Color", position: 0, values: ["Navy", "Red"] }], defaultPriceMinor: 1500 });
    await sql`update variants set inventory_policy = 'continue' where product_id = ${product.id}`;
    await ok("translations.setCatalog", {
      siteId,
      language: "fr",
      kind: "product",
      entityId: product.id,
      fields: { "option.Color": "Couleur", "option.Color.values": ["Marine", "Rouge"] },
    });
    const fr = (await storefront(`/fr/p/${product.slug}`)).text;
    expect(fr).toContain(">Couleur</label>");
    // React marks the chosen option `selected=""` on the server render.
    expect(fr).toMatch(/<option value="Navy"[^>]*>Marine<\/option>/);
    expect(fr).toMatch(/<option value="Red"[^>]*>Rouge<\/option>/);
    const en = (await storefront(`/p/${product.slug}`)).text;
    expect(en).toMatch(/<option value="Navy"[^>]*>Navy<\/option>/);
  });

  it("names cart lines in the shopper's language — and only in the response", async () => {
    const [navy] = await sql`select id from variants where product_id = ${product.id} and option_values ->> 'Color' = 'Navy'`;
    const add = (prefix: string) =>
      fetch(`${BASE_URL}/_sites/${slug}${prefix}/api/cart`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId: product.id, variantId: navy.id, quantity: 1 }),
      }).then(async (r) => ({ status: r.status, json: await r.json() }));

    const fr = await add("/fr");
    expect(fr.status, JSON.stringify(fr.json)).toBe(201);
    expect(fr.json.lines[0].title).toBe("Produit d'essai un — Marine");
    const en = await add("");
    expect(en.json.lines[0].title).toBe("Test Product One (new) — Navy");
    // A language the store does not offer is the store's own language, never an error.
    const de = await add("/de");
    expect(de.status).toBe(201);
    expect(de.json.lines[0].title).toBe("Test Product One (new) — Navy");
    // The same cart read back under /fr/ is French; the stored cart is not touched.
    const again = await fetch(`${BASE_URL}/_sites/${slug}/fr/api/cart/${encodeURIComponent(en.json.token)}`).then((r) => r.json());
    expect(again.lines[0].title).toBe("Produit d'essai un — Marine");
  });

  it("translates a form's text while its choices still post the original", async () => {
    const created = await ok("forms.createForm", {
      siteId,
      name: "Contact",
      fields: [
        { name: "email", label: "Email", type: "email", required: true },
        { name: "topic", label: "Topic", type: "select", required: true, options: ["Order", "Other"] },
      ],
    });
    const formId = created.result.formId;
    const keys = (await merchant.get(`/api/sites/${siteId}/translations/form/${formId}`)).json.languages[0].fields.map((f: { key: string }) => f.key);
    expect(keys).toEqual(expect.arrayContaining(["name", "submitLabel", "field.email.label", "field.topic.options"]));
    // Forms are content: the catalog action refuses them.
    expect((await act("translations.setCatalog", { siteId, language: "fr", kind: "form", entityId: formId, fields: { name: "x" } })).status).toBe(400);
    await ok("translations.setContent", {
      siteId,
      language: "fr",
      kind: "form",
      entityId: formId,
      fields: { name: "Nous contacter", submitLabel: "Envoyer", "field.topic.label": "Sujet", "field.topic.options": ["Commande", "Autre"] },
    });
    const fr = (await storefront("/fr/forms/contact")).text;
    expect(fr).toContain("Nous contacter");
    expect(fr).toContain(">Envoyer</button>");
    expect(fr).toMatch(/<option value="Order"[^>]*>Commande<\/option>/);
    expect(fr).toContain("Choisir…");
    expect(fr).toMatch(/action="[^"]*\/fr\/api\/forms\/contact"/);
    expect((await storefront("/forms/contact")).text).toContain(">Send</button>");
  });

  it("finds a product by its French name on /fr/, and shows it in French", async () => {
    const fr = await storefront("/fr/search?q=essai");
    expect(fr.text).toContain("Produit d&#x27;essai un");
    expect(fr.text).toContain("1 produit trouvé.");
    expect((await storefront("/search?q=essai")).text).not.toContain("Produit d&#x27;essai un");
    const json = await fetch(`${BASE_URL}/_sites/${slug}/fr/api/search?q=essai`).then((r) => r.json());
    expect(json.results[0]).toMatchObject({ name: "Produit d'essai un", slug: product.slug });
    expect(json.results[0].url).toMatch(/\/fr\/p\//);
  });

  it("records the order's language and sends its receipt in it — once, whoever completes", async () => {
    const [navy] = await sql`select id from variants where product_id = ${product.id} and option_values ->> 'Color' = 'Navy'`;
    // Nothing to ship, so the test store needs no shipping rates to quote a total.
    await sql`update variants set requires_shipping = false where id = ${navy.id}`;
    const [loc] = await sql`insert into locations (site_id, name, is_default) values (${siteId}, 'Languages', true) returning id`;
    cleanup.locationIds.push(loc.id);
    await sql`insert into inventory_ledger (variant_id, location_id, available_delta, reason, actor_type)
      values (${navy.id}, ${loc.id}, 5, 'test seed', 'system')`;
    const api = (path: string, body: unknown) =>
      fetch(`${BASE_URL}/_sites/${slug}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, json: await r.json() }));

    // Filled in English, checked out in French: the language checkout opens in is the one that counts.
    const cart = await api("/api/cart", { productId: product.id, variantId: navy.id, quantity: 1 });
    expect(cart.status, JSON.stringify(cart.json)).toBe(201);
    await trackCart(cleanup, cart.json.token);
    // The simulator address: harmless even on a dev server that can really send.
    const session = await api("/fr/api/checkout/session", { cartToken: cart.json.token, rail: "x402", email: "success@simulator.amazonses.com" });
    expect(session.status, JSON.stringify(session.json)).toBe(201);
    cleanup.checkoutSessionIds.push(session.json.id);
    const [stored] = await sql`select language from carts where token = ${cart.json.token}`;
    expect(stored.language).toBe("fr");

    const paymentReference = `0xlang${Date.now().toString(16)}`;
    const done = await api(`/api/checkout/session/${session.json.id}/complete`, { paymentReference });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    await trackOrderCascade(cleanup, done.json.orderId);
    const again = await api(`/api/checkout/session/${session.json.id}/complete`, { paymentReference });
    expect(again.json.alreadyCompleted).toBe(true);

    const [order] = await sql`select language from orders where id = ${done.json.orderId}`;
    expect(order.language).toBe("fr");
    // Sent or not (a localhost server has no sender), the attempt is recorded — in French, and once.
    const mail = await sql`select subject from email_deliveries where order_id = ${done.json.orderId} and template = 'order_confirmation'`;
    expect(mail.map((m) => m.subject)).toEqual([`Commande n° ${done.json.orderId} confirmée — ${(await sql`select name from sites where id = ${siteId}`)[0].name}`]);
    const events = await sql`select type from order_events where order_id = ${done.json.orderId} and data ->> 'template' = 'order_confirmation'`;
    expect(events).toHaveLength(1);
    // The order itself keeps the store's own names — it is the merchant's record.
    const [line] = await sql`select title, variant_title from order_lines where order_id = ${done.json.orderId}`;
    expect(line).toMatchObject({ title: "Test Product One (new) — Navy", variant_title: "Navy" });
  });

  it("prints prices in the page's language — the product page and the cart agree", async () => {
    // Intl's own form: decimal comma and the code after the amount on /fr/.
    const fr = (await storefront(`/fr/p/${product.slug}`)).text;
    expect(fr).toMatch(/class="sf-price">\d+,\d{2}\s\$US</u);
    const en = (await storefront(`/p/${product.slug}`)).text;
    expect(en).toMatch(/class="sf-price">\$\d+\.\d{2}</);
    // Agent documents keep one language-free format whatever the prefix.
    expect((await storefront("/fr/llms.txt")).text).not.toMatch(/\d+,\d{2}\s\$US/u);
  });

  it("sends a shopper back to the account page in the language they posted from", async () => {
    const post = (prefix: string) =>
      fetch(`${BASE_URL}/_sites/${slug}${prefix}/api/auth/sign-in`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "email=not-an-email&password=x",
        redirect: "manual",
      });
    const fr = await post("/fr");
    expect(fr.status).toBe(303);
    // Path-based on localhost (`/_sites/{slug}/…`), host-based in production — only the tail is ours.
    expect(new URL(fr.headers.get("location")!).pathname).toMatch(/\/fr\/account$/);
    const plain = await post("");
    const plainPath = new URL(plain.headers.get("location")!).pathname;
    expect(plainPath).toMatch(/\/account$/);
    expect(plainPath).not.toContain("/fr/");
    // …and with the refusal in that language too.
    expect(new URL(fr.headers.get("location")!).searchParams.get("error")).toBe(
      "Saisissez une adresse e-mail et un mot de passe valides.",
    );
    expect(new URL(plain.headers.get("location")!).searchParams.get("error")).toBe(
      "Enter a valid email address and password.",
    );
  });

  it("refuses in the shopper's language — the code, status and details do not move", async () => {
    const call = (prefix: string, path: string, method: string, body: unknown) =>
      fetch(`${BASE_URL}/_sites/${slug}${prefix}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, json: await r.json() }));
    const missing = { productId: 2_147_000_000 };

    const fr = await call("/fr", "/api/cart", "POST", missing);
    expect(fr).toEqual({ status: 404, json: { error: { code: "NOT_FOUND", message: "Produit introuvable" } } });
    // The plain path of an English store, and a language it does not offer, stay English.
    for (const prefix of ["", "/de"]) {
      const en = await call(prefix, "/api/cart", "POST", missing);
      expect(en).toEqual({ status: 404, json: { error: { code: "NOT_FOUND", message: "Product not found" } } });
    }

    const cart = await call("", "/api/cart", "POST", {});
    expect(cart.status).toBe(201);
    const noChange = await call("/fr", `/api/cart/${encodeURIComponent(cart.json.token)}`, "PATCH", {});
    expect(noChange.status).toBe(400);
    expect(noChange.json.error).toEqual({ code: "VALIDATION_ERROR", message: "Aucune modification fournie" });

    /**
     * A store whose own language is French says it in French on the plain
     * path — the one its cart island calls — and English only under /en/.
     */
    await ok("translations.setLanguages", { siteId, defaultLanguage: "fr", languages: ["en"] });
    try {
      expect((await call("", "/api/cart", "POST", missing)).json.error.message).toBe("Produit introuvable");
      expect((await call("/en", "/api/cart", "POST", missing)).json.error.message).toBe("Product not found");
    } finally {
      await ok("translations.setLanguages", { siteId, defaultLanguage: "en", languages: ["fr"] });
    }
  });

  it("says the rest of the storefront in the shopper's language too", async () => {
    const call = (path: string, method = "GET", body?: unknown) =>
      fetch(`${BASE_URL}/_sites/${slug}${path}`, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, text: await r.text() }));
    const json = (r: { text: string }) => JSON.parse(r.text);

    // The cart's notes are Markii's sentences: an empty cart needs no shipping.
    const cart = json(await call("/fr/api/cart", "POST", {}));
    await trackCart(cleanup, cart.token);
    expect(cart.shipping.note).toBe("Rien dans ce panier ne nécessite d’expédition.");
    expect(cart.shipping).not.toHaveProperty("noteWording");
    const english = json(await call("/api/cart", "POST", {}));
    await trackCart(cleanup, english.token);
    expect(english.shipping.note).toBe("Nothing in this cart requires shipping.");

    // zod's refusal keeps its details and gets Markii's sentence.
    const invalid = await call("/fr/api/cart", "POST", { quantity: -1 });
    expect(invalid.status).toBe(400);
    expect(json(invalid).error).toMatchObject({ code: "VALIDATION_ERROR", message: "Données non valides" });
    expect(Array.isArray(json(invalid).error.details)).toBe(true);

    // A refused discount code says why.
    const code = await call(`/fr/api/cart/${encodeURIComponent(cart.token)}/discount`, "POST", { code: "NO-SUCH-CODE", action: "apply" });
    expect(code.status).toBe(422);
    expect(json(code).codeResult.reason).toEqual({ code: "not_found", message: "Ce code n’a pas été reconnu." });

    // A form refusal names the field by the label the shopper was shown.
    const form = await call("/fr/api/forms/contact", "POST", { email: "shopper@example.com", topic: "Nope" });
    expect(form.status).toBe(400);
    expect(json(form).error.message).toBe("« Sujet » doit être l’un des choix proposés.");
    expect(json(form).error.details.fields).toEqual([{ field: "topic", message: "« Sujet » doit être l’un des choix proposés." }]);

    // A download link, and a page that is not there.
    const download = await call("/fr/download/no-such-token");
    expect(download.status).toBe(404);
    expect(json(download).error).toEqual({ code: "NOT_FOUND", message: "Téléchargement introuvable" });
    const missing = await call("/fr/p/no-such-product-anywhere");
    expect(missing.status).toBe(404);
    expect(missing.text).toContain("Page introuvable");

    // And the document says which language it is in.
    expect((await call("/fr")).text).toMatch(/<html[^>]* lang="fr"/);
    expect((await call("")).text).toMatch(/<html[^>]* lang="en"/);
  });

  it("answers the read API in French under /fr/ — labels translated, what a client sends back untouched", async () => {
    const read = async (path: string) => {
      const r = await fetch(`${BASE_URL}/_sites/${slug}${path}`);
      expect(r.status, path).toBe(200);
      return r.json();
    };

    const store = await read("/fr/api/store");
    expect(store.store).toMatchObject({ language: "fr", defaultLanguage: "en" });
    expect(store.store.url).toMatch(/\/fr$/);
    expect(store.store.languages.map((l: { code: string }) => l.code)).toEqual(["en", "fr"]);
    // The design carries the page's French text, as /fr/pages/about shows it.
    const about = store.design.documents.find((d: { handle: string }) => d.handle === "about");
    expect(JSON.stringify(about)).toContain("Notre histoire");
    expect((await read("/api/store")).store.language).toBe("en");
    expect(JSON.stringify((await read("/api/store")).design)).not.toContain("Notre histoire");

    const listed = (await read("/fr/api/products")).products.find((p: { id: number }) => p.id === product.id);
    expect(listed.name).toBe("Produit d'essai un");
    expect(listed.url).toContain(`/fr/p/${product.slug}`);

    const detail = await read(`/fr/api/products/${product.slug}`);
    expect(detail.options[0]).toMatchObject({ name: "Color", values: ["Navy", "Red"], label: "Couleur", valueLabels: ["Marine", "Rouge"] });
    const navy = detail.variants.find((v: { optionValues: Record<string, string> }) => v.optionValues.Color === "Navy");
    expect(navy.title).toBe("Marine");
    // The fixture sells past zero, and says so: a client must not call it out of stock.
    expect(navy.continueSelling).toBe(true);
    // The product's stock is the ledger's (Navy's seeded units less the one sold; Red has none),
    // not the legacy counter the fixture was created with (60), which variant stock never moves.
    expect(listed).toMatchObject({ stock: navy.available, inStock: true, continueSelling: true });
    expect(navy.available).toBeLessThan(60);
    const plain = await read(`/api/products/${product.slug}`);
    expect(plain.options[0]).not.toHaveProperty("label");
    expect(plain.variants.find((v: { id: number }) => v.id === navy.id).title).toBe("Navy");

    const page = await read("/fr/api/pages/about");
    expect(page.title).toBe("À propos");
    expect(JSON.stringify(page.tree)).toContain("Voir la gamme");

    const form = await read("/fr/api/forms/contact");
    expect(form).toMatchObject({ name: "Nous contacter", submitLabel: "Envoyer", optionLabels: { topic: ["Commande", "Autre"] } });
    expect(form.fields.find((f: { name: string }) => f.name === "topic").options).toEqual(["Order", "Other"]);
    expect(form.submitUrl).toMatch(/\/fr\/api\/forms\/contact$/);
    expect(await read("/api/forms/contact")).not.toHaveProperty("optionLabels");

    // A language the store does not offer is not a second copy of the store.
    expect((await fetch(`${BASE_URL}/_sites/${slug}/de/api/store`)).status).toBe(404);
  });
});
