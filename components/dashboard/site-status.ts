import type { AccountStanding } from "@/lib/api/billing";
import type { SiteStatus } from "@/lib/api/types";

/**
 * Whether the account's standing has taken its storefronts down. Mirrors
 * `storefrontHeld` in `lib/billing/standing.ts`: a failing payment holds changes
 * for two weeks before it reaches the storefront.
 */
export function storefrontsOffline(standing: AccountStanding | null | undefined): boolean {
  if (!standing) return false;
  return (
    standing.state === "suspended" ||
    standing.state === "closed" ||
    standing.state === "expired" ||
    (standing.state === "past_due" && standing.dunning.holds.storefront)
  );
}

const STATUS = {
  live: { label: "live", badge: "success", tone: "live" },
  draft: { label: "draft", badge: "neutral", tone: "draft" },
  paused: { label: "paused", badge: "warning", tone: "paused" },
  offline: { label: "offline", badge: "error", tone: "error" },
} as const;

/**
 * What to call a site. Its own status stays `live` through an account hold, so
 * that it comes back by itself; shown alone, it would say a store is open
 * while shoppers are being turned away.
 */
export function siteStatus(status: SiteStatus, offline: boolean) {
  return STATUS[status === "live" && offline ? "offline" : status];
}
