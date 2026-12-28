import type { Product as SchemaProduct, WithContext } from "schema-dts";
import { slugify, tenantBaseUrl } from "@/lib/api";
import { productStructuredData, type OfferVariant } from "@markii/renderer/structured-data";
import { formatPrice, formatPriceRange } from "@markii/renderer/format";
import { labelsFor } from "@markii/renderer/i18n";
import { publicStock, stockLine, type StockFacts } from "@markii/renderer/stock";
import type { Category, Collection, Product, Site } from "@/lib/db";
import { getTheme, themeDocumentStylesheet } from "@markii/renderer/themes";
import { languagePath } from "@markii/renderer/languages";

/**
 * A site + catalog snapshot every generator works from. Built either from the DB
 * (saved sites) or from the create-site wizard's draft payload (unsaved).
 */
export type ThemeId = "studio" | "atlas" | "noir" | "bloom";

export type Bundle = {
  site: {
    name: string;
    slug: string;
    description?: string | null;
    indexed?: boolean;
    themeId?: ThemeId;
    googleSiteVerification?: string | null;
  };
  categories: {
    name: string;
    slug: string;
    parentSlug?: string | null;
    description?: string | null;
  }[];
  /**
   * Published merchandising collections (§18.2). Optional because the
   * create-site wizard's preview has none yet; a storefront always supplies
   * the list, empty or not.
   */
  collections?: {
    title: string;
    handle: string;
    description?: string | null;
  }[];
  products: {
    name: string;
    slug: string;
    /** With variants, the cheapest variant's price (`lib/commerce/live-stock.ts`). */
    priceCents: number;
    /** The dearest variant's price when they differ; listings show the range. */
    priceMaxCents?: number | null;
    currency: string;
    description?: string | null;
    categorySlug?: string | null;
    sku?: string | null;
    brand?: string | null;
    gtin?: string | null;
    condition?: "new" | "refurbished" | "used";
    stock: number;
    /** Sold past zero — buyable at any stock (`@markii/renderer/stock`). */
    continueSelling?: boolean;
    /** The merchant's two choices about stock (D61). Absent: counted, and shown. */
    trackStock?: boolean;
    showStock?: boolean;
    /** False: it cannot be bought now, whatever its stock (an add-on in another currency, D128). */
    inStock?: boolean;
    images: string[];
  }[];
};

export function bundleFromDb(
  site: Site,
  cats: Category[],
  prods: (Omit<Product, "searchVector"> & { continueSelling?: boolean; priceMaxCents?: number | null })[],
  /** Published collections only — the caller applies that filter (`lib/storefront/collections.ts`). */
  colls: Collection[] = [],
): Bundle {
  const catById = new Map(cats.map((c) => [c.id, c]));
  return {
    site: {
      name: site.name,
      slug: site.slug,
      indexed: site.indexed,
      themeId: (site.themeId as ThemeId | undefined) ?? "studio",
      googleSiteVerification: site.googleSiteVerification,
    },
    categories: cats
      .filter((c) => c.enabled)
      .map((c) => ({
        name: c.name,
        slug: c.slug,
        parentSlug: c.parentId != null ? (catById.get(c.parentId)?.slug ?? null) : null,
        description: c.description,
      })),
    collections: colls.map((c) => ({
      title: c.title,
      handle: c.handle,
      description: c.description,
    })),
    products: prods
      .filter((p) => p.enabled)
      .map((p) => ({
        name: p.name,
        slug: p.slug,
        priceCents: p.priceCents,
        priceMaxCents: p.priceMaxCents ?? null,
        currency: p.currency,
        description: p.description,
        categorySlug: p.categoryId != null ? (catById.get(p.categoryId)?.slug ?? null) : null,
        sku: p.sku,
        brand: p.brand,
        gtin: p.gtin,
        condition: p.condition,
        stock: p.stock,
        continueSelling: p.continueSelling ?? false,
        trackStock: p.trackStock,
        showStock: p.showStock,
        images: p.images,
      })),
  };
}

/**
 * A legacy `priceCents` amount for storefront text. `priceCents` is the
 * currency's own minor unit — that is how checkout has always charged it — so
 * the decimal places come from the currency (¥1500 is `1500 JPY`, not
 * `15.00 JPY`). Until 2026-10-29 this divided by 100 for every currency and a
 * yen product showed one price while charging 100× another (D49).
 */
/** One definition, kept with the builder's drawing code (D53) so every surface shows the same price. */
export { formatPrice, formatPriceRange };

/** The English stock line, as the storefront words it. Empty when there is nothing to say (`@markii/renderer/stock`). */
const stockText = (p: StockFacts) => stockLine(p, labelsFor(undefined).product);

/** `agent.md`'s: a number where there is one to publish. */
function agentStock(p: Bundle["products"][number]): string {
  if (p.trackStock === false) return " — always available";
  const count = publicStock(p);
  return ` — ${count == null ? "in stock" : `stock ${count}`}${p.continueSelling ? " (orders accepted past zero)" : ""}`;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const strip = (s: string | null | undefined) =>
  (s ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

// ---------- llms.txt ----------

export type AgentDiscoveryOpts = {
  payTo?: string | null;
  /** Which purchase rails this store actually offers. */
  rails?: { x402?: boolean; stripe?: boolean; agentCheckout?: boolean };
  purchasesEnabled?: boolean;
  /**
   * The store's own published pages, home excluded (M5) — about, shipping,
   * returns. Listed in `llms.txt`, and their full text is `llms-full.txt`.
   * Pages marked noindex are left out by the caller.
   */
  pages?: DiscoveryPage[];
  /**
   * The store's latest live blog posts, newest first (noindex ones left out by
   * the caller) — `llms.txt` lists them under "Blog" beside the feed's address.
   */
  posts?: DiscoveryPage[];
};

export type DiscoveryPage = { title: string; path: string; description?: string };

function discoveryBlurb(opts: AgentDiscoveryOpts): string {
  const rails: string[] = [];
  if (opts.rails?.x402) rails.push("x402 (USDC)");
  if (opts.rails?.stripe) rails.push("card via Stripe");
  if (rails.length === 0) {
    return "Every product page is plain HTML with Schema.org JSON-LD for agents and crawlers.";
  }
  return `Every product page is plain HTML with Schema.org JSON-LD. Purchases settle over ${rails.join(" or ")}.`;
}

export function generateLlmsTxt(
  bundle: Bundle,
  baseUrl: string,
  opts: AgentDiscoveryOpts = {},
): string {
  const { site, products, categories } = bundle;
  const lines: string[] = [
    `# ${site.name}`,
    "",
    site.description?.trim() || `${site.name} is an agent-readable store. ${discoveryBlurb(opts)}`,
    "",
    `- Store: ${baseUrl}/`,
    `- Agent protocol: ${baseUrl}/agent.md`,
    `- Sitemap: ${baseUrl}/sitemap.xml`,
    `- Search API: GET ${baseUrl}/api/search?q={query}`,
  ];
  if (opts.purchasesEnabled !== false && opts.rails?.x402) {
    lines.push(`- Checkout API: POST ${baseUrl}/api/checkout`);
  }
  if (opts.purchasesEnabled !== false && opts.rails?.stripe) {
    lines.push(`- Pay by card: fill a cart with POST ${baseUrl}/api/cart, then open its checkout page — steps in agent.md`);
  }
  if (opts.pages?.length || opts.posts?.length) {
    lines.push(`- Full text of the store's pages${opts.posts?.length ? " and latest posts" : ""}: ${baseUrl}/llms-full.txt`);
  }
  if (opts.posts?.length) {
    lines.push(`- Blog: ${baseUrl}/blog (RSS: ${baseUrl}/blog/feed.xml)`);
  }
  lines.push("");
  if (opts.pages?.length) {
    lines.push("## Pages", "");
    for (const p of opts.pages) {
      lines.push(`- [${p.title}](${baseUrl}${p.path})${p.description ? `: ${strip(p.description)}` : ""}`);
    }
    lines.push("");
  }
  if (opts.posts?.length) {
    lines.push("## Blog", "");
    for (const p of opts.posts) {
      lines.push(`- [${p.title}](${baseUrl}${p.path})${p.description ? `: ${strip(p.description)}` : ""}`);
    }
    lines.push("");
  }
  if (categories.length) {
    lines.push("## Categories", "");
    for (const c of categories) {
      lines.push(`- [${c.name}](${baseUrl}/c/${c.slug})${c.description ? `: ${strip(c.description)}` : ""}`);
    }
    lines.push("");
  }
  if (bundle.collections?.length) {
    lines.push("## Collections", "");
    for (const c of bundle.collections) {
      lines.push(
        `- [${c.title}](${baseUrl}/collections/${c.handle})${c.description ? `: ${strip(c.description)}` : ""}`,
      );
    }
    lines.push("");
  }
  lines.push("## Products", "");
  for (const p of products) {
    const desc = strip(p.description).slice(0, 160);
    lines.push(
      `- [${p.name}](${baseUrl}/p/${p.slug}) — ${formatPriceRange(p.priceCents, p.priceMaxCents, p.currency)}${
        stockText(p) ? ` (${stockText(p).toLowerCase()})` : ""
      }${desc ? ` — ${desc}` : ""}`,
    );
  }
  return lines.join("\n") + "\n";
}

// ---------- agent.md ----------

export function generateAgentMd(
  bundle: Bundle,
  baseUrl: string,
  opts: AgentDiscoveryOpts = {},
): string {
  const { site, products } = bundle;
  const x402On = opts.purchasesEnabled !== false && opts.rails?.x402;
  const cardOn = opts.purchasesEnabled !== false && opts.rails?.stripe;
  /**
   * Card, in the store's own currency (D57). The cart and its checkout page are
   * the ones a shopper uses, so tax, shipping and stock are decided in one place.
   */
  const cardSection = cardOn
    ? `## Purchase by card

1. \`GET ${baseUrl}/api/products/{slug}\` for the product's \`id\` and each variant's \`id\`, price and stock.
2. \`POST ${baseUrl}/api/cart\` with JSON body \`{ "productId": 12, "variantId": 123, "quantity": 1 }\`.
   \`variantId\` is needed when the product has variants. The answer is the cart: its \`token\`,
   lines and totals. Add more with \`PATCH ${baseUrl}/api/cart/{token}\` and
   \`{ "add": { "productId": 13, "quantity": 1 } }\`.
3. The checkout page for that cart is \`${baseUrl}/cart?recover={token}\`. It takes the email and
   shipping address, then shows the final total with tax and shipping. The link opens the cart for
   anyone who has it, so share it only with your customer.
4. ${
        opts.rails?.agentCheckout === false
          ? `Give your customer that link to check the order and pay. **This store asks agents not to
   complete the payment themselves.**`
          : `Either give your customer that link to pay, or, **if they have authorised you to buy for
   them**, complete the checkout page in a browser on their behalf. Confirm the final total is within
   what they agreed to first.`
      }

Card details go only into the payment form on that page. Never send them to this API or put them in a URL.
Prices are charged in the product's own currency.
`
    : "";
  const x402Section = x402On
    ? `## Purchase (x402 / USDC)

1. \`POST ${baseUrl}/api/checkout\` with JSON body \`{ "productSlug": "...", "variantId": 123, "quantity": 1 }\`.
   \`variantId\` is required when a product comes in several variants (sizes, colours) and
   unnecessary otherwise; without it such a product answers \`409\` listing each variant's \`id\`,
   \`title\` and \`priceMinor\`. The ids are also each \`Offer\`'s \`identifier\` in the product
   page's JSON-LD. You pay the chosen variant's own price — the same as a shopper's cart.
   A product's **required add-ons** are always included, as they are in a shopper's cart; the
   \`402\` carries a \`quote\` beside the challenge itemising \`unitPriceMinor\`, \`addOns\` and
   \`totalMinor\`, so read it when the amount differs from the listed price.
   **Optional add-ons** are bought by adding \`"addOnIds": [456]\` to the body — product ids from
   the JSON-LD's \`addOn\` offers (\`itemOffered.productID\`). An id the product does not offer
   answers \`409\` listing the ones it does, before you are asked to pay.
   An add-on that comes in **several options** needs one picked, required or not: send
   \`"addOnVariantIds": [789]\`, which also chooses the add-on. Without it the answer is \`409\`
   listing each option's \`id\`, \`title\` and \`priceMinor\` under \`addOns[].variants\`.
2. Without payment you receive \`402 Payment Required\` with an \`accepts\` array:
   scheme \`exact\`, network \`base-sepolia\`, asset USDC
   (\`0x036CbD53842c5426634e7929541eC2318f3dCF7e\`), \`payTo\` ${opts.payTo ?? "(store wallet)"} and
   \`maxAmountRequired\` in USDC base units (6 decimals).
3. Transfer the exact USDC amount to \`payTo\` on Base Sepolia.
4. Retry the same request with header
   \`X-PAYMENT: base64({"txHash":"0x...","from":"0x..."})\`.
5. On verification you receive \`200\` with a fulfillment receipt and the order id.

USDC is pegged to the US dollar, so x402 takes **USD prices only**; a product priced in another
currency answers \`409\` rather than settle at a rate nobody chose.
`
    : "";
  const purchaseSection =
    [cardSection, x402Section].filter(Boolean).join("\n") ||
    `## Purchase

Agent checkout is not enabled for this store right now. Catalog pages remain readable.
`;

  return `# ${site.name} — agent protocol

This store is machine-readable. ${discoveryBlurb(opts)}

## Discover

- \`GET ${baseUrl}/llms.txt\` — catalog summary
- \`GET ${baseUrl}/sitemap.xml\` — all URLs
- Every product page (\`${baseUrl}/p/{slug}\`) embeds Schema.org Product JSON-LD.${
    opts.pages?.length
      ? `\n- \`GET ${baseUrl}/llms-full.txt\` — the store's own pages (${opts.pages.map((p) => p.title).join(", ")}) as Markdown: policies, shipping, about. Read it before answering a question about them.`
      : ""
  }

## Search

\`GET ${baseUrl}/api/search?q={query}&limit={1..50}\` — full-text search over this store's
products by name, description and SKU, best match first. Use it instead of crawling every
product page. \`q\` accepts quoted phrases and \`-excluded\` words. \`total\` is how many match;
ask for the rest with \`&offset=\`, the number to skip. Answers JSON:

\`\`\`json
{ "query": "...", "limit": 20, "offset": 0, "total": 1, "count": 1,
  "results": [ { "name": "...", "slug": "...", "url": "${baseUrl}/p/{slug}", "sku": null,
                 "description": "...", "priceMinor": 1200, "priceMaxMinor": null, "currency": "USD",
                 "stock": 3, "inStock": true, "continueSelling": false, "trackStock": true, "category": { "name": "...", "slug": "..." },
                 "membersOnly": false } ] }
\`\`\`

\`priceMinor\` is in the currency's minor unit (cents for USD) — for a product with variants, the
cheapest variant's, with \`priceMaxMinor\` the dearest when they differ (null otherwise). Prices
in this document and \`llms.txt\` follow the same rule, shown as a range. \`membersOnly\` products need a
signed-in member of the store, and a recurring membership needs a signed-in customer; ${
    x402On ? "neither can be bought through the x402 checkout, and " : ""
  }your customer can buy both on the store itself. A product with variants is priced per variant — read its product page's
JSON-LD, where each variant is an \`Offer\` at its own price. \`inStock\` says whether a product can be bought;
\`stock\` is null when the store keeps no count of it or does not publish one.

${purchaseSection}
## Catalog

${products
  .map((p) => `- \`${p.slug}\` — ${p.name} — ${formatPriceRange(p.priceCents, p.priceMaxCents, p.currency)}${agentStock(p)}`)
  .join("\n")}
`;
}

// ---------- JSON-LD ----------

export function productJsonLd(
  bundle: { site: { name: string } },
  product: Bundle["products"][number] & { chosenVariantId?: number | null },
  baseUrl: string,
  /** The product's variants in store order — they, not the product, carry the price checkout charges. */
  variants: OfferVariant[] = [],
  /** Charged with every one (`addOnsFor`), so each offer's price includes them. */
  requiredAddOns: NonNullable<Parameters<typeof productStructuredData>[0]["requiredAddOns"]> = [],
  /** On offer beside it, listed as `addOn` offers. */
  optionalAddOns: NonNullable<Parameters<typeof productStructuredData>[0]["optionalAddOns"]> = [],
): WithContext<SchemaProduct> {
  // The renderer's, so an exported store emits the same structured data (D53).
  return productStructuredData({ ...product, variants, requiredAddOns, optionalAddOns }, bundle.site.name, baseUrl) as WithContext<SchemaProduct>;
}

// ---------- sitemap ----------

export type SitemapNode = { title: string; path: string; children?: SitemapNode[] };

export function sitemapTree(bundle: Bundle): { pages: SitemapNode[] } {
  const topCats = bundle.categories.filter((c) => !c.parentSlug);
  const childCats = (parent: string) => bundle.categories.filter((c) => c.parentSlug === parent);
  const productNodes = (categorySlug: string | null) =>
    bundle.products
      .filter((p) => (p.categorySlug ?? null) === categorySlug)
      .map((p) => ({ title: p.name, path: `/p/${p.slug}` }));

  const catNode = (c: Bundle["categories"][number]): SitemapNode => ({
    title: c.name,
    path: `/c/${c.slug}`,
    children: [...childCats(c.slug).map(catNode), ...productNodes(c.slug)],
  });

  return {
    pages: [
      { title: "Home", path: "/" },
      ...topCats.map(catNode),
      ...productNodes(null),
    ],
  };
}

/**
 * The store's own document for `llms-full.txt` (M5, the llms.txt convention's
 * full-text companion): every published page's Markdown under its title and
 * address. Rendered by the caller (`packages/renderer/src/to-markdown.ts`).
 */
export function generateLlmsFullTxt(
  bundle: { site: { name: string } },
  baseUrl: string,
  pages: (DiscoveryPage & { markdown: string })[],
  posts: (DiscoveryPage & { markdown: string; publishedAt: string })[] = [],
): string {
  const out = [
    `# ${bundle.site.name} — pages`,
    "",
    `The full text of ${bundle.site.name}'s own pages, as published. Products are listed in ${baseUrl}/llms.txt and searchable at ${baseUrl}/api/search?q={query}.`,
  ];
  const section = (p: DiscoveryPage & { markdown: string }, dated?: string) => {
    out.push("", `## ${p.title}`, "", `URL: ${baseUrl}${p.path}`);
    if (dated) out.push(`Published: ${dated.slice(0, 10)}`);
    if (p.description) out.push(`Summary: ${strip(p.description)}`);
    if (p.markdown.trim()) out.push("", p.markdown.trim());
  };
  for (const p of pages) section(p);
  if (posts.length > 0) {
    out.push(
      "",
      `# ${bundle.site.name} — blog`,
      "",
      `The latest ${posts.length} post(s), newest first. Every post: ${baseUrl}/blog · RSS: ${baseUrl}/blog/feed.xml`,
    );
    for (const p of posts) section(p, p.publishedAt);
  }
  return out.join("\n") + "\n";
}

/**
 * The home page's `WebSite` JSON-LD with a `SearchAction` — how a crawler or
 * agent learns the store has search and what its URL template is (M5).
 */
export function websiteJsonLd(siteName: string, baseUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteName,
    url: `${baseUrl}/`,
    potentialAction: {
      "@type": "SearchAction",
      target: `${baseUrl}/search?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };
}

/**
 * `languages` (multi-language content): when the store offers two or more,
 * every page is listed once per language, each `<url>` carrying
 * `xhtml:link` alternates for all of them and `x-default` for the store's own
 * — the form search engines read language versions from. URLs are built from
 * `rootUrl`, so `/fr/sitemap.xml` lists the same thing `/sitemap.xml` does.
 */
export type SitemapLanguages = { codes: string[]; defaultLanguage: string; rootUrl: string };

/**
 * How much one sitemap file may hold (D149). Search engines read at most 50,000
 * addresses and 50 MB from one, and Vercel sends no answer over 4.5 MB, which a
 * store in seven languages passes at about 700 products. Well under that, because an
 * exported store puts its own domain in every address, and it may be a longer one.
 */
export const SITEMAP_FILE_LIMITS = { addresses: 50_000, bytes: 3_000_000 };

/** The store's sitemap, in as many files as it takes. Nearly every store needs one. */
export function generateSitemaps(
  bundle: Pick<Bundle, "categories" | "collections"> & { products: { slug: string }[] },
  baseUrl: string,
  pagePaths: string[] = [],
  languages?: SitemapLanguages,
  limits = SITEMAP_FILE_LIMITS,
): string[] {
  const paths = [
    "/",
    // Published builder pages (M5); the home page is the line above.
    ...pagePaths.filter((p) => p !== "/"),
    ...bundle.categories.map((c) => `/c/${c.slug}`),
    ...(bundle.collections ?? []).map((c) => `/collections/${c.handle}`),
    ...bundle.products.map((p) => `/p/${p.slug}`),
  ];
  if (languages && languages.codes.length > 1) {
    const at = (path: string, code: string) => `${languages.rootUrl}${languagePath(path, code, languages.defaultLanguage)}`;
    const entries = paths.flatMap((path) => {
      const links = [
        ...languages.codes.map((c) => `<xhtml:link rel="alternate" hreflang="${c}" href="${escapeHtml(at(path, c))}"/>`),
        `<xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(at(path, languages.defaultLanguage))}"/>`,
      ].join("");
      return languages.codes.map((code) => `  <url><loc>${escapeHtml(at(path, code))}</loc>${links}</url>`);
    });
    return sitemapFiles(entries, ` xmlns:xhtml="http://www.w3.org/1999/xhtml"`, limits);
  }
  const urls = paths.map((p) => (p === "/" ? `${baseUrl}/` : `${baseUrl}${p}`));
  return sitemapFiles(urls.map((u) => `  <url><loc>${escapeHtml(u)}</loc></url>`), "", limits);
}

function sitemapFiles(entries: string[], namespace: string, limits: typeof SITEMAP_FILE_LIMITS): string[] {
  const files: string[][] = [];
  let room = { addresses: 0, bytes: 0 };
  for (const entry of entries) {
    const bytes = Buffer.byteLength(entry) + 1;
    if (files.length === 0 || room.addresses < 1 || room.bytes < bytes) {
      files.push([]);
      room = { ...limits };
    }
    files.at(-1)!.push(entry);
    room = { addresses: room.addresses - 1, bytes: room.bytes - bytes };
  }
  return files.map(
    (lines) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${namespace}>
${lines.join("\n")}
</urlset>
`,
  );
}

/** What `/sitemap.xml` answers with when one file will not do: where the others are. */
export function sitemapIndexXml(addresses: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${addresses.map((a) => `  <sitemap><loc>${escapeHtml(a)}</loc></sitemap>`).join("\n")}
</sitemapindex>
`;
}

// ---------- crawler-friendly HTML (storefront landing / preview) ----------

export function generateStorefrontHtml(bundle: Bundle, baseUrl: string): string {
  const { site, categories, products } = bundle;
  const theme = getTheme(site.themeId);
  const nav = categories
    .filter((c) => !c.parentSlug)
    .map(
      (c) =>
        `<a href="${baseUrl}/c/${escapeHtml(c.slug)}">${escapeHtml(c.name)}</a>`,
    )
    .join("");
  const cards = products
    .map(
      (p) => `<li><a class="sf-card" href="${baseUrl}/p/${escapeHtml(p.slug)}">
${p.images[0] ? `<img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.name)}" loading="lazy">` : ""}
<h2>${escapeHtml(p.name)}</h2>
<p class="sf-price">${formatPriceRange(p.priceCents, p.priceMaxCents, p.currency)}</p>
${stockText(p) ? `<p class="sf-muted">${stockText(p)}</p>` : ""}
</a></li>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(site.name)}</title>
${site.indexed === false ? `<meta name="robots" content="noindex">` : ""}
${site.googleSiteVerification ? `<meta name="google-site-verification" content="${escapeHtml(site.googleSiteVerification)}">` : ""}
<meta name="description" content="${escapeHtml(strip(site.description) || `${site.name} — agent-friendly store`)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${escapeHtml(theme.fontHref)}">
<style>${themeDocumentStylesheet(theme)}</style>
</head>
<body>
<div class="sf-shell" data-theme="${theme.id}">
<header class="sf-header"><div class="sf-header-inner">
<a class="sf-brand" href="${baseUrl}/">${escapeHtml(site.name)}</a>
<nav class="sf-nav">${nav}</nav>
</div></header>
<main class="sf-main">
<header class="sf-hero">
<h1 class="sf-title">${escapeHtml(site.name)}</h1>
<p class="sf-lede">Agent-readable store — see <a href="${baseUrl}/llms.txt">llms.txt</a> and <a href="${baseUrl}/agent.md">agent.md</a>.</p>
</header>
<ul class="sf-grid">
${cards}
</ul>
</main>
</div>
</body>
</html>`;
}

/** Everything the create-site wizard's live preview panes need, in one object. */
export function generatePreview(bundle: Bundle) {
  const slug = bundle.site.slug || slugify(bundle.site.name, "store");
  const withSlug: Bundle = { ...bundle, site: { ...bundle.site, slug } };
  const baseUrl = tenantBaseUrl(slug);
  return {
    html: generateStorefrontHtml(withSlug, baseUrl),
    llmsTxt: generateLlmsTxt(withSlug, baseUrl),
    agentMd: generateAgentMd(withSlug, baseUrl),
    sitemap: sitemapTree(withSlug),
    jsonLd: withSlug.products[0]
      ? productJsonLd(withSlug, withSlug.products[0], baseUrl)
      : null,
  };
}
