import Link from "next/link";
import { marketplacePriceLabel } from "@/components/dashboard/marketplace-theme-card";
import { canWriteCms, reachesAllStores } from "@/lib/api/org";
import { loadOrError } from "@/lib/api/load";
import { getMe, listMyThemeListings } from "@/lib/api/server";
import { FetchError } from "@/components/dashboard/fetch-error";
import { MarketplaceNav } from "@/components/dashboard/marketplace-nav";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import type { ListingStatus } from "@/lib/api/marketplace";

const STATUS: Record<ListingStatus, { label: string; variant: "neutral" | "info" | "success" | "error" | "warning" }> = {
  draft: { label: "Draft", variant: "neutral" },
  pending: { label: "In review", variant: "info" },
  listed: { label: "Listed", variant: "success" },
  rejected: { label: "Rejected", variant: "error" },
  delisted: { label: "Taken down", variant: "warning" },
};

export default async function MyListingsPage() {
  const [list, me] = await Promise.all([loadOrError(() => listMyThemeListings()), loadOrError(() => getMe())]);
  const canWrite = canWriteCms(me.data?.role) && reachesAllStores(me.data?.storeIds);

  return (
    <div>
      <MarketplaceNav />
      <PageHeader
        title="Your listings"
        description="A listing sells one store's published design after Markii reviews it. Paid themes are paid to your Stripe account — Markii takes nothing."
        actions={canWrite ? <ButtonLink href="/dashboard/marketplace/listings/new">New listing</ButtonLink> : null}
      />
      {list.error || !list.data ? (
        <FetchError message={list.error ?? "Listings could not be loaded."} />
      ) : list.data.items.length === 0 ? (
        <EmptyState
          title="No listings yet"
          description="Pick a store whose published design you want to sell, then submit it for review."
          action={canWrite ? <ButtonLink href="/dashboard/marketplace/listings/new">New listing</ButtonLink> : undefined}
        />
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-sm)]">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-muted">
              <tr className="border-b border-border">
                <th className="px-4 py-3 font-medium">Theme</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Price</th>
                <th className="px-4 py-3 font-medium">Sales</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((row) => (
                <tr key={row.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">
                    <Link href={`/dashboard/marketplace/listings/${row.id}`} className="font-medium text-foreground hover:text-brand">
                      {row.name}
                    </Link>
                    {row.reviewNote && (row.status === "rejected" || row.status === "delisted") ? (
                      <p className="mt-1 text-xs text-warning-text">{row.reviewNote}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={STATUS[row.status].variant}>{STATUS[row.status].label}</Badge>
                  </td>
                  <td className="px-4 py-3 text-muted">{marketplacePriceLabel(row.priceMinor, row.currency, row.licenceOptions.length)}</td>
                  <td className="px-4 py-3 tabular-nums text-muted">{row.sales}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
