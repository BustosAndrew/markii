import {
  getMe,
  getProduct,
  getTaxSettings,
  getVariantMatrix,
  listCategories,
  listDigitalAssets,
  listMembershipTiers,
  listProducts,
  listSites,
} from "@/lib/api/server";
import { firstParam, loadOrError } from "@/lib/api/load";
import { canEditCatalog } from "@/lib/api/org";
import { FetchError } from "@/components/dashboard/fetch-error";
import { CopyNotice } from "@/components/dashboard/copy-notice";
import { ProductDeliveryPanel } from "@/components/dashboard/product-delivery-panel";
import { ProductForm } from "@/components/dashboard/product-form";
import { VariantEditor } from "@/components/dashboard/variant-editor";
import { PageHeader } from "@/components/ui/page-header";
import { LocalDate } from "@/components/ui/local-date";
import type { Product } from "@/lib/api/types";

const IMPORT_SOURCE_LABEL: Record<NonNullable<Product["importSource"]>, string> = {
  shopify: "Shopify",
  woocommerce: "WooCommerce",
  csv: "a CSV file",
  scrape: "a product page",
};

/** "Imported from Shopify on 10/23/2026 · view original" — nothing for a product made in Markii. */
function ImportProvenance({ product }: { product: Product }) {
  if (!product.importSource) return null;
  return (
    <p className="mb-4 text-sm text-muted">
      Imported from {IMPORT_SOURCE_LABEL[product.importSource]}
      {product.importedAt ? (
        <>
          {" "}
          on <LocalDate value={product.importedAt} short />
        </>
      ) : null}
      {product.importSourceUrl ? (
        <>
          {" · "}
          <a
            href={product.importSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            view original
          </a>
        </>
      ) : null}
    </p>
  );
}

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const siteIdRaw = firstParam(sp.siteId);
  const siteId = siteIdRaw ? Number(siteIdRaw) : undefined;

  const [productResult, sitesResult, categoriesResult, meResult, tiersResult] = await Promise.all([
    loadOrError(() =>
      getProduct(slug, Number.isFinite(siteId) ? { siteId } : undefined),
    ),
    loadOrError(() => listSites({ limit: 100, sort: "name" })),
    loadOrError(() => listCategories({ limit: 100 })),
    loadOrError(() => getMe()),
    loadOrError(() => listMembershipTiers()),
  ]);

  if (productResult.error || !productResult.data) {
    return (
      <div>
        <PageHeader title="Product" description={slug} />
        <FetchError title="Product not found" message={productResult.error ?? "Not found"} />
      </div>
    );
  }

  const product = productResult.data;
  const sites = sitesResult.data?.items ?? [];
  const [matrixResult, assetsResult, catalogResult, ...taxResults] = await Promise.all([
    loadOrError(() => getVariantMatrix(slug, { siteId: product.siteId })),
    loadOrError(() => listDigitalAssets({ siteId: product.siteId, limit: 100 })),
    loadOrError(() => listProducts({ siteId: product.siteId, limit: 100 })),
    ...sites.map((site) => loadOrError(() => getTaxSettings(site.id))),
  ]);

  const categories = categoriesResult.data?.items ?? [];
  const currency = product.currency || meResult.data?.org.currency || "USD";
  const canEdit = canEditCatalog(meResult.data);
  const taxProviders: Record<number, "none" | "manual" | "stripe"> = {};
  sites.forEach((site, index) => {
    const provider = taxResults[index]?.data?.provider;
    if (provider) taxProviders[site.id] = provider;
  });

  return (
    <div>
      <PageHeader
        title={product.name}
        description="Edit pricing, inventory, images, availability, memberships, and digital delivery."
      />
      {(sitesResult.error || categoriesResult.error) && (
        <p className="mb-4 text-sm text-muted">
          Some related lists failed to load. You can still edit core fields.
        </p>
      )}
      <ImportProvenance product={product} />
      <CopyNotice copied={firstParam(sp.copied)} enabled={product.enabled} what="product" />
      <ProductForm
        // Losing its last option gives the product a price and stock of its own, which the form must show.
        key={product.stockTrackedBy}
        mode="edit"
        product={product}
        sites={sites}
        categories={categories}
        catalog={catalogResult.data?.items ?? []}
        catalogTruncated={(catalogResult.data?.total ?? 0) > (catalogResult.data?.items.length ?? 0)}
        tiers={(tiersResult.data?.items ?? []).map((tier) => ({
          id: tier.id,
          name: tier.name,
          siteId: tier.siteId,
        }))}
        taxProviders={taxProviders}
        canEdit={canEdit}
      />
      <div className="mt-6">
        <ProductDeliveryPanel
          product={product}
          library={assetsResult.data?.items ?? []}
          variants={matrixResult.data?.variants.map((v) => ({ id: v.id, title: v.title })) ?? []}
          canEdit={canEdit}
        />
        {assetsResult.error ? (
          <p className="mt-2 text-sm text-muted">
            Delivery library could not be loaded: {assetsResult.error}
          </p>
        ) : null}
      </div>
      <div className="mt-6">
        {matrixResult.data ? (
          <VariantEditor
            key={product.id}
            productId={product.id}
            siteId={product.siteId}
            currency={currency}
            matrix={matrixResult.data}
            canEdit={canEdit}
            renewing={product.grantsRenewalInterval !== "none"}
          />
        ) : (
          <FetchError
            title="Variants unavailable"
            message={matrixResult.error ?? "The variant matrix could not be loaded."}
          />
        )}
      </div>
    </div>
  );
}
