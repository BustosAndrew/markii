import { getMe, listMembershipTiers, listSites } from "@/lib/api/server";
import { canEditCommerce } from "@/lib/api/org";
import { firstParam, loadOrError } from "@/lib/api/load";
import { MembershipTiers } from "@/components/dashboard/membership-tiers";
import { FetchError } from "@/components/dashboard/fetch-error";
import { PageHeader } from "@/components/ui/page-header";

/**
 * `/dashboard/memberships` (§18.9).
 *
 * Membership tiers gate products and are conferred by buying one. This screen is
 * the merchant's side of that: what exists, how many people hold it, and how
 * much of the catalogue it unlocks.
 *
 * Counts come from the API computed per request, never stored — a membership
 * lapses by the clock and nothing here schedules a job to notice, so a cached
 * "active members" figure would drift upward forever.
 */
export default async function MembershipsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const siteIdRaw = firstParam(sp.siteId);
  const siteId = siteIdRaw ? Number(siteIdRaw) : undefined;

  const [tiers, sites, me] = await Promise.all([
    loadOrError(() => listMembershipTiers(siteId ? { siteId } : undefined)),
    loadOrError(() => listSites({ limit: 100 })),
    loadOrError(() => getMe()),
  ]);

  return (
    <div>
      <PageHeader
        title="Memberships"
        description="When members stop renewing, they keep access through their paid term. If a renewal payment fails, they also keep the grace period you set on the tier. Revoking a membership ends access and cancels its subscription immediately."
      />

      {tiers.data ? (
        <MembershipTiers
          key={siteId ?? "all"}
          canEdit={canEditCommerce(me.data)}
          tiers={tiers.data.items}
          sites={(sites.data?.items ?? []).map((s) => ({ id: s.id, name: s.name }))}
          selectedSiteId={siteId ?? null}
        />
      ) : (
        <FetchError message={tiers.error ?? "Membership tiers could not be loaded."} />
      )}
    </div>
  );
}
