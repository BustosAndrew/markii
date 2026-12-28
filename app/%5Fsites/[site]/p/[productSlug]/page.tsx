import type { Metadata } from "next";
import { and, asc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { redirectOrNotFound } from "@/lib/storefront/redirects";
import { productBySlug, productsById } from "@/lib/storefront/catalogue";
import { AddToCart } from "@/components/storefront/add-to-cart";
import { addToCartLabels } from "@/components/storefront/island-labels";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { logTraffic } from "@/lib/agents";
import { variantStockJson } from "@/lib/commerce/live-stock";
import { levelsForVariants } from "@/lib/commerce/queries";
import { membershipGateFor } from "@/lib/commerce/memberships";
import { db, productOptions, variants } from "@/lib/db";
import { bundleFromDb, formatPriceRange, productJsonLd } from "@/lib/generators";
import { x402SettlesCurrency } from "@/lib/x402";
import { regularPriceOf } from "@markii/renderer/money";
import { productView } from "@markii/renderer/views";
import { stockLine } from "@markii/renderer/stock";
import { contentLanguage, documentFor, loadSite, storefrontHalted } from "@/lib/storefront";
import { addOnsFor } from "@/lib/storefront/add-ons";
import { RequiredAddOns, type RequiredAddOn } from "@markii/renderer/add-ons";
import { translateOptions } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import { StorefrontBuilderPage } from "@/components/storefront/builder-page";
import { fill, fillNodes } from "@markii/renderer/i18n";
import { offered } from "@/lib/commerce/offered";
import { publicGtin } from "@/lib/gtin";

type Props = {
  params: Promise<{ site: string; productSlug: string }>;
  searchParams: Promise<{ variant?: string | string[] }>;
};

function stripHtml(html: string | null | undefined) {
  return (html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site: siteSlug, productSlug } = await params;
  const data = await loadSite(siteSlug);
  const product = data && (await productBySlug(data, productSlug));
  if (!data || !product) return {};
  return {
    title: `${product.name} — ${data.site.name}`,
    description: stripHtml(product.description).slice(0, 160) || undefined,
    // One page however it was linked to: `?variant=` only chooses an option on it.
    alternates: { canonical: `${data.baseUrl}/p/${product.slug}` },
    robots: data.site.indexed ? undefined : { index: false },
    other: data.site.googleSiteVerification
      ? { "google-site-verification": data.site.googleSiteVerification }
      : undefined,
  };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const { site: siteSlug, productSlug } = await params;
  const data = await loadSite(siteSlug);
  if (!data) notFound();
  const { site, cats, baseUrl } = data;
  if (storefrontHalted(data)) notFound();
  const dbProduct = await productBySlug(data, productSlug);
  // A product that is gone (or renamed) may have a redirect waiting — only now, never ahead of a live one.
  if (!dbProduct) return redirectOrNotFound(data, `/p/${productSlug}`);
  const product = bundleFromDb(site, cats, [dbProduct]).products[0];

  await logTraffic({
    siteId: site.id,
    path: `/p/${productSlug}`,
    userAgent: (await headers()).get("user-agent"),
    productId: dbProduct.id,
  });

  const category =
    dbProduct.categoryId != null
      ? cats.find((c) => c.id === dbProduct.categoryId)
      : undefined;
  const suggested = await productsById(data, dbProduct.suggestedProductIds);
  const themeId = site.themeId ?? "studio";
  const description = stripHtml(product.description);

  const options = await db
    .select()
    .from(productOptions)
    .where(eq(productOptions.productId, dbProduct.id))
    .orderBy(asc(productOptions.position));
  const variantRows = await db
    .select()
    .from(variants)
    .where(and(eq(variants.productId, dbProduct.id), offered))
    // Position, then id — the same order the agent checkout and the read API list them in.
    .orderBy(asc(variants.position), asc(variants.id));
  // Where a shopping site's listing of one size lands (D163). One no longer sold is ignored.
  const asked = Number((await searchParams).variant);
  const chosenVariantId = variantRows.some((v) => v.id === asked) ? asked : null;
  const levels = await levelsForVariants(variantRows.map((v) => v.id));
  const availableOf = (id: number) => (levels.get(id) ?? []).reduce((sum, row) => sum + row.available, 0);
  /**
   * The cart adds these to every line of this product, so the page says so
   * beside the button, and the JSON-LD prices them in — without them both
   * quoted less than checkout charges. Named in the shopper's language.
   */
  const addOnNames = contentLanguage(data) ? await productsById(data, dbProduct.addOns.map((a) => a.productId)) : undefined;
  const addOns = await addOnsFor(site.id, dbProduct, addOnNames, contentLanguage(data));
  const requiredAddOns: RequiredAddOn[] = addOns.required.map((a) => ({
    productId: a.productId,
    name: a.name,
    priceMinor: a.priceMinor,
    priceMaxMinor: a.priceMaxMinor,
    href: `${baseUrl}/p/${a.slug}`,
  }));
  /** Ticked in the island, sent as `addOnIds`; the JSON-LD lists them as `addOn` offers. */
  const optionalAddOns = addOns.optional.map((a) => ({
    productId: a.productId,
    name: a.name,
    priceMinor: a.priceMinor,
    ...(a.variants ? { variants: a.variants } : {}),
  }));
  /** Required ones a shopper must pick an option of. */
  const requiredChoices = addOns.required.flatMap((a) =>
    a.variants ? [{ productId: a.productId, name: a.name, variants: a.variants }] : [],
  );
  // Each variant at its own price — what the cart and the agent checkout charge.
  const jsonLd = productJsonLd(
    { site },
    { ...product, chosenVariantId, ...(addOns.blocked ? { inStock: false } : {}) },
    baseUrl,
    variantRows.map((v) => ({
      id: v.id,
      title: v.title,
      sku: v.sku,
      gtin: publicGtin(v.barcode),
      priceMinor: v.priceMinor,
      available: availableOf(v.id),
      continueSelling: v.inventoryPolicy === "continue",
      ...(addOns.blocked ? { inStock: false } : {}),
    })),
    requiredAddOns,
    optionalAddOns,
  );

  const gate = dbProduct.requiresTierId
    ? await membershipGateFor(site.id, dbProduct.requiresTierId)
    : null;
  const locked = gate !== null && !gate.unlocked;

  // Option names and values in the shopper's language — for display only: the
  // picker still matches variants on the original values (`add-to-cart.tsx`).
  const language = contentLanguage(data);
  const optionTranslations = language ? (await translationsFor(site.id, language, "product")).get(dbProduct.id) : undefined;
  const shownOptions = translateOptions(
    options.map((o) => ({ name: o.name, position: o.position, values: o.values })),
    optionTranslations,
  );

  const addToCart = {
    productId: dbProduct.id,
    currency: product.currency,
    basePriceMinor: product.priceCents,
    // Shown as a range until a variant is chosen, as the page's heading shows it.
    basePriceMaxMinor: product.priceMaxCents ?? null,
    baseCompareAtMinor: regularPriceOf(dbProduct.priceCents, dbProduct.compareAtMinor),
    initialVariantId: chosenVariantId,
    cartHref: `${baseUrl}/cart`,
    locked,
    blocked: addOns.blocked ? data.labels.product.addOnCurrency : null,
    // Only what the island reads — its props are serialised into the page.
    labels: addToCartLabels(data.labels.product),
    locale: data.locale,
    optionalAddOns,
    requiredAddOns: requiredChoices,
    options: shownOptions,
    variants: variantRows.map((v) => ({
      id: v.id,
      title: v.title,
      optionValues: v.optionValues,
      priceMinor: v.priceMinor,
      compareAtMinor: regularPriceOf(v.priceMinor, v.compareAtMinor),
      // Island props are readable in the page source, so a private count is not among them.
      ...variantStockJson(dbProduct, v, availableOf(v.id)),
    })),
  };
  /**
   * Not offered for a members-only product or a recurring membership: the
   * agent checkout has no signed-in shopper to check a membership against or
   * renew one for, and refuses both. With several variants the example names
   * the first, since the checkout refuses to guess which one an agent meant.
   */
  const agentCheckout =
    !addOns.blocked &&
    !dbProduct.requiresTierId &&
    dbProduct.grantsRenewalInterval === "none" &&
    site.agentDiscovery &&
    site.purchasesEnabled &&
    site.paymentProviders?.x402 &&
    x402SettlesCurrency(product.currency)
      ? `POST ${baseUrl}/api/checkout\n{"productSlug": "${product.slug}", ${
          variantRows.length > 1 ? `"variantId": ${variantRows[0].id}, ` : ""
        }${
          requiredChoices.length
            ? `"addOnVariantIds": [${requiredChoices.map((a) => (a.variants.find((v) => v.sellable) ?? a.variants[0]).id).join(", ")}], `
            : ""
        }"quantity": 1}`
      : null;
  const productLd = (
    <script
      id="product-jsonld"
      type="application/ld+json"
      // Trusted server-built JSON-LD from our own catalog fields (not merchant HTML).
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  );

  /**
   * A published product template wins (M4). The Product JSON-LD stays the
   * route's, not a block's, so no design can remove what buying agents read.
   */
  const template = await documentFor(data, "template", "product");
  if (template) {
    return (
      <StorefrontBuilderPage
        data={data}
        tree={template.tree}
        documentId={template.id}
        before={productLd}
        scope={{ product: productView(dbProduct, { baseUrl, categories: cats, locale: data.locale, labels: data.labels.product }) }}
        extra={{
          product: {
            record: dbProduct,
            purchase: {
              // The island is rendered here, on Markii's side: the drawing code never imports the cart (D53).
              buy: <AddToCart {...addToCart} />,
              gate: gate ? { tierName: gate.tierName, unlocked: gate.unlocked } : null,
              agentCheckout: agentCheckout ? { request: agentCheckout, agentMdHref: `${baseUrl}/agent.md` } : null,
              requiredAddOns,
            },
          },
        }}
      />
    );
  }

  return (
    <ThemeRoot themeId={themeId} theme={data.theme} preview={data.preview} lang={data.lang}>
      {productLd}
      <StoreTop data={data} />
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${baseUrl}/`}>{site.name}</a>
          {category ? (
            <>
              {" / "}
              <a href={`${baseUrl}/c/${category.slug}`}>{category.name}</a>
            </>
          ) : null}
        </p>
        <div className="sf-product">
          <div className="sf-product-media">
            {product.images.map((src, i) => (
              // The first photo is this page's LCP: fetched at once, not after layout (`docs/BUILDER.md` §13).
              // eslint-disable-next-line @next/next/no-img-element
              <img key={src} src={src} alt={product.name} {...(i === 0 ? { loading: "eager", fetchPriority: "high" } : { loading: "lazy" })} />
            ))}
          </div>
          <div className="sf-product-body">
            <h1 className="sf-title">{product.name}</h1>
            <p>
              <strong className="sf-price">
                {formatPriceRange(product.priceCents, product.priceMaxCents, product.currency, data.locale)}
              </strong>
              <span className="sf-muted">
                {stockLine(product, data.labels.product) ? ` — ${stockLine(product, data.labels.product)}` : ""}
                {product.sku ? ` — SKU ${product.sku}` : ""}
              </span>
            </p>
            {description ? <p>{description}</p> : null}

            {gate ? (
              <p className={locked ? "sf-gate sf-gate-locked" : "sf-gate"}>
                {locked ? (
                  <>
                    <strong>{data.labels.members.membersOnlyLead}</strong>{" "}
                    {fillNodes(data.labels.product.lockedForTier, {
                      tier: gate.tierName,
                      link: <a href={`${baseUrl}/account`}>{data.labels.members.signInOrCreate}</a>,
                    })}
                  </>
                ) : (
                  <>
                    <strong>{fill(data.labels.product.includedWithTier, { tier: gate.tierName })}</strong>
                  </>
                )}
              </p>
            ) : null}

            <RequiredAddOns addOns={requiredAddOns} currency={product.currency} locale={data.locale} labels={data.labels.product} />
            <AddToCart {...addToCart} />

            {agentCheckout ? (
              <>
                <h2>{data.labels.product.buyViaAgent}</h2>
                <pre className="sf-buy">{agentCheckout}</pre>
                <p className="sf-muted">
                  {fillNodes(data.labels.product.paymentProtocol, { link: <a href={`${baseUrl}/agent.md`}>agent.md</a> })}
                </p>
              </>
            ) : null}
          </div>
        </div>
        {suggested.length > 0 ? (
          <>
            <h2>{data.labels.product.related}</h2>
            <ul className="sf-list">
              {suggested.map((p) => (
                <li key={p.id}>
                  <a href={`${baseUrl}/p/${p.slug}`}>{p.name}</a>
                  <span className="sf-price">
                    {formatPriceRange(p.priceCents, p.priceMaxCents, p.currency, data.locale)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </main>
      <StoreFooter data={data} />
    </ThemeRoot>
  );
}
