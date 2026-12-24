import { getMe, listSites } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { canEditSites, orgWideBlock } from "@/lib/api/org";
import { CreateWebsiteWizard } from "@/components/dashboard/create-website-wizard";
import { FetchError } from "@/components/dashboard/fetch-error";
import { ErrorState } from "@/components/ui/error-state";
import { tenantBaseUrl } from "@/lib/api";
import { SLUG_MARK, storefrontAddress } from "@/lib/api/sites";

export default async function NewWebsitePage() {
  const [sitesResult, meResult] = await Promise.all([
    loadOrError(() => listSites({ limit: 100, sort: "name" })),
    loadOrError(() => getMe()),
  ]);

  /**
   * The organization's currency prices hand-added and template products. Any
   * three-letter code works now that display and checkout both read
   * `priceCents` in the currency's own minor unit (D49).
   */
  const orgCurrency = meResult.data?.org.currency?.toUpperCase() ?? "USD";
  const usable = /^[A-Z]{3}$/.test(orgCurrency);

  if (!meResult.data) {
    return <FetchError title="Cannot create a website" message={meResult.error ?? "Your permissions could not be loaded."} />;
  }

  const blocked = orgWideBlock(canEditSites(meResult.data), meResult.data?.storeIds);
  if (blocked) {
    // No Retry: trying again cannot change a role or lift a hold.
    return <ErrorState title="Cannot create a website" message={blocked} />;
  }

  return (
    <CreateWebsiteWizard
      sites={sitesResult.data?.items ?? []}
      orgCurrency={usable ? orgCurrency : "USD"}
      // The server's own rule for where a new store will live — a subdomain of ROOT_DOMAIN,
      // or the /_sites path where subdomains do not serve (localhost, *.vercel.app).
      addressTemplate={storefrontAddress(tenantBaseUrl(SLUG_MARK))}
    />
  );
}
