import { canWriteCms, reachesAllStores } from "@/lib/api/org";
import { loadOrError } from "@/lib/api/load";
import { getMe, listMyThemeListings, listSites } from "@/lib/api/server";
import { FetchError } from "@/components/dashboard/fetch-error";
import { MarketplaceNav } from "@/components/dashboard/marketplace-nav";
import { ThemeListingForm } from "@/components/dashboard/theme-listing-form";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";

export default async function EditListingPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const [me, list, sites] = await Promise.all([
    loadOrError(() => getMe()),
    loadOrError(() => listMyThemeListings()),
    loadOrError(() => listSites({ limit: 100, sort: "name" })),
  ]);
  const listing = list.data?.items.find((row) => row.id === id);
  const canWrite = canWriteCms(me.data?.role) && reachesAllStores(me.data?.storeIds);

  if (list.error && !listing) {
    return (
      <div>
        <MarketplaceNav />
        <PageHeader title="Listing" />
        <FetchError message={list.error} />
      </div>
    );
  }
  if (!listing) {
    return (
      <div>
        <MarketplaceNav />
        <PageHeader title="Listing" />
        <FetchError title="Listing not found" message="Not found" />
      </div>
    );
  }

  return (
    <div>
      <MarketplaceNav />
      <PageHeader
        title={listing.name}
        description={`/${listing.slug}`}
        actions={<Badge variant="neutral">{listing.status}</Badge>}
      />
      <ThemeListingForm
        listing={listing}
        sites={(sites.data?.items ?? []).map((s) => ({ id: s.id, name: s.name }))}
        currency={listing.currency}
        canWrite={canWrite}
      />
    </div>
  );
}
