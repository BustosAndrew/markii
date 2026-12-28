import { Suspense } from "react";
import { siteFinancesExportUrl } from "@/lib/api/finances";
import { getSiteFinances } from "@/lib/api/server";
import { dayFilters } from "@/lib/api/day-filters";
import { firstParam, loadOrError, parseLimit, parsePage } from "@/lib/api/load";
import type { Order } from "@/lib/api/types";
import { ExportCsv } from "@/components/dashboard/export-csv";
import { OrdersSubnav } from "@/components/dashboard/orders-subnav";
import { FinancesDetailFilters } from "@/components/dashboard/finances-detail-filters";
import { FetchError } from "@/components/dashboard/fetch-error";
import { TransactionsTable } from "@/components/dashboard/transactions-table";
import { EmptyState } from "@/components/ui/empty-state";
import { RefundedText, SalesText, testOrdersNote } from "@/components/ui/sales-text";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";

export default async function SettlementDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const { from, to, tz } = await dayFilters(sp);
  const statusRaw = firstParam(sp.status);
  const status =
    statusRaw === "pending" ||
    statusRaw === "success" ||
    statusRaw === "cancel" ||
    statusRaw === "failed"
      ? (statusRaw as Order["status"])
      : undefined;
  const page = parsePage(sp.page);
  const limit = parseLimit(sp.limit);

  const { data, error } = await loadOrError(() =>
    getSiteFinances(slug, { q, from, to, tz, status, page, limit }),
  );

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Settlement detail" description={slug} />
        <OrdersSubnav />
        <FetchError title="Settlements unavailable" message={error ?? "Not found"} />
      </div>
    );
  }

  const exportHref = siteFinancesExportUrl(slug, { q, from, to, tz, status });

  return (
    <div>
      <PageHeader
        title={data.site.name}
        description="Orders, sales, and CSV export."
        actions={
          <ExportCsv href={exportHref} total={data.transactions.total} />
        }
      />
      <OrdersSubnav />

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

      <Suspense fallback={null}>
        <FinancesDetailFilters />
      </Suspense>

      {data.transactions.items.length === 0 ? (
        <EmptyState
          title="No transactions"
          description="Orders will show here once agents check out or seed data loads."
        />
      ) : (
        <>
          <TransactionsTable orders={data.transactions.items} />
          <Suspense fallback={null}>
            <Pagination
              page={data.transactions.page}
              limit={data.transactions.limit}
              total={data.transactions.total}
            />
          </Suspense>
        </>
      )}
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
