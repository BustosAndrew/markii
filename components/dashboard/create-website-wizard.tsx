"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getTemplate,
  postPreview,
  type PreviewDraft,
  type PreviewDraftProduct,
  type PreviewResponse,
} from "@/lib/api/preview";
import { createCategory } from "@/lib/api/categories";
import { connectDomain } from "@/lib/api/domains";
import { createProduct } from "@/lib/api/products";
import { SLUG_MARK, createSite, deploySite } from "@/lib/api/sites";
import {
  ApiClientError,
  THEME_IDS,
  THEME_LABELS,
  type Site,
  type ThemeId,
} from "@/lib/api/types";
import { THEMES } from "@markii/renderer/themes";
import { formatCents, hasNoFractions, parseDecimalToMinor } from "@markii/renderer/money";
import { amountHelp } from "@/lib/amount-help";
import {
  commitImport,
  type ImportedCategory,
  type ImportedItem,
  type ImportFailure,
  type ImportWarning,
} from "@/lib/api/import";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { FieldError, Input, Label, Textarea } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";
import { PageHeader } from "@/components/ui/page-header";
import { ImportDialog, ImportWarnings } from "@/components/dashboard/import-dialog";
import { PreviewPanes } from "@/components/dashboard/preview-panes";
import { categorySlugOf, newProductSlug, withCategories, withImported } from "@/lib/draft-catalog";
import { slugPart, slugify } from "@/lib/slug";
import { smallPriceNote } from "@/lib/minimum-charge";

/** A subdomain holds 63 characters. */
const siteSlugOf = (value: string) => slugPart(value, 63);

const emptyDraft: PreviewDraft = {
  site: { name: "", slug: "", indexed: true, themeId: "studio" },
  categories: [],
  products: [],
};

type Step = 1 | 2 | 3 | 4;

/**
 * `orgCurrency` prices everything the merchant adds by hand or from the
 * template. Imported products keep their source's currency. Without it, hand-
 * added products were created in USD whatever the organization sells in.
 */
export function CreateWebsiteWizard({
  sites,
  orgCurrency,
  addressTemplate,
}: {
  sites: Site[];
  orgCurrency: string;
  /** The new store's address with `SLUG_MARK` for its slug, from the server's own rule. */
  addressTemplate: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [draft, setDraft] = useState<PreviewDraft>(emptyDraft);
  const [customDomain, setCustomDomain] = useState("");
  /**
   * Set only when the site saved but its domain claim did not. Two separate
   * outcomes, so they get two separate messages — "Save failed" would be untrue
   * and would invite the merchant to run the whole wizard again.
   */
  const [domainNote, setDomainNote] = useState<string | null>(null);
  const [hostNote, setHostNote] = useState<string | null>(null);
  /** Imported products the commit could not create in full — shown, never swallowed. */
  const [importNote, setImportNote] = useState<string[] | null>(null);
  /**
   * Staged items by (batch-prefixed) tempId. Imported products are committed
   * through `/api/import/commit`, which is what keeps their currency, SKU and
   * variants — re-creating them with `createProduct` dropped all three.
   */
  const [importedItems, setImportedItems] = useState<Record<string, ImportedItem>>({});
  const [importFindings, setImportFindings] = useState<{
    failed: ImportFailure[];
    warnings: ImportWarning[];
  }>({ failed: [], warnings: [] });
  const importBatch = useRef(0);
  const [savedSlug, setSavedSlug] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<
    "html" | "llms" | "agent" | "sitemap"
  >("html");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);

  const [productName, setProductName] = useState("");
  const [productPrice, setProductPrice] = useState("");
  const [productDesc, setProductDesc] = useState("");
  const [categoryName, setCategoryName] = useState("");

  const canContinueFromCatalog = draft.products.length > 0;
  const canContinueFromName = draft.site.name.trim().length > 0;

  const previewPayload = useMemo(() => {
    const name = draft.site.name.trim() || "Untitled store";
    return {
      ...draft,
      site: {
        name,
        slug: siteSlugOf(draft.site.slug ?? "") || siteSlugOf(name) || "store",
        indexed: draft.site.indexed ?? true,
        themeId: draft.site.themeId ?? "studio",
      },
    } satisfies PreviewDraft;
  }, [draft]);

  useEffect(() => {
    if (step < 3) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const next = await postPreview(previewPayload, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setPreview(next);
      } catch (err) {
        if (controller.signal.aborted) return;
        setPreview(null);
        setPreviewError(
          err instanceof ApiClientError
            ? err.message
            : "Preview unavailable until the API is up.",
        );
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false);
      }
    }, 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [previewPayload, step]);

  function applyImported(payload: {
    items: ImportedItem[];
    categories: ImportedCategory[];
    failed: ImportFailure[];
    warnings: ImportWarning[];
  }) {
    // Every import numbers from imp_1; a second import must not overwrite the first.
    importBatch.current += 1;
    const prefix = `b${importBatch.current}_`;
    const items = payload.items.map((item) => ({ ...item, tempId: `${prefix}${item.tempId}` }));

    const products = items.map((item) => ({
      name: item.name,
      slug: item.slug,
      priceCents: item.priceCents,
      currency: item.currency,
      description: item.description ?? undefined,
      categoryName: item.categoryName,
      stock: item.stock,
      stockKnown: item.stockKnown,
      images: item.images,
      importTempId: item.tempId,
    }));
    setImportedItems((prev) => ({
      ...prev,
      ...Object.fromEntries(items.map((i) => [i.tempId, i])),
    }));
    setImportFindings((prev) => ({
      failed: [...prev.failed, ...payload.failed],
      warnings: [...prev.warnings, ...payload.warnings],
    }));
    setDraft((prev) => {
      const categories = withCategories(prev.categories, payload.categories.map((c) => c.name));
      return {
        ...prev,
        categories,
        products: withImported<PreviewDraftProduct>(
          prev.products,
          products.map(({ categoryName, ...p }) => ({
            ...p,
            categorySlug: categoryName ? categorySlugOf(categories, categoryName) : undefined,
          })),
        ),
      };
    });
  }

  async function autofillTemplate() {
    setBusy(true);
    setError(null);
    try {
      const template = await getTemplate();
      setDraft({
        ...template,
        products: template.products.map((p) => ({ ...p, currency: p.currency ?? orgCurrency })),
      });
      setStep(2);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Template unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }

  function addCategory() {
    const name = categoryName.trim();
    if (!name) return;
    setDraft((prev) => ({
      ...prev,
      categories: withCategories(prev.categories, [name]),
    }));
    setCategoryName("");
  }

  function addProduct() {
    const name = productName.trim();
    // The org currency's own minor unit (D49): 19.99 USD is 1999, 1500 JPY is 1500.
    const priceCents = parseDecimalToMinor(productPrice, orgCurrency);
    if (!name || priceCents == null) {
      setError(
        `Product name and a valid price are required. ${amountHelp(orgCurrency)}`,
      );
      return;
    }
    setError(null);
    setDraft((prev) => ({
      ...prev,
      products: [
        ...prev.products,
        {
          name,
          slug: newProductSlug(prev.products, name),
          priceCents,
          description: productDesc.trim() || undefined,
          categorySlug: prev.categories[0]?.slug,
          currency: orgCurrency,
          // The form asks for no quantity, so none is invented: 0 and flagged, like an import.
          stock: 0,
          stockKnown: false,
          images: [],
        },
      ],
    }));
    setProductName("");
    setProductPrice("");
    setProductDesc("");
  }

  async function persist(mode: "draft" | "live") {
    setBusy(true);
    setError(null);
    try {
      const name = draft.site.name.trim();
      if (!name) throw new ApiClientError(400, "VALIDATION_ERROR", "Site name is required.");

      const site = await createSite({
        name,
        // Left out when the name makes none, and the server picks one that is free (D125).
        slug: siteSlugOf(draft.site.slug ?? "") || siteSlugOf(name) || undefined,
        themeId: draft.site.themeId ?? "studio",
        indexed: draft.site.indexed ?? true,
        agentDiscovery: true,
        purchasesEnabled: true,
        status: "draft",
      });

      /**
       * The domain is claimed after the site exists, and claiming is all it is:
       * it does not serve traffic until the merchant publishes a DNS record and
       * verifies. A failure here must not lose the site and everything else the
       * wizard just created, so it is reported and the flow continues — the
       * site's own settings page is where the claim is finished anyway.
       */
      let domainFailed = false;
      if (customDomain.trim()) {
        try {
          await connectDomain({ siteId: site.id, domain: customDomain.trim() });
        } catch (err) {
          domainFailed = true;
          setDomainNote(
            err instanceof ApiClientError
              ? `The site was created, but the domain was not connected: ${err.message}`
              : "The site was created, but the domain was not connected.",
          );
        }
      }

      const categoryIdBySlug = new Map<string, number>();
      for (const cat of draft.categories) {
        const created = await createCategory({
          siteId: site.id,
          name: cat.name,
          slug: cat.slug || slugify(cat.name, "category"),
          enabled: true,
        });
        categoryIdBySlug.set(created.slug, created.id);
      }

      const fromImport = draft.products.filter(
        (p) => p.importTempId && importedItems[p.importTempId],
      );
      const byHand = draft.products.filter((p) => !fromImport.includes(p));

      let importIncomplete = false;
      if (fromImport.length > 0) {
        const progress = (done: number) =>
          setImportProgress(
            `Imported ${done} of ${fromImport.length} products. Copying photos to Markii, so keep this page open.`,
          );
        progress(0);
        const result = await commitImport({
          // The staged item, with whatever the draft shows on top of it.
          items: fromImport.map((p) => ({
            ...importedItems[p.importTempId!],
            name: p.name,
            slug: p.slug || slugify(p.name, "product"),
            priceCents: p.priceCents,
            description: p.description ?? null,
            images: p.images ?? [],
          })),
          categories: [],
          allocations: fromImport.map((p) => ({
            tempId: p.importTempId!,
            siteId: site.id,
            categoryId: p.categorySlug ? categoryIdBySlug.get(p.categorySlug) : undefined,
          })),
        }, { onProgress: progress });
        setImportProgress(null);
        if (result.failed.length > 0 || result.warnings.length > 0) {
          importIncomplete = true;
          setImportNote([
            ...result.failed.map((f) => f.reason),
            ...result.warnings.map((w) => w.message),
          ]);
        }
      }

      for (const product of byHand) {
        await createProduct({
          siteId: site.id,
          name: product.name,
          slug: product.slug || slugify(product.name, "product"),
          description: product.description ?? null,
          priceCents: product.priceCents,
          currency: product.currency ?? orgCurrency,
          stock: product.stock ?? 0,
          images: product.images ?? [],
          enabled: true,
          categoryId: product.categorySlug
            ? categoryIdBySlug.get(product.categorySlug) ?? null
            : null,
        });
      }

      let hostFailed = false;
      if (mode === "live") {
        const deployed = await deploySite(site.slug);
        if (!deployed.hostAttached) {
          hostFailed = true;
          setHostNote(
            deployed.hostProblem ??
              "The site is live, but its Markii address is not reachable yet. Open the website and deploy again.",
          );
        }
      }

      // Navigating away on a failed domain claim or host attach would erase the
      // only notice the merchant gets that one part of what they asked for did
      // not happen.
      if (domainFailed || hostFailed || importIncomplete) {
        setSavedSlug(site.slug);
        setBusy(false);
        return;
      }

      router.push(`/dashboard/websites/${site.slug}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Save failed.");
      setImportProgress(null);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Create website"
        description="Import or build a catalog, preview agent surfaces, then save or deploy."
        actions={
          <>
            <ButtonLink variant="secondary" href="/dashboard/websites/new/agent">
              Build with AI
            </ButtonLink>
            <Button variant="secondary" disabled={busy} onClick={() => void autofillTemplate()}>
              Autofill from template
            </Button>
          </>
        }
      />

      <ol className="grid gap-3 sm:grid-cols-4">
        {[
          { n: 1, label: "Catalog", hint: "Import or add products" },
          { n: 2, label: "Site", hint: "Name and address" },
          { n: 3, label: "Preview", hint: "What agents will read" },
          { n: 4, label: "Deploy", hint: "Save or go live" },
        ].map((s) => {
          const state = step === s.n ? "current" : step > s.n ? "done" : "todo";
          return (
            <li
              key={s.n}
              aria-current={state === "current" ? "step" : undefined}
              className="flex items-start gap-2.5 border-t-2 pt-3 transition-colors"
              style={{
                borderColor:
                  state === "todo" ? "var(--border)" : "var(--brand)",
              }}
            >
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                  state === "current"
                    ? "bg-brand text-on-brand"
                    : state === "done"
                      ? "bg-brand/15 text-brand"
                      : "bg-hover text-muted"
                }`}
              >
                {state === "done" ? "✓" : s.n}
              </span>
              <span className="min-w-0">
                <span
                  className={`block text-sm font-medium ${
                    state === "todo" ? "text-muted" : "text-foreground"
                  }`}
                >
                  {s.label}
                </span>
                <span className="block text-xs text-muted">{s.hint}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {step === 1 ? (
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setImportOpen(true)}
              >
                Import CSV / scrape
              </Button>
            </div>

            <div>
              <Label htmlFor="cat">Add category</Label>
              <div className="flex gap-2">
                <Input
                  id="cat"
                  value={categoryName}
                  onChange={(e) => setCategoryName(e.target.value)}
                  placeholder="Shirts"
                />
                <Button type="button" variant="secondary" onClick={addCategory}>
                  Add
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              <Label>Add product</Label>
              <Input
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="Name"
              />
              <Input
                value={productPrice}
                onChange={(e) => setProductPrice(e.target.value)}
                placeholder={`Price (${orgCurrency}) e.g. ${hasNoFractions(orgCurrency) ? "1500" : "19.99"}`}
                inputMode="decimal"
              />
              {smallPriceNote(parseDecimalToMinor(productPrice, orgCurrency), orgCurrency) ? (
                <p className="text-xs leading-5 text-muted">
                  {smallPriceNote(parseDecimalToMinor(productPrice, orgCurrency), orgCurrency)}
                </p>
              ) : null}
              <Textarea
                value={productDesc}
                onChange={(e) => setProductDesc(e.target.value)}
                placeholder="Description"
                rows={3}
              />
              <Button type="button" variant="secondary" onClick={addProduct}>
                Add product
              </Button>
            </div>
          </div>

          <div className="flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-medium text-foreground">Draft catalog</h2>
              <p className="text-sm text-muted">
                {draft.categories.length}{" "}
                {draft.categories.length === 1 ? "category" : "categories"} ·{" "}
                {draft.products.length}{" "}
                {draft.products.length === 1 ? "product" : "products"}
              </p>
            </div>

            {importFindings.failed.length > 0 ? (
              <div className="mt-3 rounded-[var(--radius-control)] border border-warning/30 bg-warning-bg px-4 py-3">
                <p className="text-sm font-medium text-warning-text">
                  {importFindings.failed.length} imported{" "}
                  {importFindings.failed.length === 1 ? "item was" : "items were"} skipped
                </p>
                <ul className="mt-1.5 space-y-1 text-sm text-warning-text/90">
                  {importFindings.failed.map((f, i) => (
                    <li key={i}>
                      {f.row != null ? `Row ${f.row}: ` : f.name ? `${f.name}: ` : ""}
                      {f.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {importFindings.warnings.length > 0 ? (
              <div className="mt-3">
                <ImportWarnings warnings={importFindings.warnings} />
              </div>
            ) : null}

            {draft.categories.length > 0 ? (
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {draft.categories.map((c) => (
                  <li
                    key={c.slug ?? c.name}
                    className="rounded-full bg-hover-soft px-2.5 py-1 text-xs text-foreground"
                  >
                    {c.name}
                  </li>
                ))}
              </ul>
            ) : null}

            {draft.products.length === 0 ? (
              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-[var(--radius-control)] border border-dashed border-border px-6 py-10 text-center">
                <p className="text-sm font-medium text-foreground">
                  Nothing in the catalog yet
                </p>
                <p className="mt-1 max-w-xs text-sm text-muted">
                  Import a CSV or scrape a storefront, add products by hand, or
                  start from a filled-in example.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button type="button" onClick={() => setImportOpen(true)}>
                    Import CSV / scrape
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void autofillTemplate()}
                  >
                    Use a template
                  </Button>
                </div>
              </div>
            ) : (
              <ul className="mt-4 max-h-80 divide-y divide-border overflow-y-auto text-sm">
                {draft.products.map((p) => (
                  <li
                    key={`${p.slug}-${p.name}`}
                    className="flex items-start justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {p.name}
                      </p>
                      <p className="text-xs text-muted">
                        {formatCents(p.priceCents, p.currency ?? orgCurrency)}
                        {p.categorySlug ? ` · ${p.categorySlug}` : ""}
                      </p>
                      {p.stockKnown === false ? (
                        <Badge variant="warning" className="mt-1">
                          Stock not set
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      className="shrink-0"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          products: prev.products.filter(
                            (x) => !(x.name === p.name && x.slug === p.slug),
                          ),
                        }))
                      }
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="max-w-xl space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
          <div>
            <Label htmlFor="site-name">Site name</Label>
            <Input
              id="site-name"
              value={draft.site.name}
              onChange={(e) => {
                const name = e.target.value;
                setDraft((prev) => ({
                  ...prev,
                  site: {
                    ...prev.site,
                    name,
                    // Follows the name until the merchant types an address of their own.
                    slug:
                      !prev.site.slug || prev.site.slug === siteSlugOf(prev.site.name)
                        ? siteSlugOf(name)
                        : prev.site.slug,
                  },
                }));
              }}
              placeholder="Demo Store"
            />
          </div>
          <div>
            <Label htmlFor="site-slug">Slug</Label>
            <Input
              id="site-slug"
              value={draft.site.slug ?? ""}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  // Not tidied until it is saved, or a dash could never be typed.
                  site: { ...prev.site, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 63) },
                }))
              }
              placeholder="demo-store"
            />
            <p className="mt-1.5 text-xs text-muted">
              {draft.site.name.trim() && !siteSlugOf(draft.site.slug ?? "")
                ? "Use letters a to z, numbers and dashes. Leave it empty and Markii picks one, like store-2."
                : `Address: ${addressTemplate.replace(SLUG_MARK, siteSlugOf(draft.site.slug ?? "") || "your-site")}`}
            </p>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-foreground">
              Theme
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {THEME_IDS.map((id) => {
                const selected = (draft.site.themeId ?? "studio") === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        site: { ...prev.site, themeId: id as ThemeId },
                      }))
                    }
                    className={`rounded-[var(--radius-control)] border px-3 py-3 text-left transition-colors ${
                      selected
                        ? "border-brand bg-hover-soft"
                        : "border-border bg-surface hover:bg-hover-soft"
                    }`}
                  >
                    <span className="block text-sm font-medium text-foreground">
                      {THEME_LABELS[id]}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">
                      {THEMES[id].description}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="rounded-[var(--radius-card)] border border-border px-4">
            <Toggle
              label="Indexed"
              description="Include in sitemap and allow crawler indexing."
              checked={draft.site.indexed ?? true}
              onChange={(indexed) =>
                setDraft((prev) => ({
                  ...prev,
                  site: { ...prev.site, indexed },
                }))
              }
            />
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="space-y-3">
          {previewLoading ? (
            <p className="text-sm text-muted">Refreshing preview…</p>
          ) : null}
          {previewError ? (
            <p className="text-sm text-muted">{previewError}</p>
          ) : null}
          <PreviewPanes
            preview={preview}
            active={previewTab}
            onTabChange={setPreviewTab}
          />
        </section>
      ) : null}

      {step === 4 ? (
        <section className="max-w-xl space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
          <div>
            <Label htmlFor="domain">Custom domain (optional)</Label>
            <Input
              id="domain"
              value={customDomain}
              onChange={(e) => setCustomDomain(e.target.value)}
              placeholder="shop.example.com"
            />
          </div>
          <p className="text-sm text-muted">
            A domain does not serve the store until you publish a DNS record proving you own it.
            You will get the records to publish on the site&rsquo;s settings page.
          </p>
          <p className="text-sm text-muted">
            Save keeps the site as <span className="text-foreground">draft</span>.
            Deploy marks it <span className="text-foreground">live</span>.
          </p>
          {domainNote ? (
            <div className="rounded-[var(--radius-control)] border border-border p-3 text-sm">
              <p className="text-muted">{domainNote}</p>
            </div>
          ) : null}
          {hostNote ? (
            <div className="rounded-[var(--radius-control)] bg-warning-bg px-3 py-3 text-sm leading-6 text-warning-text">
              <p>{hostNote} Do not share the storefront address until the host is attached.</p>
            </div>
          ) : null}
          {importNote ? (
            <div className="rounded-[var(--radius-control)] bg-warning-bg px-3 py-3 text-sm leading-6 text-warning-text">
              <p className="font-medium">The site was saved. Some imported products need attention:</p>
              <ul className="mt-1 list-disc pl-4">
                {importNote.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {domainNote || hostNote || importNote ? (
            savedSlug ? (
              <Button
                variant="secondary"
                onClick={() => {
                  router.push(`/dashboard/websites/${savedSlug}`);
                  router.refresh();
                }}
              >
                Go to the website
              </Button>
            ) : null
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void persist("draft")}
              >
                {busy ? "Saving…" : "Save for later"}
              </Button>
              <Button disabled={busy} onClick={() => void persist("live")}>
                {busy ? "Deploying…" : "Deploy site"}
              </Button>
            </div>
          )}
        </section>
      ) : null}

      <p role="status" className="text-sm text-muted">{importProgress}</p>
      <FieldError>{error}</FieldError>

      <div className="flex justify-between gap-2">
        <Button
          variant="secondary"
          disabled={busy || step === 1}
          onClick={() => setStep((s) => (s > 1 ? ((s - 1) as Step) : s))}
        >
          Back
        </Button>
        {step < 4 ? (
          <Button
            disabled={
              busy ||
              (step === 1 && !canContinueFromCatalog) ||
              (step === 2 && !canContinueFromName)
            }
            onClick={() => setStep((s) => (s < 4 ? ((s + 1) as Step) : s))}
          >
            Continue
          </Button>
        ) : null}
      </div>

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        sites={sites}
        onParsedDraft={applyImported}
      />
    </div>
  );
}
