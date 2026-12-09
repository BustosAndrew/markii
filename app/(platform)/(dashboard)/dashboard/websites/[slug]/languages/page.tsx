import {
  getDesignSummary,
  getMe,
  getSite,
  getTranslationOverview,
  listCollections,
  listProducts,
  listSiteBlogPosts,
  listSiteForms,
} from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { canWriteCms } from "@/lib/api/org";
import { FetchError } from "@/components/dashboard/fetch-error";
import { StoreLanguagesForm } from "@/components/dashboard/store-languages-form";
import { TranslationOverviewTable, type CatalogRow } from "@/components/dashboard/translation-overview";
import { WebsiteNav } from "@/components/dashboard/website-nav";
import { PageHeader } from "@/components/ui/page-header";

export default async function LanguagesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const siteResult = await loadOrError(() => getSite(slug));

  if (siteResult.error || !siteResult.data) {
    return (
      <div>
        <PageHeader title="Languages" />
        <FetchError title="Website not found" message={siteResult.error ?? "Not found"} />
      </div>
    );
  }

  const site = siteResult.data;
  const [overviewResult, me, products, collections, posts, design, forms] = await Promise.all([
    loadOrError(() => getTranslationOverview(slug)),
    loadOrError(() => getMe()),
    loadOrError(() => listProducts({ siteId: site.id, limit: 100 })),
    loadOrError(() => listCollections({ siteId: site.id, limit: 100 })),
    loadOrError(() => listSiteBlogPosts(slug, { limit: 100 })),
    loadOrError(() => getDesignSummary(slug)),
    loadOrError(() => listSiteForms(slug)),
  ]);
  const overview = overviewResult.data;
  const canWrite = canWriteCms(me.data?.role);
  const catalog: CatalogRow[] = [];
  for (const p of products.data?.items ?? []) {
    if (p.siteId === site.id) catalog.push({ kind: "product", entityId: p.id, label: p.name });
  }
  for (const c of collections.data?.items ?? []) {
    if (c.storeId === site.id) catalog.push({ kind: "collection", entityId: c.id, label: c.title });
  }
  for (const p of posts.data?.items ?? []) {
    catalog.push({ kind: "post", entityId: p.id, label: p.title });
  }
  for (const f of forms.data?.items ?? []) {
    catalog.push({ kind: "form", entityId: f.id, label: f.name });
  }
  if (design.data?.started) {
    for (const page of design.data.pages) {
      if (page.published && !page.deleted) catalog.push({ kind: "document", entityId: page.id, label: page.title });
    }
    for (const d of [...design.data.templates, ...design.data.regions]) {
      if (d.published && d.id != null && !d.deleted) catalog.push({ kind: "document", entityId: d.id, label: d.title });
    }
  }

  const languageName = (code: string) => overview?.available.find((l) => l.code === code)?.nativeName ?? code;

  return (
    <div className="space-y-8">
      <WebsiteNav slug={site.slug} />
      <PageHeader
        title="Languages"
        description="Offer this store in other languages. Anything not translated shows in the store's own language. Translations are live when saved."
      />
      {overviewResult.error || !overview ? (
        <FetchError
          title="Languages could not be loaded"
          message={overviewResult.error ?? "Apply migration 0057 if this store's database predates multi-language support."}
        />
      ) : (
        <>
          <StoreLanguagesForm
            siteId={site.id}
            defaultLanguage={overview.defaultLanguage}
            languages={overview.languages}
            available={overview.available}
            storefrontUrl={site.storefrontUrl}
            canWrite={canWrite}
          />
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-foreground">Translations</h2>
            <p className="text-sm text-muted">
              A language is not &quot;done&quot; from a count alone — missing fields fall back to the original, which is
              how a half-translated store stays complete.
            </p>
            <TranslationOverviewTable
              slug={site.slug}
              items={overview.items}
              catalog={catalog}
              languageName={languageName}
            />
          </div>
        </>
      )}
    </div>
  );
}
