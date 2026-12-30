/**
 * Builds Milo Studio, the example store Markii's home page links to.
 *
 * Run: `pnpm example:store --images <folder of .webp pictures>`
 *
 * It writes to whatever database `DATABASE_URL` names, through the same registry
 * actions the dashboard uses, and only ever touches the "Markii Examples"
 * organization and the store inside it. Safe to run again: products, posts and
 * pages are matched by their address and updated.
 *
 * `--css` publishes only a changed `store.css`.
 *
 * The store is left a **draft**, which has no public address. `--live` opens it,
 * and with `VERCEL_TOKEN` set that attaches its address to the live project.
 *
 * Pictures come from `shots.py`. Those already uploaded are listed in
 * `images.json` by name and contents, so only changed ones are sent again.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import "../../lib/actions";
import { invokeAction } from "../../lib/actions/invoke";
import type { Actor } from "../../lib/actions/types";
import { db } from "../../lib/db";
import { blogPosts, categories, collections, organizations, products, shippingZones, siteDocuments, sites, variants } from "../../lib/db/schema";
import { EXAMPLE_ORG_ID } from "../../lib/example-store";
import { PUBLIC_BUCKET, uploadFile } from "../../lib/storage/blob";
import { ANNOUNCEMENT, COLLECTION, COLLECTIONS, FINISHES, FOOTER, HEADER, HOME, PAGES, POSTS, PRODUCT, PRODUCTS } from "./content";

const ORG_ID = EXAMPLE_ORG_ID;
const ORG_SLUG = "markii-examples";
/** Placeholder owner, as in `scripts/seed.ts`: nobody signs in to this organization. */
const OWNER_ID = "00000000-0000-0000-0000-000000000000";
const SLUG = "milo";
const HERE = "scripts/example-store";
const MANIFEST = join(HERE, "images.json");

const actor: Actor = { type: "system", id: "example-store", orgId: ORG_ID };

async function run<T = Record<string, unknown>>(id: string, input: unknown): Promise<T> {
  try {
    const { result } = await invokeAction(id, input, { actor });
    return result as T;
  } catch (e) {
    const details = (e as { details?: unknown }).details;
    console.error(`${id} failed: ${(e as Error).message}`, details ? JSON.stringify(details, null, 1).slice(0, 3000) : "");
    throw e;
  }
}

type Manifest = Record<string, { url: string; sha: string }>;

async function pictures(): Promise<Record<string, string>> {
  const manifest: Manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};
  const at = process.argv.indexOf("--images");
  const folder = at > 0 ? process.argv[at + 1] : null;
  for (const file of folder ? readdirSync(folder).filter((f) => f.endsWith(".webp")).sort() : []) {
    const name = file.replace(/\.webp$/, "");
    const body = readFileSync(join(folder!, file));
    const sha = createHash("sha256").update(body).digest("hex").slice(0, 16);
    if (manifest[name]?.sha === sha) continue;
    const put = await uploadFile({ bucket: PUBLIC_BUCKET, path: `${ORG_ID}/${randomUUID()}.webp`, body, contentType: "image/webp" });
    if (!put.ok || !put.url) throw new Error(`Could not upload ${name}: ${put.ok ? "no address came back" : put.message}`);
    manifest[name] = { url: put.url, sha };
    writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`  uploaded ${name}, ${Math.round(body.byteLength / 1024)} KB`);
  }
  return Object.fromEntries(Object.entries(manifest).map(([k, v]) => [k, v.url]));
}

async function main() {
  await db
    .insert(organizations)
    .values({ id: ORG_ID, name: "Markii Examples", slug: ORG_SLUG, ownerId: OWNER_ID, billingEmail: "support@markii.shop" })
    .onConflictDoNothing();

  const urls = await pictures();
  const pic = (name: string) => {
    if (!urls[name]) throw new Error(`No picture called ${name}. Render it with shots.py and pass --images.`);
    return urls[name];
  };

  const [taken] = await db.select({ id: sites.id, orgId: sites.orgId }).from(sites).where(eq(sites.slug, SLUG));
  if (taken && taken.orgId !== ORG_ID) throw new Error(`Another organization already uses the address "${SLUG}".`);
  const siteId =
    taken?.id ??
    (await run<{ id: number }>("sites.create", { name: "Milo Studio", slug: SLUG, status: "draft", themeId: "studio", newOrderEmails: false, lowStockEmailAt: null })).id;
  console.log(`Store ${siteId}`);

  // These lamps cannot be bought, so they stay out of search results.
  await run("sites.update", { siteId, indexed: false });

  // Only the stylesheet: a few seconds, for trying things out.
  if (process.argv.includes("--css")) {
    await run("builder.setCustomCss", { siteId, css: readFileSync(join(HERE, "store.css"), "utf8") });
    await run("builder.publish", { siteId });
    return;
  }

  // --- catalogue
  const categoryId: Record<string, number> = {};
  for (const name of ["Lamps", "Parts"]) {
    const [row] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.siteId, siteId), eq(categories.name, name)));
    categoryId[name] = row?.id ?? (await run<{ id: number }>("catalog.createCategory", { siteId, name })).id;
  }

  const productId: Record<string, number> = {};
  const variantId: Record<string, number> = {};
  const save = async (p: (typeof PRODUCTS)[number]) => {
    const fields = {
      name: p.name,
      description: p.description,
      sku: p.sku,
      brand: "Milo Studio",
      condition: "new",
      images: p.images.map(pic),
      categoryId: categoryId[p.category],
      trackStock: false,
    };
    // With finishes, each one has its own price and weight.
    const own = { requiresShipping: true, weightGrams: p.weightGrams, priceCents: Math.min(...p.prices) };
    const [row] = await db.select({ id: products.id }).from(products).where(and(eq(products.siteId, siteId), eq(products.slug, p.slug)));
    if (row) await run("catalog.updateProduct", { productId: row.id, ...fields, ...(p.prices.length === 1 ? own : {}) });
    const id = row?.id ?? (await run<{ id: number }>("catalog.createProduct", { siteId, slug: p.slug, currency: "USD", ...fields, ...own })).id;
    productId[p.slug] = id;
    if (p.prices.length === 3) {
      const have = await db.select().from(variants).where(eq(variants.productId, id));
      if (have.length === 0) {
        await run("catalog.setProductOptions", {
          productId: id,
          options: [{ name: "Finish", position: 0, values: [...FINISHES] }],
          initialValues: FINISHES.map((f, i) => ({
            optionValues: { Finish: f },
            priceMinor: p.prices[i],
            sku: `${p.sku}-${f.slice(0, 2).toUpperCase()}`,
            requiresShipping: true,
            weightGrams: p.weightGrams,
          })),
        });
      }
      for (const v of await db.select().from(variants).where(eq(variants.productId, id))) variantId[`${p.slug}:${v.optionValues.Finish}`] = v.id;
    }
  };
  // The first run goes one at a time, so products are numbered in the order they are listed.
  if (taken) await Promise.all(PRODUCTS.map(save));
  else for (const p of PRODUCTS) await save(p);
  await Promise.all(
    PRODUCTS.map((p) => run("catalog.updateProduct", { productId: productId[p.slug], suggestedProductIds: p.related.map((s) => productId[s]) })),
  );

  for (const c of COLLECTIONS) {
    const fields = { title: c.title, description: c.description, published: true };
    const [row] = await db.select({ id: collections.id }).from(collections).where(and(eq(collections.siteId, siteId), eq(collections.handle, c.handle)));
    if (row) await run("catalog.updateCollection", { collectionId: row.id, ...fields });
    const id = row?.id ?? (await run<{ id: number }>("catalog.createCollection", { siteId, handle: c.handle, ...fields })).id;
    await run("catalog.setCollectionProducts", { collectionId: id, productIds: c.products.map((s) => productId[s]) });
  }

  // --- delivery, so the cart can work out a total
  const [zone] = await db.select({ id: shippingZones.id }).from(shippingZones).where(eq(shippingZones.siteId, siteId));
  if (!zone) {
    const { id: zoneId } = await run<{ id: number }>("shipping.createZone", { siteId, name: "United States", countries: ["US"] });
    await run("shipping.createRate", { zoneId, name: "Standard, 3 to 5 days", type: "flat", priceMinor: 1200 });
    await run("shipping.createRate", { zoneId, name: "Free delivery over $150", type: "free_over_threshold", priceMinor: 0, minSubtotalMinor: 15000, position: 1 });
  }

  // --- journal
  for (const post of [...POSTS].reverse()) {
    const fields = { title: post.title, excerpt: post.excerpt, body: post.body, coverImage: pic(post.cover), coverAlt: post.coverAlt };
    const [row] = await db.select({ id: blogPosts.id, at: blogPosts.publishedAt }).from(blogPosts).where(and(eq(blogPosts.siteId, siteId), eq(blogPosts.handle, post.handle)));
    if (row) await run("blog.updatePost", { postId: row.id, ...fields });
    const id = row?.id ?? (await run<{ postId: number }>("blog.createPost", { siteId, handle: post.handle, ...fields })).postId;
    if (!row?.at) await run("blog.publishPost", { postId: id });
  }

  // --- design
  const fill = <T,>(value: T): T =>
    JSON.parse(
      JSON.stringify(value)
        .replace(/\{\{img:([\w-]+)\}\}/g, (_, n: string) => pic(n))
        .replace(/\{\{variant:([\w-]+:\w+)\}\}/g, (_, k: string) => {
          if (!variantId[k]) throw new Error(`No finish ${k}`);
          return String(variantId[k]);
        }),
    );

  await run("builder.startDesign", { siteId });
  await run("builder.setTheme", { siteId, themeId: "studio" });
  await run("builder.setThemeTokens", {
    siteId,
    tokens: {
      background: "#F1F0EC", surface: "#FFFFFF", foreground: "#15161B", muted: "#5B5D66", border: "#D3D2CC",
      accent: "#A3141B", accentText: "#FFFFFF", fontBody: "DM Sans", fontDisplay: "Outfit", radius: "0", maxWidth: "1280px",
    },
  });
  await run("builder.setCustomCss", { siteId, css: readFileSync(join(HERE, "store.css"), "utf8") });

  const setTree = async (pageId: number, nodes: unknown[]) => {
    const [doc] = await db.select({ tree: siteDocuments.draftTree }).from(siteDocuments).where(eq(siteDocuments.id, pageId));
    const old = (doc.tree.children ?? []).map((c) => c.id);
    if (old.length) await run("builder.removeNodes", { siteId, pageId, nodeIds: old });
    await run("builder.insertNodes", { siteId, pageId, placements: nodes.map((node, index) => ({ parentId: doc.tree.id, index, node: fill(node) })) });
  };

  const docs = await db.select({ id: siteDocuments.id, kind: siteDocuments.kind, handle: siteDocuments.handle }).from(siteDocuments).where(eq(siteDocuments.siteId, siteId));
  const home = docs.find((d) => d.kind === "page" && d.handle === "home");
  if (!home) throw new Error("The store has no home page.");
  await setTree(home.id, HOME);
  await run("builder.updatePage", {
    siteId,
    pageId: home.id,
    seo: { title: "Milo Studio", description: "Enameled steel lamps in cherry, olive and ink. An example store built on Markii.", ogImage: pic("hero-night") },
  });
  for (const [template, tree] of [["product", PRODUCT], ["collection", COLLECTION]] as const) {
    await setTree((await run<{ pageId: number }>("builder.customizeTemplate", { siteId, template })).pageId, tree);
  }
  for (const [region, tree] of [["announcement", ANNOUNCEMENT], ["header", HEADER], ["footer", FOOTER]] as const) {
    await setTree((await run<{ pageId: number }>("builder.customizeRegion", { siteId, region })).pageId, tree);
  }
  for (const page of PAGES) {
    const have = docs.find((d) => d.kind === "page" && d.handle === page.handle);
    const pageId = have?.id ?? (await run<{ pageId: number }>("builder.createPage", { siteId, handle: page.handle, title: page.title })).pageId;
    await setTree(pageId, page.tree);
    await run("builder.updatePage", { siteId, pageId, title: page.title, seo: { description: page.description, ogImage: pic(page.image) } });
  }

  const published = await run<{ version: number; warnings: { code: string; message: string; pageHandle?: string }[] }>("builder.publish", { siteId });
  console.log(`Design version ${published.version}`);
  for (const w of published.warnings) console.log(`  ${w.pageHandle ?? ""} ${w.code}: ${w.message}`);

  if (process.argv.includes("--live")) {
    await run("sites.update", { siteId, status: "live" });
    console.log("The store is live.");
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e instanceof Error ? e.stack?.split("\n").slice(0, 4).join("\n") : e);
  process.exit(1);
});
