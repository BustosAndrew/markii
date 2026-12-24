import { accountTakesWrites, canEditSites, canWriteBilling, reachesAllStores } from "@/lib/api/org";
import { firstParam, loadOrError } from "@/lib/api/load";
import { getMarketplaceTheme, getMe, listSites } from "@/lib/api/server";
import { FetchError } from "@/components/dashboard/fetch-error";
import { MarketplaceNav } from "@/components/dashboard/marketplace-nav";
import { MarketplaceThemeActions } from "@/components/dashboard/marketplace-theme-actions";
import { marketplacePriceLabel } from "@/components/dashboard/marketplace-theme-card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";

export default async function MarketplaceThemePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const purchaseRaw = firstParam((await searchParams).purchase);
  const purchaseId = purchaseRaw && /^\d+$/.test(purchaseRaw) ? Number(purchaseRaw) : undefined;

  const [themeResult, me, sitesResult] = await Promise.all([
    loadOrError(() => getMarketplaceTheme(slug)),
    loadOrError(() => getMe()),
    loadOrError(() => listSites({ limit: 100, sort: "name" })),
  ]);

  if (themeResult.error || !themeResult.data) {
    return (
      <div>
        <MarketplaceNav />
        <PageHeader title="Theme" />
        <FetchError title="Theme not found" message={themeResult.error ?? "Not found"} />
      </div>
    );
  }

  const theme = themeResult.data;
  // Buying and installing are held with every other change; only Markii's own billing stays open.
  const canBuy =
    !!me.data && canWriteBilling(me.data.role) && reachesAllStores(me.data.storeIds) && accountTakesWrites(me.data);
  const canInstall = canEditSites(me.data);
  const sites = (sitesResult.data?.items ?? []).map((s) => ({ id: s.id, name: s.name, slug: s.slug }));

  return (
    <div>
      <MarketplaceNav />
      <PageHeader
        title={theme.name}
        description={theme.designer.name}
        actions={
          <p className="text-base font-medium text-foreground">{marketplacePriceLabel(theme.priceMinor, theme.currency, theme.licenceOptions.length)}</p>
        }
      />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          {theme.previewImages.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {theme.previewImages.map((url) => (
                // Preview URLs are opaque storage links.
                // eslint-disable-next-line @next/next/no-img-element
                <img key={url} src={url} alt="" className="w-full rounded-[var(--radius-card)] border border-border object-cover" />
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            {theme.free ? <Badge variant="info">Free</Badge> : null}
            {theme.yours ? <Badge variant="neutral">Yours</Badge> : null}
            {theme.owned && !theme.yours && !theme.free ? <Badge variant="success">Owned</Badge> : null}
          </div>
          {theme.summary ? <p className="text-sm leading-6 text-foreground">{theme.summary}</p> : null}
          {theme.description ? (
            <div className="whitespace-pre-wrap text-sm leading-6 text-muted">{theme.description}</div>
          ) : null}
          {theme.demoUrl ? (
            <a href={theme.demoUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-foreground underline-offset-2 hover:underline">
              See it live
            </a>
          ) : null}
        </div>
        <aside className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
          {!theme.free ? (
            <p className="text-sm text-muted">
              {marketplacePriceLabel(theme.priceMinor, theme.currency, theme.licenceOptions.length)}. Paid to {theme.designer.name}. Markii takes nothing.
            </p>
          ) : (
            <p className="text-sm text-muted">Free. Installs into a store&apos;s draft.</p>
          )}
          <MarketplaceThemeActions
            theme={theme}
            sites={sites}
            canBuy={canBuy}
            canInstall={canInstall}
            purchaseId={purchaseId}
          />
        </aside>
      </div>
    </div>
  );
}
