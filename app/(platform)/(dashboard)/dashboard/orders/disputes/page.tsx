import Link from "next/link";
import { formatMinor } from "@markii/renderer/money";
import { DisputeBadge } from "@/components/dashboard/dispute-parts";
import { DisputeResultsCard, DisputeResultsOffer } from "@/components/dashboard/dispute-results";
import { FetchError } from "@/components/dashboard/fetch-error";
import { OrdersSubnav } from "@/components/dashboard/orders-subnav";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListFilters } from "@/components/ui/list-filters";
import { LocalDate, LocalDateTime } from "@/components/ui/local-date";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import type { DisputeListItem } from "@/lib/api/disputes";
import { firstParam, loadOrError, parseLimit, parsePage } from "@/lib/api/load";
import { canWriteBilling, reachesAllStores } from "@/lib/api/org";
import { getBillingAddon, getDisputeResults, getMe, listDisputes, listSites } from "@/lib/api/server";
import { DISPUTE_GROUPS, type DisputeGroup } from "@/lib/payments/dispute-state";

const GROUPS: Record<DisputeGroup, string> = { needs_reply: "Reply needed", waiting: "Waiting", over: "Finished" };

/** `/dashboard/orders/disputes` (§20, D165). Folds as the order list does: the deadline is never scrolled out of sight. */
export default async function DisputesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const asked = firstParam(sp.group);
  const group = DISPUTE_GROUPS.find((g) => g === asked);
  const siteId = Number(firstParam(sp.siteId)) || undefined;
  const [{ data, error }, sites, me] = await Promise.all([
    loadOrError(() => listDisputes({ group, siteId, page: parsePage(sp.page), limit: parseLimit(sp.limit) })),
    loadOrError(() => listSites({ limit: 100 })),
    loadOrError(() => getMe()),
  ]);
  const stores = sites.data?.items ?? [];
  /** Nothing about it for a store that has never had a dispute. */
  const any = data ? DISPUTE_GROUPS.some((g) => data.counts[g] > 0) : false;
  const hasAssist = me.data?.entitlements.addOns.chargebackAssist === true;
  const results = any && hasAssist ? await loadOrError(() => getDisputeResults({ siteId })) : null;
  const offer =
    any && !hasAssist && canWriteBilling(me.data?.role) && reachesAllStores(me.data?.storeIds)
      ? (await loadOrError(() => getBillingAddon("chargebackAssist"))).data?.availability.code === "available"
      : false;

  return (
    <div>
      <PageHeader
        title="Disputes"
        description="Card payments a customer has asked their bank to take back. Reply before the deadline, or you lose the money."
      />
      <OrdersSubnav />
      <ListFilters
        search={false}
        filters={[
          {
            key: "group",
            label: "All disputes",
            options: DISPUTE_GROUPS.map((g) => ({ value: g, label: data ? `${GROUPS[g]} (${data.counts[g]})` : GROUPS[g] })),
          },
          ...(stores.length > 1 ? [{ key: "siteId", label: "All stores", options: stores.map((s) => ({ value: String(s.id), label: s.name })) }] : []),
        ]}
      />

      {results?.data ? <DisputeResultsCard results={results.data} /> : null}
      {results?.error ? <FetchError title="Win rates unavailable" message={results.error} /> : null}
      {offer ? <DisputeResultsOffer /> : null}
      {error ? <FetchError title="Disputes unavailable" message={error} /> : null}
      {data && data.items.length === 0 ? (
        <EmptyState
          title={group || siteId ? "Nothing here" : "No disputes"}
          description={
            group || siteId
              ? "No dispute matches these filters."
              : "When a customer disputes a card payment with their bank, it appears here and Markii emails you."
          }
        />
      ) : null}
      {data && data.items.length > 0 ? (
        <>
          <ul className="divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
            {data.items.map((d) => (
              <Row key={d.id} dispute={d} />
            ))}
          </ul>
          <Pagination page={data.page} limit={data.limit} total={data.total} />
        </>
      ) : null}
    </div>
  );
}

function Row({ dispute: d }: { dispute: DisputeListItem }) {
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/dashboard/orders/disputes/${d.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
            {formatMinor(d.amountMinor, d.currency)} · {d.membership ? "Membership payment" : d.orderId ? `Order #${d.orderNumber}` : "Order from a deleted store"}
          </Link>
          <DisputeBadge state={d.state} />
          {d.livemode ? null : <Badge variant="info">Test payment</Badge>}
        </div>
        {d.reason ? <p className="mt-1 text-sm text-foreground">{d.reason}</p> : null}
        <p className="mt-1 text-sm text-muted wrap-anywhere">
          {[d.email, d.store?.name].filter(Boolean).map((t) => `${t} · `)}
          Opened <LocalDate value={d.openedAt} short />
        </p>
      </div>
      {d.replyBy ? (
        <p className="shrink-0 text-sm font-medium text-error-text sm:text-right">
          {d.appeal ? "Appeal by " : "Reply by "}
          <LocalDateTime value={d.replyBy} />
        </p>
      ) : null}
    </li>
  );
}
