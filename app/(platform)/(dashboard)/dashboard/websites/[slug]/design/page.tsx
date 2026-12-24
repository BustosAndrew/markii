import { getMe, getSite } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { accountTakesWrites, canEditSites, canWriteScripts } from "@/lib/api/org";
import { FetchError } from "@/components/dashboard/fetch-error";
import { DesignEditor } from "@/components/builder/design-editor";
import { WebsiteNav } from "@/components/dashboard/website-nav";
import { PageHeader } from "@/components/ui/page-header";

/**
 * The site editor (D51, M2). Everything happens client-side against the
 * builder API; this page only resolves the site and whether the caller may
 * edit (`cms.write`). The server enforces that again on every action.
 */
export default async function DesignEditorPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [siteResult, meResult] = await Promise.all([loadOrError(() => getSite(slug)), loadOrError(() => getMe())]);

  if (siteResult.error || !siteResult.data) {
    return (
      <div>
        <PageHeader title="Design" description={`/${slug}`} />
        <FetchError title="Website not found" message={siteResult.error ?? "Not found"} />
      </div>
    );
  }
  const site = siteResult.data;

  return (
    <div>
      <WebsiteNav slug={site.slug} />
      <DesignEditor
        site={{
          id: site.id,
          slug: site.slug,
          name: site.name,
          storefrontUrl: site.storefrontUrl || null,
          defaultLanguage: site.defaultLanguage,
          languages: site.languages,
        }}
        canEdit={canEditSites(meResult.data)}
        onHold={!!meResult.data && !accountTakesWrites(meResult.data)}
        canWriteScripts={canWriteScripts(meResult.data?.role)}
      />
    </div>
  );
}
