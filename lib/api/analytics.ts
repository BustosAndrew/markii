import { apiGet } from "./client";
import type { Paginated } from "./types";

export type { SalesFunnel, SearchTermRow, SourceRow, StoreSearches, ViewedProduct } from "../analytics/funnel";
import type { SalesFunnel, StoreSearches } from "../analytics/funnel";

export type AnalyticsOverview = {
  total: number;
  byDay: { date: string; count: number }[];
  byAgent: { agentName: string; count: number }[];
  sites: {
    siteId: number;
    siteName: string;
    siteSlug: string;
    total: number;
    last7d: number;
    /** null when the site has no traffic in range */
    topAgent: string | null;
  }[];
};

export type AnalyticsProductRow = {
  productId: number;
  name: string;
  slug: string;
  views: number;
  agents: { agentName: string; views: number }[];
};

export type AnalyticsSiteDetail = {
  site: { id: number; name: string; slug: string };
  total: number;
  byDay: { date: string; count: number }[];
  byAgent: { agentName: string; count: number }[];
  products: Paginated<AnalyticsProductRow>;
};

export type AnalyticsQuery = {
  q?: string;
  from?: string;
  to?: string;
  /** Whose days `from` and `to` are. UTC when left out. */
  tz?: string;
  page?: number;
  limit?: number;
};

export function getAnalyticsOverview(
  query?: Pick<AnalyticsQuery, "q" | "from" | "to" | "tz">,
  init?: RequestInit,
) {
  return apiGet<AnalyticsOverview>("/api/analytics/overview", query, init);
}

export function getSiteAnalytics(
  idOrSlug: string,
  query?: AnalyticsQuery,
  init?: RequestInit,
) {
  return apiGet<AnalyticsSiteDetail>(
    `/api/analytics/sites/${encodeURIComponent(idOrSlug)}`,
    query,
    init,
  );
}

export type SalesAnalyticsQuery = { siteId?: number; from?: string; to?: string; tz?: string };

/**
 * ✅ LIVE — sales analytics (§14, D161).
 *
 * `stages: null` and `total: null` mean *not measured yet*, never zero. `countedFrom`
 * is set when the period starts later than asked because counting did: say so. A
 * null `source` is "not known"; most sales are, and the screen says why.
 */
export function getSalesFunnel(query?: SalesAnalyticsQuery, init?: RequestInit) {
  return apiGet<SalesFunnel>("/api/analytics/funnel", query, init);
}

export function getStoreSearches(query?: SalesAnalyticsQuery, init?: RequestInit) {
  return apiGet<StoreSearches>("/api/analytics/searches", query, init);
}
