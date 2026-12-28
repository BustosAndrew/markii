import Link from "next/link";
import { Suspense } from "react";
import { getFinancesOverview, getMe } from "@/lib/api/server";
import { dayFilters } from "@/lib/api/day-filters";
import { firstParam, loadOrError } from "@/lib/api/load";
import { canCreateSite } from "@/lib/api/org";
import { OrdersSubnav } from "@/components/dashboard/orders-subnav";
import { FetchError } from "@/components/dashboard/fetch-error";
import { DateRangeFilters } from "@/components/ui/date-range-filters";
import { EmptyState } from "@/components/ui/empty-state";
import { RefundedText, SalesText, testOrdersNote } from "@/components/ui/sales-text";
import { PageHeader } from "@/components/ui/page-header";
import { ButtonLink } from "@/components/ui/button";

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const { from, to, tz } = await dayFilters(sp);

  const [{ data, error }, me] = await Promise.all([
    loadOrError(() => getFinancesOverview({ q, from, to, tz })),
    loadOrError(() => getMe()),
  ]);

  return (
    <div>
      <PageHeader
        title="Settlements"
        description="What each site has sold. Card balances and payouts are in your Stripe account."
      />
      <OrdersSubnav />

      <Suspense fallback={null}>
        <DateRangeFilters searchPlaceholder="Search sites…" />
      </Suspense>

      {error ? <FetchError title="Settlements unavailable" message={error} /> : null}

      {!error && data ? (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <Stat label="Sales, after refunds" value={<SalesText sales={data.sales} />} />
            <Stat label="Refunded" value={<RefundedText sales={data.sales} />} />
            <Stat label="Paid orders" value={String(data.orderCount)} />
          </div>
          {data.testOrderCount > 0 ? (
            <p className="-mt-2 mb-6 text-sm text-muted">
              {testOrdersNote(data.testOrderCount)}. x402 runs on a test network, so no real money was received.
            </p>
          ) : null}

          {data.sites.length === 0 ? (
            <EmptyState
              title="No settlement data"
              description="Sales volume appears once sites have orders."
              action={
                canCreateSite(me.data) ? (
                  <ButtonLink href="/dashboard/websites/new">Create website</ButtonLink>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="bg-surface-elevated text-muted">
                  <tr>
                    <th className="px-4 py-3 font-medium">Site</th>
                    <th className="px-4 py-3 font-medium">Sales, after refunds</th>
                    <th className="px-4 py-3 font-medium">Refunded</th>
                    <th className="px-4 py-3 font-medium">Paid orders</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sites.map((site) => (
                    <tr
                      key={site.siteId}
                      className="border-t border-border hover:bg-table-hover"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/orders/settlements/${site.siteSlug}`}
                          className="font-medium text-foreground hover:text-brand"
                        >
                          {site.siteName}
                        </Link>
                        {site.pendingCount > 0 ? (
                          <p className="text-xs text-warning-text">
                            {site.pendingCount} pending
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <SalesText sales={site.sales} />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted">
                        <RefundedText sales={site.sales} />
                      </td>
                      <td className="px-4 py-3 tabular-nums">{site.orderCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-foreground">{value}</p>
    </div>
  );
}
