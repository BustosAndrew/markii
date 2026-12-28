import { apiGet, buildQuery } from "./client";
import type { Order, Paginated, Sales } from "./types";

export type FinancesOverview = Sales & {
  sites: (Sales & { siteId: number; siteName: string; siteSlug: string; pendingCount: number })[];
};

/** The totals follow `from` and `to`, and no other filter. */
export type FinancesSiteDetail = Sales & {
  site: { id: number; name: string; slug: string };
  transactions: Paginated<Order>;
};

export type FinancesQuery = {
  q?: string;
  from?: string;
  to?: string;
  /** The time zone a date-only `from` and `to` are days in. UTC without it. */
  tz?: string;
  status?: Order["status"];
  page?: number;
  limit?: number;
};

export function getFinancesOverview(
  query?: Pick<FinancesQuery, "q" | "from" | "to" | "tz">,
  init?: RequestInit,
) {
  return apiGet<FinancesOverview>("/api/finances/overview", query, init);
}

export function getSiteFinances(
  idOrSlug: string,
  query?: FinancesQuery,
  init?: RequestInit,
) {
  return apiGet<FinancesSiteDetail>(
    `/api/finances/sites/${encodeURIComponent(idOrSlug)}`,
    query,
    init,
  );
}

export function siteFinancesExportUrl(
  idOrSlug: string,
  query?: Omit<FinancesQuery, "page" | "limit">,
) {
  return `/api/finances/sites/${encodeURIComponent(idOrSlug)}/export${buildQuery(query)}`;
}

/** `getOrder` lives in ./orders — the detail response is far more than an `Order`. */
