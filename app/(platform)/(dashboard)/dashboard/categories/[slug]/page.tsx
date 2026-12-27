import { getCategory, getMe, listCategories } from "@/lib/api/server";
import { listSites } from "@/lib/api/server";
import { firstParam, loadOrError } from "@/lib/api/load";
import { canEditCatalog } from "@/lib/api/org";
import { PageHeader } from "@/components/ui/page-header";
import { FetchError } from "@/components/dashboard/fetch-error";
import { CopyNotice } from "@/components/dashboard/copy-notice";
import { CategoryForm } from "@/components/dashboard/category-form";

export default async function CategoryDetailPage({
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

  const [categoryResult, sitesResult, categoriesResult, me] = await Promise.all([
    loadOrError(() =>
      getCategory(
        slug,
        Number.isFinite(siteId) ? { siteId } : undefined),
    ),
    loadOrError(() =>
      listSites({ limit: 100, sort: "name" }),
    ),
    loadOrError(() =>
      listCategories({ limit: 100 }),
    ),
    loadOrError(() => getMe()),
  ]);

  if (categoryResult.error || !categoryResult.data) {
    return (
      <div>
        <PageHeader title="Category" description={slug} />
        <FetchError
          title="Category not found"
          message={categoryResult.error ?? "Not found"}
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={categoryResult.data.name}
        description="Reassign site or parent, enable, duplicate, or delete."
      />
      <CopyNotice copied={firstParam(sp.copied)} enabled={categoryResult.data.enabled} what="category" />
      <CategoryForm
        mode="edit"
        category={categoryResult.data}
        sites={sitesResult.data?.items ?? []}
        categories={categoriesResult.data?.items ?? []}
        canEdit={canEditCatalog(me.data)}
      />
    </div>
  );
}
