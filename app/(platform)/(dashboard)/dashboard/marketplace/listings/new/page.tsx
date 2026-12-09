import { canWriteCms, reachesAllStores } from "@/lib/api/org";
import { loadOrError } from "@/lib/api/load";
import { getMe, listSites } from "@/lib/api/server";
import { FetchError } from "@/components/dashboard/fetch-error";
import { MarketplaceNav } from "@/components/dashboard/marketplace-nav";
import { ThemeListingForm } from "@/components/dashboard/theme-listing-form";
import { PageHeader } from "@/components/ui/page-header";

export default async function NewListingPage() {
  const [me, sites] = await Promise.all([loadOrError(() => getMe()), loadOrError(() => listSites({ limit: 100, sort: "name" }))]);
  const canWrite = canWriteCms(me.data?.role) && reachesAllStores(me.data?.storeIds);

  if (sites.error && !sites.data) {
    return (
      <div>
        <MarketplaceNav />
        <PageHeader title="New listing" />
        <FetchError message={sites.error} />
      </div>
    );
  }

  return (
    <div>
      <MarketplaceNav />
      <PageHeader
        title="New listing"
        description="Sells the chosen store's published design. Markii reviews it before buyers see it. A price is paid to your Stripe account."
      />
      <ThemeListingForm
        sites={(sites.data?.items ?? []).map((s) => ({ id: s.id, name: s.name }))}
        currency={me.data?.org.currency ?? "USD"}
        canWrite={canWrite}
      />
    </div>
  );
}
