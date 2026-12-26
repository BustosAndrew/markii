import Link from "next/link";
import { getMe, getOverview, getReadinessOverview, getSetupStatus } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { canCreateSite, reachesAllStores } from "@/lib/api/org";
import type { ReadinessReport } from "@/lib/api/readiness";
import type { SetupChecklist } from "@/lib/api/setup";
import { isPlannedError } from "@/lib/api/planned";
import { ApiClientError } from "@/lib/api/types";
import { ReadinessCard } from "@/components/dashboard/readiness-card";
import {
  SetupChecklistCard,
  SetupChecklistError,
} from "@/components/dashboard/setup-checklist";
import { siteStatus, storefrontsOffline } from "@/components/dashboard/site-status";
import { ButtonLink } from "@/components/ui/button";
import { BarChart, DaySparkBars, Sparkline } from "@/components/ui/charts";
import { EmptyState } from "@/components/ui/empty-state";
import { SalesText, testOrdersNote } from "@/components/ui/sales-text";
import { PageHeader } from "@/components/ui/page-header";
import { PAGE_VIEW_MONTHS } from "@/lib/retention";
import { OverviewError } from "./overview-error";

export default async function DashboardOverviewPage() {
  let data: Awaited<ReturnType<typeof getOverview>> | null = null;
  let errorMessage: string | null = null;
  let readinessReport: ReadinessReport | null = null;
  let readinessPlanned = false;
  let readinessError: string | null = null;
  let setup: SetupChecklist | null = null;
  let setupError: string | null = null;

  const me = await loadOrError(() => getMe());
  const canCreate = canCreateSite(me.data);
  const liveLabel = siteStatus("live", storefrontsOffline(me.data?.standing)).label;

  try {
    data = await getOverview();
  } catch (err) {
    if (err instanceof ApiClientError) {
      errorMessage = err.message;
    } else if (err instanceof Error) {
      errorMessage = err.message;
    } else {
      errorMessage = "Could not reach the overview API.";
    }
  }

  try {
    readinessReport = await getReadinessOverview();
  } catch (err) {
    if (isPlannedError(err)) {
      readinessPlanned = true;
    } else if (err instanceof Error) {
      readinessError = err.message;
    } else {
      readinessError = "Could not reach the readiness API.";
    }
  }

  try {
    setup = await getSetupStatus();
  } catch (err) {
    if (err instanceof ApiClientError) {
      setupError = err.message;
    } else if (err instanceof Error) {
      setupError = err.message;
    } else {
      setupError = "Could not load setup status.";
    }
  }

  // By orders, because amounts in different currencies cannot be ranked.
  const topSites = (data?.finances.bySite ?? [])
    .filter((s) => s.orderCount > 0)
    .sort((a, b) => b.orderCount - a.orderCount)
    .slice(0, 5);

  return (
    <div>
      <PageHeader
        title="Overview"
        description={
          reachesAllStores(me.data?.storeIds)
            ? "Sites, agent traffic, and sales across your Markii stores."
            : "Sites, agent traffic, and sales for the stores you can access."
        }
        actions={
          canCreate && data && data.sites.total !== 0 ? (
            <ButtonLink href="/dashboard/websites/new">New website</ButtonLink>
          ) : undefined
        }
      />

      {errorMessage ? <OverviewError message={errorMessage} /> : null}

      <div className="space-y-6">
        {setup ? <SetupChecklistCard checklist={setup} /> : null}
        {setupError ? <SetupChecklistError message={setupError} /> : null}

      {!errorMessage && data && data.sites.total === 0 && !setup?.firstRun ? (
        <EmptyState
          title="No websites yet"
          description="Create a site to import a catalog and deploy an agent-readable storefront."
          action={
            canCreate ? (
              <ButtonLink href="/dashboard/websites/new">Create website</ButtonLink>
            ) : undefined
          }
        />
      ) : null}

      {!errorMessage && data && data.sites.total > 0 ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              label="Sites"
              value={String(data.sites.total)}
              detail={`${data.sites.live} ${liveLabel} · ${data.sites.draft} draft · ${data.sites.paused} paused`}
              href="/dashboard/websites"
            />
            <StatTile
              label={`Agent traffic, last ${PAGE_VIEW_MONTHS} months`}
              value={data.traffic.total.toLocaleString()}
              detail={`${data.traffic.last7d.toLocaleString()} in the last 7 days`}
              href="/dashboard/analytics"
              trend={<Sparkline data={data.traffic.byDay} />}
            />
            <StatTile
              label="Total sales, after refunds"
              value={<SalesText sales={data.finances.sales} />}
              detail={[
                `${data.finances.orderCount.toLocaleString("en-US")} paid ${data.finances.orderCount === 1 ? "order" : "orders"}`,
                testOrdersNote(data.finances.testOrderCount),
              ]
                .filter(Boolean)
                .join(" · ")}
              href="/dashboard/orders/settlements"
            />
            {canCreate ? <CreateSiteCard /> : null}
          </div>

          <ReadinessCard
            report={readinessReport}
            planned={readinessPlanned}
            error={readinessError}
          />

          <div className="grid gap-4 lg:grid-cols-3">
            <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)] lg:col-span-2">
              <div className="mb-4 flex items-baseline justify-between gap-3">
                <h2 className="text-sm font-medium text-foreground">
                  Agent traffic, last 14 days
                </h2>
                <Link
                  href="/dashboard/analytics"
                  className="text-sm text-muted hover:text-brand"
                >
                  All analytics →
                </Link>
              </div>
              <DaySparkBars data={data.traffic.byDay} />
            </section>

            <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
              <h2 className="mb-4 text-sm font-medium text-foreground">
                Which agents are visiting
              </h2>
              <BarChart
                data={data.traffic.topAgents.map((a) => ({
                  label: a.agentName,
                  count: a.count,
                }))}
                emptyLabel="No agent traffic recorded yet."
              />
            </section>
          </div>

          <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-medium text-foreground">
                Sales by site
              </h2>
              <Link
                href="/dashboard/orders/settlements"
                className="text-sm text-muted hover:text-brand"
              >
                All settlements →
              </Link>
            </div>
            {topSites.length === 0 ? (
              <p className="text-sm text-muted">
                No paid orders yet.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {topSites.map((site) => (
                  <li key={site.siteId}>
                    <Link
                      href={`/dashboard/orders/settlements/${site.siteSlug}`}
                      className="-mx-2 flex items-center justify-between gap-3 rounded-[var(--radius-control)] px-2 py-2.5 hover:bg-hover-soft"
                    >
                      <span className="truncate text-sm font-medium text-foreground">
                        {site.siteName}
                      </span>
                      <span className="shrink-0 text-sm tabular-nums text-foreground">
                        <SalesText sales={site.sales} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  detail,
  href,
  trend,
}: {
  label: string;
  value: React.ReactNode;
  detail: React.ReactNode;
  href: string;
  trend?: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)] transition-colors hover:border-brand/30 hover:bg-hover-soft"
    >
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
        {value}
      </p>
      {trend ? <div className="mt-3">{trend}</div> : null}
      {/* pinned to the bottom so detail lines align across tiles with and without a trend */}
      <p className="mt-auto pt-2 text-sm text-muted">{detail}</p>
    </Link>
  );
}

function CreateSiteCard() {
  return (
    <Link
      href="/dashboard/websites/new"
      className="flex flex-col justify-between rounded-[var(--radius-card)] border border-dashed border-border bg-surface-elevated p-5 transition-colors hover:border-brand/40 hover:bg-hover-soft"
    >
      <p className="text-sm text-muted">Get started</p>
      <div>
        <p className="text-lg font-semibold tracking-tight text-foreground">
          Create a website
        </p>
        <p className="mt-1 text-sm text-muted">
          Import a catalog and deploy for agents.
        </p>
      </div>
    </Link>
  );
}
