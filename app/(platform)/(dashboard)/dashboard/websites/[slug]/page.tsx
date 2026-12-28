import Link from "next/link";
import { getMe, getSite, getSiteDomain, getSiteSummary, listLocations, listStaff, listStorefrontKeys } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import {
  accountTakesWrites,
  canEditCatalog,
  canEditSites,
  canExportStore,
  canManageTokens,
  canWriteOrg,
  reachesAllStores,
} from "@/lib/api/org";
import { storefrontAddress } from "@/lib/api/sites";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Sparkline } from "@/components/ui/charts";
import { SalesText, testOrdersNote } from "@/components/ui/sales-text";
import { PageHeader } from "@/components/ui/page-header";
import { FetchError } from "@/components/dashboard/fetch-error";
import { SiteControls } from "@/components/dashboard/site-controls";
import { SiteDomainCard } from "@/components/dashboard/site-domain";
import { siteStatus, storefrontsOffline } from "@/components/dashboard/site-status";
import { StockLocationsPanel } from "@/components/dashboard/stock-locations-panel";
import { StoreExportPanel } from "@/components/dashboard/store-export-panel";
import { StorefrontKeysPanel } from "@/components/dashboard/storefront-keys-panel";
import { WebsiteNav } from "@/components/dashboard/website-nav";
import { PAGE_VIEW_MONTHS } from "@/lib/retention";
import { canGetStoreMail } from "@/lib/store-mail";
import { x402Available } from "@/lib/x402-hold";

export default async function WebsiteDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const siteResult = await loadOrError(() =>
    getSite(slug),
  );

  if (siteResult.error || !siteResult.data) {
    return (
      <div>
        <PageHeader title="Website" description={`/${slug}`} />
        <FetchError
          title="Website not found"
          message={siteResult.error ?? "Not found"}
        />
      </div>
    );
  }

  const site = siteResult.data;
  const summaryResult = await loadOrError(() =>
    getSiteSummary(site.slug),
  );
  const summary = summaryResult.data;
  // Reads DNS live on the server, so the panel never shows a stale "verified".
  const domainResult = await loadOrError(() => getSiteDomain(site.slug));
  const me = await loadOrError(() => getMe());
  const canEdit = canEditSites(me.data);
  const onHold = me.data !== null && !accountTakesWrites(me.data);
  const offline = storefrontsOffline(me.data?.standing);
  const status = siteStatus(site.status, offline);
  const canKeys = canManageTokens(me.data?.role);
  const keysResult = canKeys
    ? await loadOrError(() => listStorefrontKeys(site.slug))
    : { data: null, error: null };
  const locationsResult = await loadOrError(() => listLocations(site.id));
  const staffResult = await loadOrError(() => listStaff());
  const showExport = canExportStore(me.data?.role);

  return (
    <div className="space-y-8">
      <WebsiteNav slug={site.slug} />
      <PageHeader
        title={site.name}
        description={storefrontAddress(site.storefrontUrl)}
        actions={
          <>
            <Badge variant={status.badge}>{status.label}</Badge>
            {site.storefrontUrl ? (
              <ButtonLink
                href={site.storefrontUrl}
                variant="secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                {offline ? "View store" : "View live"}
              </ButtonLink>
            ) : null}
            <ButtonLink href={`/dashboard/websites/${site.slug}/design`}>Edit design</ButtonLink>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryCard
          label={`Agent traffic, last ${PAGE_VIEW_MONTHS} months`}
          value={summary ? summary.traffic.total.toLocaleString() : "—"}
          detail={
            summary ? `${summary.traffic.last7d} in the last 7 days` : "Unavailable"
          }
          href={`/dashboard/analytics/${site.slug}`}
          trend={
            summary && summary.traffic.byDay.length > 1 ? (
              <Sparkline data={summary.traffic.byDay} />
            ) : null
          }
        />
        <SummaryCard
          label="Purchases"
          value={summary ? String(summary.purchases.count) : "—"}
          detail={
            summary
              ? `${summary.purchases.last7d} in the last 7 days`
              : "Unavailable"
          }
          href={`/dashboard/orders/settlements/${site.slug}`}
        />
        <SummaryCard
          label="Sales"
          value={summary ? <SalesText sales={summary.sales} /> : "—"}
          detail={summary ? (testOrdersNote(summary.testOrderCount) ?? "After refunds") : "Unavailable"}
          href={`/dashboard/orders/settlements/${site.slug}`}
        />
      </div>

      <SiteDomainCard
        site={site}
        state={domainResult.data ?? null}
        loadError={domainResult.error}
        canEdit={canEdit}
      />

      <StockLocationsPanel
        siteId={site.id}
        locations={locationsResult.data?.items ?? null}
        canEdit={canEditCatalog(me.data)}
        loadError={locationsResult.error}
      />

      <StorefrontKeysPanel
        siteId={site.id}
        keys={keysResult.data?.keys ?? null}
        canManage={canKeys}
        onHold={onHold}
        loadError={keysResult.error}
      />

      {showExport ? <StoreExportPanel siteId={site.id} onHold={me.data?.standing.state === "suspended"} /> : null}

      <SiteControls
        site={site}
        canEdit={canEdit}
        orderEmail={me.data?.org.billingEmail ?? null}
        offerX402={x402Available()}
        maxCartDays={me.data?.entitlements.abandonedCartMaxDays ?? null}
        people={
          staffResult.data?.items
            .filter((m) => canGetStoreMail(m, site.id))
            .map(({ id, name, email }) => ({ id, name, email })) ?? null
        }
        canChangeOrderEmail={canWriteOrg(me.data?.role) && reachesAllStores(me.data?.storeIds)}
      />
    </div>
  );
}

function SummaryCard({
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
      className="flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)] transition-colors hover:border-brand/30 hover:bg-hover-soft"
    >
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
        {value}
      </p>
      {trend ? <div className="mt-3">{trend}</div> : null}
      {/* pinned to the bottom so detail lines align across cards with and without a trend */}
      <p className="mt-auto pt-2 text-sm text-muted">{detail}</p>
    </Link>
  );
}
