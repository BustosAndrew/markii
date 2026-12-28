import Link from "next/link";
import { getMe, listCustomers, listSites } from "@/lib/api/server";
import { canExportStore } from "@/lib/api/org";
import { dayFilters } from "@/lib/api/day-filters";
import { firstParam, loadOrError, parseLimit, parsePage } from "@/lib/api/load";
import { formatMinor } from "@markii/renderer/money";
import { ExportCustomers } from "@/components/dashboard/export-customers";
import { FetchError } from "@/components/dashboard/fetch-error";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListFilters } from "@/components/ui/list-filters";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { LocalDate } from "@/components/ui/local-date";

/**
 * `/dashboard/customers` (§18.3).
 *
 * `ordersCount` and `spent` are **derived by the API, never stored** — a
 * denormalised total drifts after the first refund, and then this list disagrees
 * with the orders list. `spent` is per currency, each formatted as its own (D31).
 */
export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const siteIdRaw = firstParam(sp.siteId);
  const siteId = siteIdRaw ? Number(siteIdRaw) : undefined;
  const { from, to, tz } = await dayFilters(sp);
  const page = parsePage(sp.page);
  const limit = parseLimit(sp.limit);

  const filters = { q, siteId, from, to, tz };

  const [customers, sites, me] = await Promise.all([
    loadOrError(() => listCustomers({ ...filters, page, limit })),
    loadOrError(() => listSites({ limit: 100 })),
    loadOrError(() => getMe()),
  ]);

  const filtered = Boolean(q || siteId || from || to);
  // Suspended by Markii. An unpaid or closed account may still take its data (D70).
  const canExport = canExportStore(me.data?.role) && me.data?.standing.state !== "suspended";

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Everyone who has ordered from or created an account at one of your stores."
        actions={
          canExport && customers.data && customers.data.items.length > 0 ? (
            // The same filters as the list, so the file matches this screen.
            <ExportCustomers filters={filters} total={customers.data.total} />
          ) : undefined
        }
      />

      <ListFilters
        searchPlaceholder="Search email or name…"
        dateRange
        filters={
          sites.data && sites.data.items.length > 1
            ? [
                {
                  key: "siteId",
                  label: "Store",
                  options: sites.data.items.map((s) => ({
                    value: String(s.id),
                    label: s.name,
                  })),
                },
              ]
            : undefined
        }
      />

      {!customers.data ? (
        <FetchError message={customers.error ?? "Customers could not be loaded."} />
      ) : customers.data.items.length === 0 ? (
        <EmptyState
          title={filtered ? "No customers matched" : "No customers yet"}
          description={
            filtered
              ? "Try a different email, name, store or date."
              : "A customer record appears the first time someone orders or creates an account at one of your stores."
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-sm)]">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-border">
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Marketing</th>
                  <th className="px-4 py-3 font-medium">Orders</th>
                  <th className="px-4 py-3 font-medium">Total spent</th>
                  <th className="px-4 py-3 font-medium">First seen</th>
                </tr>
              </thead>
              <tbody>
                {customers.data.items.map((c) => {
                  const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
                  return (
                    <tr key={c.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/customers/${c.id}`}
                          className="font-medium text-foreground hover:text-brand"
                        >
                          {c.email}
                        </Link>
                        {name ? <div className="text-xs text-muted">{name}</div> : null}
                      </td>
                      <td className="px-4 py-3">
                        {/*
                          Consent is given, never assumed (§18.3), so the absent
                          case is shown as absent rather than as a quiet "no".
                        */}
                        {c.acceptsMarketing ? (
                          <Badge variant="success">Opted in</Badge>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">{c.ordersCount}</td>
                      <td className="px-4 py-3 tabular-nums text-foreground">
                        {c.spent.length === 0 ? "—" : c.spent.map((s) => formatMinor(s.minor, s.currency)).join(", ")}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        <LocalDate value={c.createdAt} short />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination
            page={customers.data.page}
            limit={customers.data.limit}
            total={customers.data.total}
          />
        </>
      )}
    </div>
  );
}
