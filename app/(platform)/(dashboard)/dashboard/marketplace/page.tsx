import { listMarketplaceThemes } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { FetchError } from "@/components/dashboard/fetch-error";
import { MarketplaceNav } from "@/components/dashboard/marketplace-nav";
import { MarketplaceThemeCard } from "@/components/dashboard/marketplace-theme-card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export default async function MarketplacePage() {
  const list = await loadOrError(() => listMarketplaceThemes());

  return (
    <div>
      <MarketplaceNav />
      <PageHeader
        title="Theme marketplace"
        description="Themes other stores have listed. Free ones and ones you own install into a draft; paid ones are paid to the designer — Markii takes nothing."
      />
      {list.error || !list.data ? (
        <FetchError message={list.error ?? "Themes could not be loaded."} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No themes listed yet" description="When Markii approves a listing, it appears here." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.items.map((theme) => (
            <MarketplaceThemeCard key={theme.slug} theme={theme} />
          ))}
        </div>
      )}
    </div>
  );
}
