import { getDesignPageDocument, getEntityTranslations, getMe, getSite } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { canWriteCatalog, canWriteCms } from "@/lib/api/org";
import type { TranslationKind } from "@/lib/api/translations";
import { FetchError } from "@/components/dashboard/fetch-error";
import { TranslationEditor } from "@/components/dashboard/translation-editor";
import { WebsiteNav } from "@/components/dashboard/website-nav";
import { KIND_LABEL } from "@/components/dashboard/translation-fields";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";

const KINDS: TranslationKind[] = ["product", "collection", "post", "document", "form"];

export default async function TranslationEditorPage({
  params,
}: {
  params: Promise<{ slug: string; kind: string; entityId: string }>;
}) {
  const { slug, kind: kindRaw, entityId: idRaw } = await params;
  const kind = KINDS.find((k) => k === kindRaw);
  const entityId = Number(idRaw);

  const [siteResult, me] = await Promise.all([loadOrError(() => getSite(slug)), loadOrError(() => getMe())]);

  if (siteResult.error || !siteResult.data) {
    return (
      <div>
        <PageHeader title="Translate" />
        <FetchError title="Website not found" message={siteResult.error ?? "Not found"} />
      </div>
    );
  }
  const site = siteResult.data;

  if (!kind || !Number.isInteger(entityId) || entityId < 1) {
    return (
      <div>
        <WebsiteNav slug={site.slug} />
        <PageHeader title="Translate" />
        <FetchError title="Not found" message="Unknown item to translate." />
      </div>
    );
  }

  const entityResult = await loadOrError(() => getEntityTranslations(slug, kind, entityId));
  if (entityResult.error || !entityResult.data) {
    return (
      <div>
        <WebsiteNav slug={site.slug} />
        <PageHeader title="Translate" />
        <FetchError
          title={kind === "document" ? "Publish this page to translate it." : `${KIND_LABEL[kind] ?? "Item"} not found`}
          message={
            kind === "document"
              ? "Pages, templates and the header or footer are translated from the published copy. Publish first, then come back."
              : (entityResult.error ?? "Not found")
          }
        />
        {kind === "document" ? (
          <div className="mt-4">
            <ButtonLink href={`/dashboard/websites/${site.slug}/design`} variant="secondary">
              Open the design editor
            </ButtonLink>
          </div>
        ) : null}
      </div>
    );
  }

  const entity = entityResult.data;
  const page = kind === "document" ? await loadOrError(() => getDesignPageDocument(slug, entityId)) : null;
  const tree = page?.data?.published?.tree ?? null;
  const canWrite =
    kind === "product" || kind === "collection" ? canWriteCatalog(me.data?.role) : canWriteCms(me.data?.role);

  return (
    <div>
      <WebsiteNav slug={site.slug} />
      <PageHeader
        title={`Translate ${entity.label}`}
        description={`${KIND_LABEL[entity.kind] ?? entity.kind}. Originals stay on the left.`}
        actions={
          <ButtonLink href={`/dashboard/websites/${site.slug}/languages`} variant="secondary">
            All translations
          </ButtonLink>
        }
      />
      <TranslationEditor siteId={site.id} entity={entity} tree={tree} canWrite={canWrite} />
    </div>
  );
}
