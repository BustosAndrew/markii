import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { productsFrom } from "@markii/renderer/catalog";
import { DEFAULT_TEMPLATE_TREES } from "@markii/renderer/presets";
import { productStructuredData } from "@markii/renderer/structured-data";
import { plainText, productView } from "@markii/renderer/views";
import { BuyForm } from "../../../../components/buy-form";
import { labelsOf, localeOf } from "../../../../lib/language";
import { getProduct, getProducts, getStore, memberTierIds, siteBase, toRenderProduct } from "../../../../lib/markii";
import { documentOf, JsonLd, StorePage } from "../../../../lib/page";

type Props = { params: Promise<{ lang: string; slug: string }>; searchParams: Promise<{ cart_error?: string; variant?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, slug } = await params;
  const [store, product] = await Promise.all([getStore(lang), getProduct(lang, slug)]);
  if (!store || !product) return {};
  return { title: `${product.name} — ${store.store.name}`, description: plainText(product.description).slice(0, 160) || undefined };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const { lang, slug } = await params;
  const [store, product] = await Promise.all([getStore(lang), getProduct(lang, slug)]);
  if (!store || !product) notFound();

  const record = toRenderProduct(product);
  const baseUrl = siteBase(lang);
  const labels = labelsOf(store.store);
  const tiers = product.requiresTier ? await memberTierIds() : new Set<number>();
  const gate = product.requiresTier ? { tierName: product.requiresTier.name, unlocked: tiers.has(product.requiresTier.id) } : null;
  const { cart_error: error, variant } = await searchParams;
  // Where a shopping site's listing of one size lands. One no longer sold is ignored.
  const chosenVariantId = product.variants.find((v) => String(v.id) === variant)?.id ?? null;
  // The cart adds these to every unit, so the page shows them and the JSON-LD prices them in.
  const requiredAddOns = (product.requiredAddOns ?? []).map((a) => ({ ...a, href: `${baseUrl}/p/${a.slug}` }));

  // The related products came with this one, so drawing them asks Markii for nothing more.
  const related = product.relatedProducts && productsFrom(product.relatedProducts.map(toRenderProduct));

  return (
    <StorePage
      store={store}
      lang={lang}
      path={`/p/${product.slug}`}
      tree={documentOf(store, "template", "product") ?? DEFAULT_TEMPLATE_TREES.product()}
      // The Product JSON-LD is the route's, as on Markii — no design can remove what buying agents read.
      // Variants carry the prices checkout charges, so they are offered at those.
      before={<JsonLd data={productStructuredData({ ...record, chosenVariantId, variants: product.variants.map((v) => ({ ...v, continueSelling: v.continueSelling ?? false })), requiredAddOns, optionalAddOns: product.optionalAddOns ?? [] }, store.store.name, baseUrl)} />}
      scope={{
        product: productView(record, { baseUrl, categories: store.categories, locale: localeOf(store.store), labels: labels.product }),
      }}
      extra={{
        productsOf: async (which) => (which.ids && related ? related(which) : (await getProducts(lang, which)).items),
        product: {
          record,
          purchase: {
            buy: <BuyForm product={product} chosenVariantId={chosenVariantId} lang={lang} labels={labels} locked={gate !== null && !gate.unlocked} error={error} locale={localeOf(store.store)} />,
            gate,
            agentCheckout: null,
            requiredAddOns,
          },
        },
      }}
    />
  );
}
