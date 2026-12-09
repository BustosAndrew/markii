import Link from "next/link";
import { firstParam, loadOrError } from "@/lib/api/load";
import { listReviewQueue } from "@/lib/api/server";
import type { ListingStatus } from "@/lib/api/marketplace";
import { FetchError } from "@/components/dashboard/fetch-error";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListFilters } from "@/components/ui/list-filters";
import { LocalDateTime } from "@/components/ui/local-date";
import { PageHeader } from "@/components/ui/page-header";

const STATUS: Record<ListingStatus, { label: string; variant: "neutral" | "info" | "success" | "error" | "warning" }> = {
  draft: { label: "Draft", variant: "neutral" },
  pending: { label: "In review", variant: "info" },
  listed: { label: "Listed", variant: "success" },
  rejected: { label: "Rejected", variant: "error" },
  delisted: { label: "Taken down", variant: "warning" },
};

export default async function AdminMarketplacePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const statusRaw = firstParam((await searchParams).status);
  const status = (["draft", "pending", "listed", "rejected", "delisted"] as const).find((s) => s === statusRaw);
  const list = await loadOrError(() => listReviewQueue(status));

  return (
    <div>
      <PageHeader title="Theme marketplace" description="Listings waiting for review first. Approve or reject from the listing page." />
      <ListFilters
        search={false}
        className="mb-4"
        filters={[
          {
            key: "status",
            label: "Status",
            options: [
              { value: "pending", label: "In review" },
              { value: "listed", label: "Listed" },
              { value: "rejected", label: "Rejected" },
              { value: "delisted", label: "Taken down" },
              { value: "draft", label: "Draft" },
            ],
          },
        ]}
      />
      {list.error || !list.data ? (
        <FetchError message={list.error ?? "Queue could not be loaded."} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="Nothing in this queue" description="New submissions appear here as pending." />
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-3">Theme</th>
                <th className="px-4 py-3">Designer</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-4 py-3">
                    <Link href={`/admin/marketplace/${row.id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
                      {row.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-muted">{row.designer.name}</td>
                  <td className="px-4 py-3">
                    <Badge variant={STATUS[row.status].variant}>{STATUS[row.status].label}</Badge>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    <LocalDateTime value={row.submittedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
