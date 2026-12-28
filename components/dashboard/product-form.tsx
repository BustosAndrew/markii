"use client";

import { useRouter } from "next/navigation";
import { startTransition, useMemo, useState } from "react";
import Link from "next/link";
import type { MembershipTier } from "@/lib/api/memberships";
import {
  createProduct,
  deleteProduct,
  duplicateProduct,
  listProducts,
  updateProduct,
} from "@/lib/api/products";
import type { TaxProvider } from "@/lib/api/tax-shipping";
import { decimalMinor, hasNoFractions, parseDecimalToMinor } from "@markii/renderer/money";
import { amountHelp, REGULAR_PRICE_HELP } from "@/lib/amount-help";
import { cleanGtin, GTIN_HELP, isGtin } from "@/lib/gtin";
import { smallPriceNote } from "@/lib/minimum-charge";
import { uploadProductImage } from "@/lib/api/uploads";
import { PHOTO_LIMIT_TEXT } from "@/lib/upload-limits";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError, type Category, type Product, type Site } from "@/lib/api/types";
import { copyQuery } from "@/components/dashboard/copy-notice";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";

type TierOption = Pick<MembershipTier, "id" | "name" | "siteId">;
type CatalogProduct = Pick<
  Product,
  "id" | "name" | "slug" | "siteId" | "enabled" | "currency" | "requiresTierId" | "grantsRenewalInterval" | "stockTrackedBy"
>;
type AddOnDraft = { productId: number; mandatory: boolean };

const MAX_ADD_ONS = 20;

function addOnName(
  addOn: AddOnDraft,
  catalog: CatalogProduct[],
  nested?: Product["addOns"][number]["product"],
): string {
  return nested?.name ?? catalog.find((p) => p.id === addOn.productId)?.name ?? `Product ${addOn.productId}`;
}

export function ProductForm({
  mode,
  product,
  sites,
  categories,
  tiers,
  catalog = [],
  catalogTruncated = false,
  taxProviders = {},
  orgCurrency = "USD",
  canEdit,
}: {
  mode: "create" | "edit";
  product?: Product;
  sites: Site[];
  categories: Category[];
  /** Loaded in the page RSC — never fetch tiers from the browser. */
  tiers: TierOption[];
  /** Other products on the org, for the add-on picker. Loaded on the server. */
  catalog?: CatalogProduct[];
  /** `catalog` is only the first page, so the add-on picker offers a search for the rest. */
  catalogTruncated?: boolean;
  /** Per-storefront tax provider, loaded on the server. Missing keys mean unknown. */
  taxProviders?: Record<number, TaxProvider>;
  /** Org billing currency — new products are priced in this, not hardcoded USD (D50). */
  orgCurrency?: string;
  /** `catalog.write`, and no hold on the account. False shows everything read-only. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [siteId, setSiteId] = useState(String(product?.siteId ?? sites[0]?.id ?? ""));
  const [name, setName] = useState(product?.name ?? "");
  const [slug, setSlug] = useState(product?.slug ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  // Edit keeps the product's currency. Create follows the org — the API default
  // is USD, so omitting this would label a yen price in dollars (D50).
  const currency = (product?.currency ?? orgCurrency).toUpperCase();
  const [price, setPrice] = useState(
    product ? decimalMinor(product.priceCents, currency) : "",
  );
  const smallNote = smallPriceNote(parseDecimalToMinor(price, currency), currency);
  const [regularPrice, setRegularPrice] = useState(
    product?.compareAtMinor != null ? decimalMinor(product.compareAtMinor, currency) : "",
  );
  const [sku, setSku] = useState(product?.sku ?? "");
  const [brand, setBrand] = useState(product?.brand ?? "");
  const [gtin, setGtin] = useState(product?.gtin ?? "");
  const [condition, setCondition] = useState<Product["condition"]>(product?.condition ?? "new");
  /** Null until typed in: a sale while the page is open must not be undone by saving something else (D157). */
  const [stockEdit, setStockEdit] = useState<{ value: string; was: number } | null>(null);
  const stock = stockEdit?.value ?? String(product?.stock ?? 0);
  // Once there are variants, stock is theirs (the ledger); the product's own field moves nothing.
  const stockByVariant = product?.stockTrackedBy === "variants"; // So is whether it is taxed.
  const [categoryId, setCategoryId] = useState(
    product?.categoryId != null ? String(product.categoryId) : "",
  );
  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [imageUrl, setImageUrl] = useState("");
  const [enabled, setEnabled] = useState(product?.enabled ?? true);
  const [taxable, setTaxable] = useState(product?.taxable ?? true);
  /** "" while nobody has said (D88): required on a new product, and left alone on one already selling. */
  const [deliveryChoice, setDeliveryChoice] = useState<"" | "ships" | "none">(
    product?.requiresShipping == null ? "" : product.requiresShipping ? "ships" : "none",
  );
  const [weight, setWeight] = useState(product?.weightGrams != null ? String(product.weightGrams) : "");
  const [requiresTierId, setRequiresTierId] = useState(
    product?.requiresTierId != null ? String(product.requiresTierId) : "",
  );
  const [grantsTierId, setGrantsTierId] = useState(
    product?.grantsTierId != null ? String(product.grantsTierId) : "",
  );
  const [grantsDurationDays, setGrantsDurationDays] = useState(
    product?.grantsDurationDays != null ? String(product.grantsDurationDays) : "",
  );
  const [grantsRenewalInterval, setGrantsRenewalInterval] = useState<
    Product["grantsRenewalInterval"]
  >(product?.grantsRenewalInterval ?? "none");
  const [redirectOldLink, setRedirectOldLink] = useState(true);
  const [addOns, setAddOns] = useState<AddOnDraft[]>(
    () => product?.addOns.map((a) => ({ productId: a.productId, mandatory: a.mandatory })) ?? [],
  );
  const [addOnToAdd, setAddOnToAdd] = useState("");
  /** Products the add-on search has turned up, kept so a chosen one keeps its name and notes. */
  const [found, setFound] = useState<CatalogProduct[]>([]);
  const [addOnSearch, setAddOnSearch] = useState("");
  const [addOnMatches, setAddOnMatches] = useState<{ siteId: string; q: string; ids: number[]; total: number } | null>(null);
  const [addOnSearchError, setAddOnSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const siteSlug = product ? sites.find((s) => s.id === product.siteId)?.slug : undefined;
  const slugChanged = mode === "edit" && Boolean(product) && slug.trim() !== (product?.slug ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const siteCategories = useMemo(
    () => categories.filter((c) => String(c.siteId) === siteId),
    [categories, siteId],
  );
  const siteTiers = useMemo(
    () => tiers.filter((tier) => String(tier.siteId) === siteId),
    [siteId, tiers],
  );
  const tierIds = useMemo(
    () => new Set(siteTiers.map((tier) => String(tier.id))),
    [siteTiers],
  );
  /** Drop stale selections when the storefront changes — derived, no effect. */
  const effectiveRequiresTierId = tierIds.has(requiresTierId) ? requiresTierId : "";
  const effectiveGrantsTierId = tierIds.has(grantsTierId) ? grantsTierId : "";
  /**
   * Null until the merchant ticks or unticks: a product that becomes a membership
   * stops counting stock unless it has a number, as the server decides it (D61).
   */
  const [trackStockChoice, setTrackStockChoice] = useState<boolean | null>(null);
  const becomesMembership = effectiveGrantsTierId !== "" && product?.grantsTierId == null;
  const trackStock =
    trackStockChoice ??
    (becomesMembership && !stockByVariant && !(Number(stock) > 0) ? false : (product?.trackStock ?? true));
  /** A membership has nothing to send, unless the merchant says it does. */
  const delivery = deliveryChoice || (becomesMembership ? "none" : "");
  const [showStock, setShowStock] = useState(product?.showStock ?? true);
  const effectiveRenewalInterval = effectiveGrantsTierId
    ? grantsRenewalInterval
    : ("none" as const);
  const siteTaxProvider = taxProviders[Number(siteId)];
  const recurringBlockedByManualTax =
    effectiveRenewalInterval !== "none" && siteTaxProvider === "manual" && (taxable || stockByVariant);
  const siteCatalog = useMemo(() => {
    const byId = new Map([...catalog, ...found].map((p) => [p.id, p]));
    return [...byId.values()].filter((p) => String(p.siteId) === siteId && p.id !== product?.id);
  }, [catalog, found, product?.id, siteId]);
  /** A search belongs to the store it was made on. */
  const matches = addOnMatches?.siteId === siteId ? addOnMatches : null;
  const addOnCandidates = useMemo(() => {
    const taken = new Set(addOns.map((a) => a.productId));
    return siteCatalog.filter((p) => !taken.has(p.id) && p.currency === currency && (!matches || matches.ids.includes(p.id)));
  }, [addOns, currency, matches, siteCatalog]);
  const effectiveAddOns = useMemo(() => {
    const sameSite = product != null && String(product.siteId) === siteId;
    return addOns.filter((a) => {
      if (siteCatalog.some((p) => p.id === a.productId)) return true;
      return Boolean(sameSite && product?.addOns.some((x) => x.productId === a.productId));
    });
  }, [addOns, product, siteCatalog, siteId]);

  async function searchAddOns() {
    const q = addOnSearch.trim();
    setAddOnSearchError(null);
    setAddOnToAdd("");
    if (!q) {
      setAddOnMatches(null);
      return;
    }
    setSearching(true);
    try {
      const { items, total } = await listProducts({ siteId: Number(siteId), q, sort: "name", limit: 100 });
      setFound((prev) => [...prev, ...items]);
      setAddOnMatches({ siteId, q, ids: items.map((p) => p.id), total });
    } catch (err) {
      setAddOnSearchError(publicErrorMessage(err, "The search failed. Try again."));
    } finally {
      setSearching(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // `priceCents` is the currency's own minor unit (D49): 19.99 USD is 1999, 1500 JPY is 1500.
    const priceCents = parseDecimalToMinor(price, currency);
    if (!siteId || !name.trim() || priceCents === null) {
      setError(
        `Site, name, and a valid price are required. ${amountHelp(currency)}`,
      );
      return;
    }
    const compareAtMinor = regularPrice.trim() ? parseDecimalToMinor(regularPrice, currency) : null;
    if (!stockByVariant && regularPrice.trim() && (compareAtMinor === null || compareAtMinor <= priceCents)) {
      setError(`${REGULAR_PRICE_HELP} ${amountHelp(currency)}`);
      return;
    }
    const parsedDuration = grantsDurationDays.trim()
      ? Number(grantsDurationDays.trim())
      : null;
    if (
      parsedDuration != null &&
      (!Number.isInteger(parsedDuration) || parsedDuration <= 0 || parsedDuration > 3650)
    ) {
      setError("Grant duration must be between 1 and 3650 days.");
      return;
    }
    if (effectiveRenewalInterval !== "none" && !effectiveGrantsTierId) {
      setError("A renewal interval requires a granting tier.");
      return;
    }

    if (gtin.trim() && !isGtin(cleanGtin(gtin))) {
      setError(GTIN_HELP);
      return;
    }

    const weightGrams = weight.trim() ? Number(weight.trim()) : null;
    if (delivery === "ships" && weightGrams != null && (!Number.isInteger(weightGrams) || weightGrams < 0)) {
      setError("Enter the weight in whole grams, or leave it empty.");
      return;
    }

    setBusy(true);
    try {
      const body = {
        siteId: Number(siteId),
        name: name.trim(),
        slug: slug.trim() || undefined,
        description: description.trim() || null,
        priceCents,
        ...(stockByVariant ? {} : { compareAtMinor }),
        currency,
        sku: sku.trim() || null,
        brand: brand.trim() || null,
        gtin: cleanGtin(gtin) || null,
        condition,
        ...(mode === "create"
          ? { stock: Number(stock) || 0 }
          : !stockByVariant && stockEdit && (Number(stock) || 0) !== stockEdit.was
            ? { stock: Number(stock) || 0, stockWas: stockEdit.was }
            : {}),
        trackStock,
        showStock,
        categoryId: categoryId ? Number(categoryId) : null,
        images,
        enabled,
        taxable: stockByVariant ? undefined : taxable,
        ...(stockByVariant || !delivery
          ? {}
          : { requiresShipping: delivery === "ships", weightGrams: delivery === "ships" ? weightGrams : null }),
        requiresTierId: effectiveRequiresTierId
          ? Number(effectiveRequiresTierId)
          : null,
        grantsTierId: effectiveGrantsTierId ? Number(effectiveGrantsTierId) : null,
        grantsDurationDays:
          effectiveGrantsTierId && effectiveRenewalInterval === "none"
            ? parsedDuration
            : null,
        grantsRenewalInterval: effectiveGrantsTierId
          ? effectiveRenewalInterval
          : "none",
        addOns: effectiveAddOns.map((a) => ({
          productId: a.productId,
          mandatory: a.mandatory,
        })),
      };

      if (mode === "create") {
        const created = await createProduct(body);
        router.push(
          `/dashboard/products/${created.slug}?siteId=${created.siteId}`,
        );
      } else if (product) {
        const updated = await updateProduct(
          product.slug,
          { ...body, redirectOldLink: slugChanged ? redirectOldLink : undefined },
          {
          siteId: product.siteId,
        },
        );
        // Together, so the old number is never shown between the save and the reload.
        startTransition(() => {
          setStockEdit(null);
          if (updated.slug !== product.slug) {
            router.replace(`/dashboard/products/${updated.slug}?siteId=${updated.siteId}`);
          } else {
            router.refresh();
          }
        });
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Save failed.");
      const now = err instanceof ApiClientError ? (err.details as { stock?: unknown } | undefined)?.stock : undefined;
      // They have been told the new number, so saving again is a decision about it.
      if (typeof now === "number") setStockEdit((edit) => edit && { ...edit, was: now });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="max-w-2xl">
      <fieldset disabled={!canEdit} className="min-w-0 space-y-5">
        <div>
          <Label htmlFor="site">Site</Label>
          <Select
            id="site"
            value={siteId}
            onChange={(e) => {
              setSiteId(e.target.value);
              setCategoryId("");
            }}
            required
          >
            <option value="" disabled>
              Select a site
            </option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="slug">Slug</Label>
            <Input
              id="slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="auto from name"
            />
            {slugChanged ? (
              <label className="mt-2 flex items-center gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={redirectOldLink}
                  onChange={(e) => setRedirectOldLink(e.target.checked)}
                />
                Send the old link here
              </label>
            ) : null}
          </div>
        </div>

        <div>
          <Label htmlFor="description">Description</Label>
          <Textarea
            id="description"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className={`grid gap-4 ${stockByVariant ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <div>
            <Label htmlFor="price">Price ({currency})</Label>
            <Input
              id="price"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder={hasNoFractions(currency) ? "1500" : "19.99"}
              required
            />
            {smallNote ? <p className="mt-1.5 text-xs leading-5 text-muted">{smallNote}</p> : null}
            {product &&
            product.grantsRenewalInterval !== "none" &&
            parseDecimalToMinor(price, currency) !== null &&
            parseDecimalToMinor(price, currency) !== product.priceCents ? (
              <p className="mt-1.5 text-xs leading-5 text-muted">
                New members pay the new price. Members who already renew keep the price they joined at.
              </p>
            ) : null}
          </div>
          {stockByVariant ? null : (
            <div>
              <Label htmlFor="regular-price">Regular price ({currency})</Label>
              <Input
                id="regular-price"
                inputMode="decimal"
                value={regularPrice}
                onChange={(e) => setRegularPrice(e.target.value)}
                aria-describedby="regular-price-help"
              />
              <p id="regular-price-help" className="mt-1.5 text-xs leading-5 text-muted">
                Only while it is on sale. Shown crossed out beside the price. Use a price you really charged before.
              </p>
            </div>
          )}
          <div>
            <Label htmlFor="sku">SKU</Label>
            <Input id="sku" value={sku} onChange={(e) => setSku(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="stock">Stock</Label>
            {!trackStock ? (
              <p id="stock" className="py-2 text-sm text-muted">Not counted. Always available.</p>
            ) : stockByVariant && product ? (
              <>
                <Input id="stock" value={String(product.availableStock)} readOnly disabled />
                <p className="mt-1.5 text-xs leading-5 text-muted">
                  Tracked per variant — adjust each variant&apos;s stock below.
                  {product.continueSelling ? " Some variants keep selling at zero." : ""}
                </p>
              </>
            ) : (
              <Input
                id="stock"
                inputMode="numeric"
                value={stock}
                onChange={(e) => setStockEdit({ value: e.target.value, was: stockEdit?.was ?? product?.stock ?? 0 })}
              />
            )}
          </div>
        </div>

        <div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label htmlFor="brand">Brand (optional)</Label>
              <Input id="brand" value={brand} maxLength={70} onChange={(e) => setBrand(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="gtin">Barcode number (optional)</Label>
              <Input id="gtin" inputMode="numeric" value={gtin} onChange={(e) => setGtin(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="condition">Condition</Label>
              <Select id="condition" value={condition} onChange={(e) => setCondition(e.target.value as Product["condition"])}>
                <option value="new">New</option>
                <option value="refurbished">Refurbished</option>
                <option value="used">Used</option>
              </Select>
            </div>
          </div>
          <p className="mt-1.5 text-xs leading-5 text-muted">
            Shopping sites such as Google match products by brand and barcode. If you make it yourself, your store&apos;s name is
            the brand. Leave the barcode empty if there is none, or if each option has its own.
          </p>
        </div>

        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={trackStock}
              disabled={busy}
              onChange={(e) => setTrackStockChoice(e.target.checked)}
              className="size-4 rounded border-border accent-[var(--brand)]"
            />
            Keep count of stock
          </label>
          {trackStock ? (
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={showStock}
                disabled={busy}
                onChange={(e) => setShowStock(e.target.checked)}
                className="size-4 rounded border-border accent-[var(--brand)]"
              />
              Show shoppers how many are left
            </label>
          ) : null}
          <p className="text-xs leading-5 text-muted">
            {trackStock
              ? "The product sells out at zero. Downloads and memberships usually don’t need a count, unless you want to sell a limited number."
              : `The product never sells out, and shoppers see nothing about stock.${stockByVariant ? " Each variant’s stock below is kept but limits nothing." : ""}`}
          </p>
        </div>

        <div>
          <Label htmlFor="category">Category</Label>
          <Select
            id="category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">Uncategorized</option>
            {siteCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>

        {stockByVariant ? (
          <p className="text-xs leading-5 text-muted">Tax, delivery and weight are set per variant, below.</p>
        ) : (
          <div>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={taxable}
                disabled={busy}
                onChange={(e) => setTaxable(e.target.checked)}
                className="size-4 rounded border-border accent-[var(--brand)]"
              />
              Charge tax on this product
            </label>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              Untick it and no tax is charged, with your own rates or Stripe Tax. Options you add later start from this.
            </p>
          </div>
        )}

        {stockByVariant ? null : (
          <div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="delivery">Delivery</Label>
                <Select
                  id="delivery"
                  value={delivery}
                  disabled={busy}
                  required={mode === "create"}
                  onChange={(e) => setDeliveryChoice(e.target.value as typeof deliveryChoice)}
                >
                  {delivery === "" ? <option value="">{mode === "create" ? "Choose…" : "Not chosen yet"}</option> : null}
                  <option value="ships">Shipped to the customer</option>
                  <option value="none">Nothing to ship</option>
                </Select>
              </div>
              {delivery === "ships" ? (
                <div>
                  <Label htmlFor="weight">Weight in grams (optional)</Label>
                  <Input id="weight" inputMode="numeric" value={weight} disabled={busy} onChange={(e) => setWeight(e.target.value)} />
                </div>
              ) : null}
            </div>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              {delivery === "ships"
                ? "Customers give an address and pay a rate from your shipping settings. They cannot buy it where you have no rate."
                : delivery === "none"
                  ? "For a download, service or membership. Customers pay no delivery."
                  : "Until you choose, it sells with no delivery charge and an address is optional."}
            </p>
          </div>
        )}

        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
          <div>
            <h2 className="text-base font-medium text-foreground">Membership access</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              A product can require a tier to buy it, grant a tier after purchase, or do both.
            </p>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="requires-tier">Requires tier</Label>
              <Select
                id="requires-tier"
                value={effectiveRequiresTierId}
                disabled={busy}
                onChange={(e) => setRequiresTierId(e.target.value)}
              >
                <option value="">No membership gate</option>
                {siteTiers.map((tier) => (
                  <option key={tier.id} value={tier.id}>
                    {tier.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="grants-tier">Grants tier</Label>
              <Select
                id="grants-tier"
                value={effectiveGrantsTierId}
                disabled={busy}
                onChange={(e) => {
                  const nextTierId = e.target.value;
                  setGrantsTierId(nextTierId);
                  if (!nextTierId) setGrantsRenewalInterval("none");
                }}
              >
                <option value="">Does not grant membership</option>
                {siteTiers.map((tier) => (
                  <option key={tier.id} value={tier.id}>
                    {tier.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="grants-renewal">Renewal interval</Label>
              <Select
                id="grants-renewal"
                value={effectiveRenewalInterval}
                disabled={busy || !effectiveGrantsTierId}
                onChange={(e) =>
                  setGrantsRenewalInterval(
                    e.target.value as Product["grantsRenewalInterval"],
                  )
                }
              >
                <option value="none">One-time membership purchase</option>
                <option value="month">Monthly renewal</option>
                <option value="year">Yearly renewal</option>
              </Select>
              {!effectiveGrantsTierId ? (
                <p className="mt-1.5 text-xs leading-5 text-muted">
                  Choose a tier under Grants tier to set how often members pay.
                </p>
              ) : null}
              {recurringBlockedByManualTax ? (
                <p className="mt-2 rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-xs leading-5 text-warning-text">
                  Recurring memberships are taxed by Stripe or not sold. This store uses manual
                  rates, so checkout will refuse the sale. Switch the store to Stripe Tax in{" "}
                  <Link
                    href={`/dashboard/settings/tax?siteId=${siteId}`}
                    className="font-medium underline underline-offset-2"
                  >
                    Settings → Tax
                  </Link>
                  , or untick Charge tax if no tax is due on this membership.
                </p>
              ) : null}
            </div>

            {effectiveRenewalInterval === "none" ? (
              <div>
                <Label htmlFor="grants-duration">Grant duration (days)</Label>
                <Input
                  id="grants-duration"
                  inputMode="numeric"
                  value={grantsDurationDays}
                  disabled={busy || !effectiveGrantsTierId}
                  placeholder="Blank = no expiry"
                  onChange={(e) => setGrantsDurationDays(e.target.value)}
                />
                <p className="mt-1.5 text-xs leading-5 text-muted">
                  Leave blank for lifetime access.
                </p>
              </div>
            ) : (
              <div className="rounded-[var(--radius-control)] border border-border bg-surface-elevated px-3 py-3 text-sm text-muted">
                Shoppers sign in and buy this subscription separately. Checkout checks Stripe
                for an existing renewal and blocks a second one for the same tier, even if
                another product offers a different billing interval.
              </div>
            )}
          </div>
        </section>

        <div>
          <Label>Images</Label>
          {canEdit ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://…/image.jpg"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  const url = imageUrl.trim();
                  if (!url) return;
                  setImages((prev) => [...prev, url]);
                  setImageUrl("");
                }}
              >
                Add URL
              </Button>
              <label className="inline-flex cursor-pointer items-center justify-center rounded-[var(--radius-control)] border border-border bg-surface px-4 py-2.5 text-sm font-medium hover:bg-hover-soft">
                Upload
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    setBusy(true);
                    setError(null);
                    try {
                      const { url } = await uploadProductImage(file);
                      setImages((prev) => [...prev, url]);
                    } catch (err) {
                      setError(
                        err instanceof ApiClientError
                          ? err.message
                          : "Upload failed.",
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
            </div>
          ) : images.length === 0 ? (
            <p className="text-sm text-muted">No images yet.</p>
          ) : null}
          {canEdit ? <p className="mt-1.5 text-xs text-muted">{PHOTO_LIMIT_TEXT}</p> : null}
          {images.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {images.map((url) => (
                <li
                  key={url}
                  className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-border px-3 py-2 text-sm"
                >
                  <span className="truncate text-muted">{url}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="shrink-0"
                    onClick={() =>
                      setImages((prev) => prev.filter((u) => u !== url))
                    }
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
          <div>
            <h2 className="text-base font-medium text-foreground">Add-ons</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Other products sold with this one. A required add-on is charged with every unit and shown
              on the product page. An optional one is a checkbox beside Add to cart, charged only when
              ticked.
            </p>
          </div>

          {effectiveAddOns.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {effectiveAddOns.map((addOn) => {
                const nested = product?.addOns.find((a) => a.productId === addOn.productId)?.product;
                const inCatalog = siteCatalog.find((p) => p.id === addOn.productId);
                const listed = inCatalog ?? nested;
                return (
                  <li
                    key={addOn.productId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-border px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {addOnName(addOn, siteCatalog, nested)}
                      </p>
                      {listed && !listed.enabled ? (
                        <p className="text-xs text-muted">Hidden from the store — dropped at checkout.</p>
                      ) : listed && listed.currency !== currency ? (
                        <p className="text-xs text-warning-text">
                          Priced in {listed.currency}, and this product in {currency}. They are paid for together, in
                          one currency.{" "}
                          {addOn.mandatory ? "Shoppers cannot buy this product until you" : "It is not offered. To save,"} remove
                          it or give both the same currency.
                        </p>
                      ) : listed && listed.grantsRenewalInterval !== "none" ? (
                        <p className="text-xs text-warning-text">
                          Renews automatically — never sold as an add-on. Shoppers buy it on its own.
                        </p>
                      ) : listed?.requiresTierId != null ? (
                        // What `addOnsFor` and checkout's access check do with a gated add-on.
                        <p className="text-xs text-warning-text">
                          {addOn.mandatory
                            ? "Members-only — shoppers without its membership cannot check out with this product."
                            : "Members-only — never offered to shoppers as an optional add-on."}
                        </p>
                      ) : inCatalog?.stockTrackedBy === "variants" ? (
                        <p className="text-xs text-muted">Has options — the shopper picks one, at that option&apos;s price and stock.</p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          checked={addOn.mandatory}
                          disabled={busy}
                          onChange={(e) =>
                            setAddOns((prev) =>
                              prev.map((a) =>
                                a.productId === addOn.productId
                                  ? { ...a, mandatory: e.target.checked }
                                  : a,
                              ),
                            )
                          }
                        />
                        Required
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        className="shrink-0"
                        disabled={busy}
                        onClick={() =>
                          setAddOns((prev) => prev.filter((a) => a.productId !== addOn.productId))
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {effectiveAddOns.length > 0 && effectiveRenewalInterval !== "none" ? (
            <p className="mt-2 text-xs leading-5 text-warning-text">
              This product renews automatically, so it is sold on its own and these add-ons are not
              offered.
            </p>
          ) : effectiveAddOns.length > 0 ? (
            <p className="mt-2 text-xs leading-5 text-muted">
              Required: charged with every unit and shown on the product page.
            </p>
          ) : null}

          {catalogTruncated && siteId && effectiveAddOns.length < MAX_ADD_ONS ? (
            <div className="mt-4">
              <Label htmlFor="add-on-search">Find a product</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="add-on-search"
                  value={addOnSearch}
                  placeholder="Name, link or SKU"
                  disabled={busy}
                  onChange={(e) => setAddOnSearch(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter searches; it must not save the product.
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    if (!searching) void searchAddOns();
                  }}
                />
                <Button type="button" variant="secondary" disabled={busy || searching} onClick={() => void searchAddOns()}>
                  {searching ? "Searching…" : "Search"}
                </Button>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-muted">
                {matches && matches.total > matches.ids.length
                  ? `The list below has the first ${matches.ids.length} of ${matches.total} matches. Search for something more specific to see others.`
                  : matches
                    ? "The list below has every match. Clear the search to go back."
                    : "The list below has your newest products only. Search to find the rest."}
              </p>
              {addOnSearchError ? <FieldError>{addOnSearchError}</FieldError> : null}
            </div>
          ) : null}

          {effectiveAddOns.length >= MAX_ADD_ONS ? (
            <p className="mt-3 text-sm text-muted">A product can have at most {MAX_ADD_ONS} add-ons.</p>
          ) : addOnCandidates.length > 0 ? (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Select
                id="add-on"
                value={addOnToAdd}
                disabled={busy}
                onChange={(e) => setAddOnToAdd(e.target.value)}
              >
                <option value="">Add a product…</option>
                {addOnCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.enabled ? "" : " (hidden)"}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                variant="secondary"
                disabled={busy || !addOnToAdd}
                onClick={() => {
                  const id = Number(addOnToAdd);
                  if (!Number.isInteger(id) || id <= 0) return;
                  setAddOns((prev) =>
                    prev.some((a) => a.productId === id)
                      ? prev
                      : [...prev, { productId: id, mandatory: true }],
                  );
                  setAddOnToAdd("");
                }}
              >
                Add
              </Button>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted">
              {!siteId
                ? "Choose a store first."
                : matches
                  ? `No other products match “${matches.q}”.`
                : catalogTruncated
                  ? "Search above to find a product."
                : siteCatalog.length === 0
                  ? "No other products on this store yet. Add one, then come back."
                  : "Every other product on this store is already an add-on."}
            </p>
          )}
        </section>

        <div className="rounded-[var(--radius-card)] border border-border bg-surface px-5">
          <Toggle
            label="Enabled"
            description="Disabled products are hidden from agents."
            checked={enabled}
            onChange={setEnabled}
            disabled={busy}
          />
        </div>

        <FieldError>{error}</FieldError>

        {canEdit ? null : (
          <p className="text-sm text-muted">
            Editing products is unavailable for your role or while account writes are on hold.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : mode === "create" ? "Create product" : "Save changes"}
            </Button>
          ) : null}
          {mode === "edit" && product ? (
            <>
              {siteSlug ? (
                <ButtonLink href={`/dashboard/websites/${siteSlug}/languages/product/${product.id}`} variant="secondary">
                  Translate
                </ButtonLink>
              ) : null}
              {canEdit ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError(null);
                      try {
                        const copy = await duplicateProduct(product.slug, undefined, {
                          siteId: product.siteId,
                        });
                        router.push(
                          `/dashboard/products/${copy.slug}?siteId=${copy.siteId}&${copyQuery(copy.notCopied)}`,
                        );
                      } catch (err) {
                        setError(
                          err instanceof ApiClientError
                            ? err.message
                            : "Duplicate failed.",
                        );
                        setBusy(false);
                      }
                    }}
                  >
                    Duplicate
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-error-text"
                    disabled={busy}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete
                  </Button>
                </>
              ) : null}
            </>
          ) : null}
        </div>

        {product ? (
          <ConfirmDialog
            open={deleteOpen}
            title="Delete this product?"
            description="It is gone for good, and removed from suggested products and add-ons elsewhere. Past orders keep their record of it. To stop selling it and keep it, turn it off instead."
            confirmLabel="Delete"
            danger
            busy={busy}
            onClose={() => setDeleteOpen(false)}
            onConfirm={async () => {
              setBusy(true);
              try {
                await deleteProduct(product.slug, { siteId: product.siteId });
                router.push("/dashboard/catalog");
                router.refresh();
              } catch (err) {
                setError(
                  err instanceof ApiClientError ? err.message : "Delete failed.",
                );
                setBusy(false);
                setDeleteOpen(false);
              }
            }}
          />
        ) : null}
      </fieldset>
    </form>
  );
}
