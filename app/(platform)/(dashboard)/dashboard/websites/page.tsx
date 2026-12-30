import { Suspense } from "react";
import { getMe, listSites } from "@/lib/api/server";
import { canCreateSite } from "@/lib/api/org";
import { firstParam, loadOrError, parseLimit, parsePage } from "@/lib/api/load";
import type { SiteStatus } from "@/lib/api/types";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { ListFilters } from "@/components/ui/list-filters";
import { FetchError } from "@/components/dashboard/fetch-error";
import { SiteCard } from "@/components/dashboard/site-card";
import { storefrontsOffline } from "@/components/dashboard/site-status";

export default async function WebsitesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const status = firstParam(sp.status) as SiteStatus | undefined;
  const page = parsePage(sp.page);
  const limit = parseLimit(sp.limit);
  const openDesign = firstParam(sp.open) === "design";

  const me = await loadOrError(() => getMe());
  const canCreate = canCreateSite(me.data);
  const offline = storefrontsOffline(me.data?.standing);

  const { data, error } = await loadOrError(() =>
    listSites(
      {
        q,
        status:
          status === "draft" || status === "live" || status === "paused"
            ? status
            : undefined,
        page,
        limit,
        sort: "-createdAt",
      }),
  );

  return (
    <div>
      <PageHeader
        title="Websites"
        description={
          openDesign
            ? "Choose a storefront to open the brand agent beside its live preview."
            : "Agent storefronts across your Markii account."
        }
        actions={
          canCreate && data && data.items.length !== 0 ? (
            <>
              <ButtonLink variant="secondary" href="/dashboard/websites/new/agent">
                Build with AI
              </ButtonLink>
              <ButtonLink href="/dashboard/websites/new">New website</ButtonLink>
            </>
          ) : undefined
        }
      />

      <Suspense fallback={null}>
        <ListFilters
          searchPlaceholder="Search websites…"
          filters={[
            {
              key: "status",
              label: "All statuses",
              options: [
                { value: "live", label: "Live" },
                { value: "draft", label: "Draft" },
                { value: "paused", label: "Paused" },
              ],
            },
          ]}
        />
      </Suspense>

      {error ? <FetchError title="Websites unavailable" message={error} /> : null}

      {!error && data && data.items.length === 0 ? (
        <EmptyState
          title={
            openDesign
              ? "Create a website to use the brand agent"
              : "No websites yet"
          }
          description={
            openDesign
              ? "The brand agent chats in the design editor, beside a live preview of your store — not in a side panel like Catalog or Assistant."
              : "Describe your business and build the store with AI, or set it up yourself and import your products."
          }
          action={
            canCreate ? (
              <div className="flex flex-wrap justify-center gap-2">
                <ButtonLink href="/dashboard/websites/new/agent">Build with AI</ButtonLink>
                <ButtonLink variant="secondary" href="/dashboard/websites/new">
                  Set it up yourself
                </ButtonLink>
              </div>
            ) : undefined
          }
        />
      ) : null}

      {!error && data && data.items.length > 0 ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((site) => (
              <SiteCard
                key={site.id}
                site={site}
                offline={offline}
                href={
                  openDesign
                    ? `/dashboard/websites/${site.slug}/design`
                    : undefined
                }
              />
            ))}
            {canCreate ? (
              <ButtonLink
                href="/dashboard/websites/new"
                variant="secondary"
                className="min-h-[160px] flex-col items-start justify-between rounded-[var(--radius-card)] border-dashed px-5 py-5 text-left font-normal"
              >
                <span className="text-sm text-muted">Get started</span>
                <span>
                  <span className="block text-lg font-semibold text-foreground">
                    Create a website
                  </span>
                  <span className="mt-1 block text-sm text-muted">
                    Import a catalog and go live.
                  </span>
                </span>
              </ButtonLink>
            ) : null}
          </div>
          <Suspense fallback={null}>
            <Pagination page={data.page} limit={data.limit} total={data.total} />
          </Suspense>
        </>
      ) : null}
    </div>
  );
}
