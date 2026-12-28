import "server-only";
import { cache } from "react";
import type { DisputeEvidence, DisputeListItem, DisputeResults, DisputesQuery, DisputesResponse } from "./disputes";
import { GET as adminOrgGET } from "@/app/api/admin/orgs/[id]/route";
import { GET as adminOrgsGET } from "@/app/api/admin/orgs/route";
import { GET as adminOverviewGET } from "@/app/api/admin/overview/route";
import { GET as adminSignupsGET } from "@/app/api/admin/signups/route";
import { GET as adminMarketplaceGET } from "@/app/api/admin/marketplace/route";
import { GET as adminMarketplaceListingGET } from "@/app/api/admin/marketplace/[id]/route";
import { GET as marketplaceListingsGET } from "@/app/api/marketplace/listings/route";
import { GET as marketplaceThemeGET } from "@/app/api/marketplace/themes/[slug]/route";
import { GET as marketplaceThemesGET } from "@/app/api/marketplace/themes/route";
import { GET as agentsGET } from "@/app/api/agents/route";
import { GET as analyticsFunnelGET } from "@/app/api/analytics/funnel/route";
import { GET as analyticsSearchesGET } from "@/app/api/analytics/searches/route";
import { GET as channelsGET } from "@/app/api/channels/route";
import { GET as testRunsGET } from "@/app/api/test-lab/runs/route";
import { GET as testScenariosGET } from "@/app/api/test-lab/scenarios/route";
import { GET as analyticsOverviewGET } from "@/app/api/analytics/overview/route";
import { GET as analyticsSiteGET } from "@/app/api/analytics/sites/[idOrSlug]/route";
import { GET as billingUsageGET } from "@/app/api/billing/usage/route";
import { GET as digitalAssetsGET } from "@/app/api/digital-assets/route";
import { GET as taxSettingsGET } from "@/app/api/settings/tax/route";
import { GET as inventoryLevelsGET } from "@/app/api/inventory/levels/route";
import { GET as locationsGET } from "@/app/api/locations/route";
import { GET as shippingZonesGET } from "@/app/api/shipping/zones/route";
import { GET as productVariantsGET } from "@/app/api/products/[idOrSlug]/variants/route";
import { GET as billingPlansGET } from "@/app/api/billing/plans/route";
import { GET as billingSubscriptionGET } from "@/app/api/billing/subscription/route";
import { GET as billingInvoicesGET } from "@/app/api/billing/invoices/route";
import { GET as billingInvoiceGET } from "@/app/api/billing/invoices/[id]/route";
import { GET as billingAddonGET } from "@/app/api/billing/addons/[addon]/route";
import { GET as mfaStatusGET } from "@/app/api/auth/mfa/route";
import { GET as categoriesGET } from "@/app/api/categories/route";
import { GET as categoryGET } from "@/app/api/categories/[idOrSlug]/route";
import { GET as emailSettingsGET } from "@/app/api/settings/email/route";
import { GET as financesOverviewGET } from "@/app/api/finances/overview/route";
import { GET as financesSiteGET } from "@/app/api/finances/sites/[idOrSlug]/route";
import { GET as integrationsGET } from "@/app/api/integrations/route";
import { GET as paymentsGET } from "@/app/api/payments/route";
import { GET as disputesGET } from "@/app/api/disputes/route";
import { GET as disputeResultsGET } from "@/app/api/disputes/results/route";
import { GET as disputeGET } from "@/app/api/disputes/[id]/route";
import { GET as disputeEvidenceGET } from "@/app/api/disputes/[id]/evidence/route";
import { GET as ordersGET } from "@/app/api/orders/route";
import { GET as pendingPaymentsGET } from "@/app/api/orders/pending-payments/route";
import { GET as orderGET } from "@/app/api/orders/[id]/route";
import { GET as overviewGET } from "@/app/api/overview/route";
import { GET as collectionsGET } from "@/app/api/collections/route";
import { GET as customersGET } from "@/app/api/customers/route";
import { GET as discountsGET } from "@/app/api/discounts/route";
import { GET as discountGET } from "@/app/api/discounts/[id]/route";
import { GET as customerGET } from "@/app/api/customers/[id]/route";
import { GET as customerOrdersGET } from "@/app/api/customers/[id]/orders/route";
import { GET as customerMembershipsGET } from "@/app/api/customers/[id]/memberships/route";
import { GET as meGET } from "@/app/api/me/route";
import { GET as setupGET } from "@/app/api/setup/route";
import { GET as orgAuditGET } from "@/app/api/org/audit/route";
import { GET as orgSessionsGET } from "@/app/api/org/sessions/route";
import { GET as staffGET } from "@/app/api/org/staff/route";
import { GET as invitationsGET } from "@/app/api/invitations/route";
import { GET as invitationGET } from "@/app/api/invitations/[id]/route";
import { GET as tokensGET } from "@/app/api/org/tokens/route";
import { GET as membershipTiersGET } from "@/app/api/memberships/tiers/route";
import { GET as productsGET } from "@/app/api/products/route";
import { GET as productGET } from "@/app/api/products/[idOrSlug]/route";
import { GET as readinessOverviewGET } from "@/app/api/readiness/overview/route";
import { GET as readinessIssuesGET } from "@/app/api/readiness/issues/route";
import { GET as sitesGET } from "@/app/api/sites/route";
import { GET as siteGET } from "@/app/api/sites/[idOrSlug]/route";
import { GET as siteSummaryGET } from "@/app/api/sites/[idOrSlug]/summary/route";
import { GET as siteDomainGET } from "@/app/api/sites/[idOrSlug]/domain/route";
import { GET as storefrontKeysGET } from "@/app/api/sites/[idOrSlug]/storefront-keys/route";
import { GET as siteFormsGET } from "@/app/api/sites/[idOrSlug]/forms/route";
import { GET as siteFormGET } from "@/app/api/sites/[idOrSlug]/forms/[formId]/route";
import { GET as formSubmissionsGET } from "@/app/api/sites/[idOrSlug]/form-submissions/route";
import { GET as formBlocklistGET } from "@/app/api/sites/[idOrSlug]/form-blocklist/route";
import { GET as blogPostsGET } from "@/app/api/sites/[idOrSlug]/blog/posts/route";
import { GET as blogPostGET } from "@/app/api/sites/[idOrSlug]/blog/posts/[postId]/route";
import { GET as redirectsGET } from "@/app/api/sites/[idOrSlug]/redirects/route";
import { GET as translationsGET } from "@/app/api/sites/[idOrSlug]/translations/route";
import { GET as translationEntityGET } from "@/app/api/sites/[idOrSlug]/translations/[kind]/[entityId]/route";
import { GET as builderSiteGET } from "@/app/api/builder/sites/[idOrSlug]/route";
import { GET as builderPageGET } from "@/app/api/builder/sites/[idOrSlug]/pages/[pageId]/route";
import { GET as collectionGET } from "@/app/api/collections/[idOrHandle]/route";
import { GET as orgDomainsGET } from "@/app/api/settings/domains/route";
import { buildQuery, type QueryValue } from "./client";
import type { InvitationDetail, MyInvitations } from "./invitations";
import type {
  Addon,
  AddonResponse,
  InvoiceDetail,
  InvoicesResponse,
  PlansResponse,
  SubscriptionResponse,
  UsageResponse,
} from "./billing";
import type { MfaStatus } from "./mfa";
import type { TaxSettings, ShippingZone } from "./tax-shipping";
import type { DigitalAssetList } from "./delivery";
import type { InventoryLevels, Location, VariantMatrix } from "./commerce";
import type { EmailSettings } from "./email";
import type { CustomerMembership, MembershipTier } from "./memberships";
import type { Collection, Customer, Discount, DiscountDetail } from "./commerce";
import type { BlogPost, BlogPostSummary, PostStatus } from "./blog";
import type { BlocklistEntry, FormSubmissionItem, StoreForm } from "./forms";
import type { Redirect } from "./redirects";
import type {
  MeResponse,
  OrgAuditEntry,
  OrgAuditFilters,
  ScopedToken,
  SessionRecord,
  StaffMember,
} from "./org";
import type { OrderDetail, OrdersQuery, OrdersResponse, PendingPaymentsResponse } from "./orders";
import type { ReadinessIssue, ReadinessReport } from "./readiness";
import type { SetupChecklist } from "./setup";
import type {
  AnalyticsOverview,
  AnalyticsQuery,
  AnalyticsSiteDetail,
  SalesAnalyticsQuery,
  SalesFunnel,
  StoreSearches,
} from "./analytics";
import type { AgentDirectory } from "./agents";
import type { Channel } from "./channels";
import type { TestRun, TestScenarios } from "./test-lab";
import type { FinancesOverview, FinancesQuery, FinancesSiteDetail } from "./finances";
import type { IntegrationsResponse } from "./integrations";
import type { PaymentsResponse } from "./payments";
import type { CategoriesQuery } from "./categories";
import type { ProductsQuery } from "./products";
import type { SiteSummary, SitesQuery } from "./sites";
import type { OrgDomains, SiteDomain } from "./domains";
import type {
  ListingStatus,
  MarketplaceTheme,
  ReviewListing,
  ReviewListingDetail,
  ThemeListing,
} from "./marketplace";
import type { StorefrontKey } from "./storefront-keys";
import type { EntityTranslations, TranslationKind, TranslationOverview } from "./translations";
import type { DesignSummary, PageDocument } from "./builder";
import type {
  PlatformOrgList,
  PlatformOrgListQuery,
  PlatformOrgView,
  PlatformOverview,
  PlatformSignups,
} from "./admin";
import {
  ApiClientError,
  type Category,
  type Order,
  type OverviewResponse,
  type Paginated,
  type Product,
  type Site,
} from "./types";

/**
 * Server components call the route handlers in-process instead of over HTTP.
 * Same code path as a real request — so response shapes stay identical to the
 * documented contract — but without the server issuing a request to itself,
 * which doubled the work per render and forced an on-demand route compile in dev.
 *
 * Client components still use the fetch-based client in ./client.
 */
type Handler = (
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<Response>;

async function call<T>(
  handler: Handler,
  path: string,
  query?: Record<string, QueryValue>,
  params: Record<string, string> = {},
): Promise<T> {
  const url = `http://internal${path}${buildQuery(query)}`;
  const res = await handler(new Request(url), { params: Promise.resolve(params) });

  if (!res.ok) {
    let code = "INTERNAL";
    let message = res.statusText || "Request failed";
    let details: unknown | undefined;
    try {
      const body = await res.json();
      if (body?.error) {
        code = body.error.code ?? code;
        message = body.error.message ?? message;
        details = body.error.details;
      }
    } catch {
      // non-JSON error body
    }
    throw new ApiClientError(res.status, code, message, details);
  }

  // round-trip through JSON so Dates serialise exactly as they would over HTTP
  return (await res.json()) as T;
}

export const getOverview = () => call<OverviewResponse>(overviewGET, "/api/overview");

export const listSites = (query?: SitesQuery) =>
  call<Paginated<Site>>(sitesGET, "/api/sites", query as Record<string, QueryValue>);

export const getSite = (idOrSlug: string) =>
  call<Site>(siteGET, `/api/sites/${idOrSlug}`, undefined, { idOrSlug });

export const getSiteSummary = (idOrSlug: string) =>
  call<SiteSummary>(siteSummaryGET, `/api/sites/${idOrSlug}/summary`, undefined, {
    idOrSlug,
  });

/**
 * Custom domain status. Reads DNS live, so it is a slower call than the rest of
 * this file — deliberately: a cached "verified" is a claim about the present
 * that nobody re-tested, and this is the surface where being wrong means telling
 * a merchant their storefront is reachable when it is not.
 */
export const getSiteDomain = (idOrSlug: string) =>
  call<SiteDomain>(siteDomainGET, `/api/sites/${idOrSlug}/domain`, undefined, { idOrSlug });

/** Per-store secret keys for an exported storefront (D53). `tokens.manage`. */
export const listStorefrontKeys = (idOrSlug: string) =>
  call<{ siteId: number; keys: StorefrontKey[] }>(
    storefrontKeysGET,
    `/api/sites/${idOrSlug}/storefront-keys`,
    undefined,
    { idOrSlug },
  );

/**
 * Org-wide domain overview. **Reads no DNS** — unlike `getSiteDomain`, which
 * reads it live. Ten stores would otherwise mean ten resolver round trips on one
 * page load, so this serves stored state and says so (`dnsCheckedLive: false`).
 */
export const getOrgDomains = () => call<OrgDomains>(orgDomainsGET, "/api/settings/domains");

export const listProducts = (query?: ProductsQuery) =>
  call<Paginated<Product>>(productsGET, "/api/products", query as Record<string, QueryValue>);

export const getProduct = (idOrSlug: string, query?: { siteId?: number }) =>
  call<Product>(productGET, `/api/products/${idOrSlug}`, query, { idOrSlug });

export const listCategories = (query?: CategoriesQuery) =>
  call<Paginated<Category>>(
    categoriesGET,
    "/api/categories",
    query as Record<string, QueryValue>,
  );

export const getCategory = (idOrSlug: string, query?: { siteId?: number }) =>
  call<Category>(categoryGET, `/api/categories/${idOrSlug}`, query, { idOrSlug });

export const getSalesFunnel = (query?: SalesAnalyticsQuery) =>
  call<SalesFunnel>(analyticsFunnelGET, "/api/analytics/funnel", query as Record<string, QueryValue>);

export const getStoreSearches = (query?: SalesAnalyticsQuery) =>
  call<StoreSearches>(analyticsSearchesGET, "/api/analytics/searches", query as Record<string, QueryValue>);

export const listChannels = () => call<{ items: Channel[] }>(channelsGET, "/api/channels");

export const listTestScenarios = () => call<TestScenarios>(testScenariosGET, "/api/test-lab/scenarios");

export const listTestRuns = (query?: { limit?: number }) =>
  call<Paginated<TestRun>>(testRunsGET, "/api/test-lab/runs", query as Record<string, QueryValue>);

export const getAgentDirectory = () => call<AgentDirectory>(agentsGET, "/api/agents");

export const getAnalyticsOverview = (query?: Pick<AnalyticsQuery, "q" | "from" | "to" | "tz">) =>
  call<AnalyticsOverview>(
    analyticsOverviewGET,
    "/api/analytics/overview",
    query as Record<string, QueryValue>,
  );

export const getSiteAnalytics = (idOrSlug: string, query?: AnalyticsQuery) =>
  call<AnalyticsSiteDetail>(
    analyticsSiteGET,
    `/api/analytics/sites/${idOrSlug}`,
    query as Record<string, QueryValue>,
    { idOrSlug },
  );

export const getFinancesOverview = (query?: Pick<FinancesQuery, "q" | "from" | "to" | "tz">) =>
  call<FinancesOverview>(
    financesOverviewGET,
    "/api/finances/overview",
    query as Record<string, QueryValue>,
  );

export const getSiteFinances = (idOrSlug: string, query?: FinancesQuery) =>
  call<FinancesSiteDetail>(
    financesSiteGET,
    `/api/finances/sites/${idOrSlug}`,
    query as Record<string, QueryValue>,
    { idOrSlug },
  );

export const getIntegrations = () =>
  call<IntegrationsResponse>(integrationsGET, "/api/integrations");

export const getPayments = () => call<PaymentsResponse>(paymentsGET, "/api/payments");

/**
 * Org-scoped sections (§9, §17, §24) must come through here, not the fetch
 * client, and the reason is not just efficiency.
 *
 * `requireAuthContext` resolves the caller from `cookies()` — the **ambient
 * request context**, not the `Request` object it is handed. An in-process call
 * inherits that context and authenticates. A server component that instead
 * `fetch`es its own API opens a *new* request carrying no cookie header, so it
 * authenticates as nobody and gets a `401` — which would surface as "Email
 * settings could not be loaded" on a perfectly healthy deployment.
 *
 * Client components are unaffected: the browser attaches the cookie itself.
 */
export const getReadinessOverview = (query?: {
  siteId?: number;
  productId?: number;
  environment?: "test" | "production";
}) =>
  call<ReadinessReport>(
    readinessOverviewGET,
    "/api/readiness/overview",
    query as Record<string, QueryValue>,
  );

export const listReadinessIssues = (query?: {
  severity?: ReadinessIssue["severity"];
  status?: ReadinessIssue["status"];
  siteId?: number;
  productId?: number;
  categoryId?: number;
  channelId?: string;
  component?: ReadinessIssue["component"];
  q?: string;
  sort?: "-severity" | "detectedAt";
  page?: number;
  limit?: number;
}) =>
  call<{
    items: ReadinessIssue[];
    total: number;
    page: number;
    limit: number;
    counts: { critical: number; warning: number; opportunity: number };
  }>(readinessIssuesGET, "/api/readiness/issues", query as Record<string, QueryValue>);

export const getBillingUsage = () => call<UsageResponse>(billingUsageGET, "/api/billing/usage");

export const getTaxSettings = (siteId: number) =>
  call<TaxSettings>(taxSettingsGET, "/api/settings/tax", { siteId });

export const listDigitalAssets = (query?: { siteId?: number; page?: number; limit?: number }) =>
  call<DigitalAssetList>(
    digitalAssetsGET,
    "/api/digital-assets",
    query as Record<string, QueryValue>,
  );

export const listShippingZones = (siteId: number) =>
  call<{ items: ShippingZone[]; total: number }>(shippingZonesGET, "/api/shipping/zones", {
    siteId,
  });

export const listInventoryLevels = (query?: {
  siteId?: number;
  productId?: number;
  locationId?: number;
  lowStock?: number;
  page?: number;
  limit?: number;
}) =>
  call<InventoryLevels>(
    inventoryLevelsGET,
    "/api/inventory/levels",
    query as Record<string, QueryValue>,
  );

export const listLocations = (siteId: number) => call<{ items: Location[] }>(locationsGET, "/api/locations", { siteId });

export const getVariantMatrix = (idOrSlug: string, query?: { siteId?: number }) =>
  call<VariantMatrix>(
    productVariantsGET,
    `/api/products/${idOrSlug}/variants`,
    query as Record<string, QueryValue>,
    { idOrSlug },
  );

export const listBillingPlans = () =>
  call<PlansResponse>(billingPlansGET, "/api/billing/plans");

export const getBillingSubscription = () =>
  call<SubscriptionResponse>(billingSubscriptionGET, "/api/billing/subscription");

export const listBillingInvoices = (query?: { page?: number; limit?: number }) =>
  call<InvoicesResponse>(
    billingInvoicesGET,
    "/api/billing/invoices",
    query as Record<string, QueryValue>,
  );

export const getBillingInvoice = (id: string) =>
  call<InvoiceDetail>(billingInvoiceGET, `/api/billing/invoices/${id}`, undefined, {
    id,
  });

export const getBillingAddon = (addon: Addon) =>
  call<AddonResponse>(billingAddonGET, `/api/billing/addons/${addon}`, undefined, {
    addon,
  });

/**
 * Reachable before MFA is satisfied — how the dashboard layout decides enroll
 * vs challenge without treating MFA_REQUIRED as a generic load failure.
 */
export const getMfaStatus = () => call<MfaStatus>(mfaStatusGET, "/api/auth/mfa");

export const getEmailSettings = () =>
  call<EmailSettings>(emailSettingsGET, "/api/settings/email");

export const listMembershipTiers = (query?: { siteId?: number }) =>
  call<{ items: MembershipTier[] }>(
    membershipTiersGET,
    "/api/memberships/tiers",
    query as Record<string, QueryValue>,
  );

/**
 * The caller's identity and org. `org.currency` is what money formatters need (D31).
 *
 * **Memoized per render pass**, which is not an optimization so much as a
 * correction. `SettingsShell` resolves the role to decide whether the Audit tab
 * is shown, and the pages inside it — team, tax, shipping, audit, and the
 * settings index — each resolve it again for their own reasons. That is two
 * full session resolutions per settings page, and `meGET` is not cheap: it
 * makes a Supabase `getUser()` round trip and then reads the org, the staff row
 * and the user's memberships.
 *
 * `cache()` dedupes within one request, so the shell and the page it wraps share
 * a single lookup while still re-resolving on the next navigation. It is scoped
 * to this one helper deliberately — `call()` itself must not be cached, because
 * it is how every list screen reads data that a mutation on the same page has
 * just changed.
 */
export const getMe = cache(() => call<MeResponse>(meGET, "/api/me"));

/** The first-run setup checklist (§28). Derived per call — refetch, never patch locally. */
export const getSetupStatus = () => call<SetupChecklist>(setupGET, "/api/setup");

/** One open invitation, readable without a session. `404` once it is used or cancelled. */
export const getInvitation = (id: string) =>
  call<InvitationDetail>(invitationGET, `/api/invitations/${encodeURIComponent(id)}`, undefined, { id });

/** Open invitations for the signed-in address. Works for someone with no organization. */
export const listInvitations = () => call<MyInvitations>(invitationsGET, "/api/invitations");

export const listStaff = () => call<{ items: StaffMember[] }>(staffGET, "/api/org/staff");

export const listOrgAudit = (filters?: OrgAuditFilters) =>
  call<{ items: OrgAuditEntry[]; total: number; page: number; limit: number }>(
    orgAuditGET,
    "/api/org/audit",
    filters as Record<string, QueryValue>,
  );

/**
 * Platform operations (G12, §26) — operator-only; the handlers refuse anyone
 * else, so a page under `/admin` gets the same 403/503 a fetch would.
 */
export const getPlatformOverview = () =>
  call<PlatformOverview>(adminOverviewGET, "/api/admin/overview");
export const listPlatformOrgs = (query: PlatformOrgListQuery = {}) =>
  call<PlatformOrgList>(adminOrgsGET, "/api/admin/orgs", query as Record<string, QueryValue>);
export const getPlatformOrg = (idOrSlug: string) =>
  call<PlatformOrgView>(adminOrgGET, `/api/admin/orgs/${idOrSlug}`, undefined, { id: idOrSlug });
export const getPlatformSignups = (days = 1) =>
  call<PlatformSignups>(adminSignupsGET, "/api/admin/signups", { days });

export const listMarketplaceThemes = () =>
  call<{ items: MarketplaceTheme[] }>(marketplaceThemesGET, "/api/marketplace/themes");

export const getMarketplaceTheme = (slug: string) =>
  call<MarketplaceTheme>(marketplaceThemeGET, `/api/marketplace/themes/${slug}`, undefined, { slug });

export const listMyThemeListings = () =>
  call<{ items: ThemeListing[] }>(marketplaceListingsGET, "/api/marketplace/listings");

export const listReviewQueue = (status?: ListingStatus) =>
  call<{ items: ReviewListing[] }>(
    adminMarketplaceGET,
    "/api/admin/marketplace",
    status ? { status } : undefined,
  );

export const getReviewListing = (id: number) =>
  call<ReviewListingDetail>(adminMarketplaceListingGET, `/api/admin/marketplace/${id}`, undefined, {
    id: String(id),
  });

export const listSessions = () =>
  call<{ items: SessionRecord[] }>(orgSessionsGET, "/api/org/sessions");

export const listTokens = () => call<{ items: ScopedToken[] }>(tokensGET, "/api/org/tokens");

export const listCollections = (query?: {
  siteId?: number;
  q?: string;
  page?: number;
  limit?: number;
}) =>
  call<Paginated<Collection>>(
    collectionsGET,
    "/api/collections",
    query as Record<string, QueryValue>,
  );

export const getCollection = (idOrHandle: string) =>
  call<Collection>(collectionGET, `/api/collections/${idOrHandle}`, undefined, { idOrHandle });

export const listSiteForms = (idOrSlug: string) =>
  call<{ siteId: number; items: StoreForm[] }>(siteFormsGET, `/api/sites/${idOrSlug}/forms`, undefined, {
    idOrSlug,
  });

export const getSiteForm = (idOrSlug: string, formId: number) =>
  call<StoreForm>(siteFormGET, `/api/sites/${idOrSlug}/forms/${formId}`, undefined, {
    idOrSlug,
    formId: String(formId),
  });

export const listSiteFormSubmissions = (
  idOrSlug: string,
  query: { form?: string; q?: string; limit?: number; offset?: number } = {},
) =>
  call<{ siteId: number; total: number; items: FormSubmissionItem[] }>(
    formSubmissionsGET,
    `/api/sites/${idOrSlug}/form-submissions`,
    query as Record<string, QueryValue>,
    { idOrSlug },
  );

export const listSiteFormBlocklist = (idOrSlug: string) =>
  call<{ siteId: number; items: BlocklistEntry[] }>(
    formBlocklistGET,
    `/api/sites/${idOrSlug}/form-blocklist`,
    undefined,
    { idOrSlug },
  );

export const listSiteBlogPosts = (
  idOrSlug: string,
  query: { q?: string; status?: PostStatus; limit?: number; offset?: number } = {},
) =>
  call<{ siteId: number; total: number; items: BlogPostSummary[] }>(
    blogPostsGET,
    `/api/sites/${idOrSlug}/blog/posts`,
    query as Record<string, QueryValue>,
    { idOrSlug },
  );

export const getSiteBlogPost = (idOrSlug: string, postId: number) =>
  call<BlogPost>(blogPostGET, `/api/sites/${idOrSlug}/blog/posts/${postId}`, undefined, {
    idOrSlug,
    postId: String(postId),
  });

export const getTranslationOverview = (idOrSlug: string) =>
  call<TranslationOverview>(translationsGET, `/api/sites/${idOrSlug}/translations`, undefined, { idOrSlug });

export const getEntityTranslations = (idOrSlug: string, kind: TranslationKind, entityId: number) =>
  call<EntityTranslations>(
    translationEntityGET,
    `/api/sites/${idOrSlug}/translations/${kind}/${entityId}`,
    undefined,
    { idOrSlug, kind, entityId: String(entityId) },
  );

export const getDesignSummary = (idOrSlug: string) =>
  call<DesignSummary>(builderSiteGET, `/api/builder/sites/${idOrSlug}`, undefined, { idOrSlug });

export const getDesignPageDocument = (idOrSlug: string, pageId: number) =>
  call<PageDocument>(builderPageGET, `/api/builder/sites/${idOrSlug}/pages/${pageId}`, undefined, {
    idOrSlug,
    pageId: String(pageId),
  });

export const listSiteRedirects = (
  idOrSlug: string,
  query: { q?: string; limit?: number; offset?: number } = {},
) =>
  call<{ siteId: number; total: number; items: Redirect[] }>(
    redirectsGET,
    `/api/sites/${idOrSlug}/redirects`,
    query as Record<string, QueryValue>,
    { idOrSlug },
  );

export const listDiscounts = (query?: {
  siteId?: number;
  status?: Discount["status"];
  page?: number;
  limit?: number;
}) =>
  call<Paginated<Discount>>(discountsGET, "/api/discounts", query as Record<string, QueryValue>);

export const getDiscount = (id: number) =>
  call<DiscountDetail>(discountGET, `/api/discounts/${id}`, undefined, { id: String(id) });

/**
 * §13. `totals` is grouped by currency and must be rendered that way — see
 * `OrdersResponse` in ./orders for why one merged number would not be money.
 */
export const listOrders = (query?: OrdersQuery) =>
  call<OrdersResponse>(ordersGET, "/api/orders", query as Record<string, QueryValue>);

export const listPendingPayments = (query?: { siteId?: number; page?: number; limit?: number }) =>
  call<PendingPaymentsResponse>(pendingPaymentsGET, "/api/orders/pending-payments", query);

/**
 * The whole order in one call — lines, refunds, fulfillments, timeline,
 * downloads, licence keys. Splitting it would let a screen show a total that
 * disagrees with the refunds beside it (§18.7).
 */
export const getOrder = (id: number) =>
  call<OrderDetail>(orderGET, `/api/orders/${id}`, undefined, { id: String(id) });

/** §20. Membership payments included. What needs a reply comes first. */
export const listDisputes = (query?: DisputesQuery) =>
  call<DisputesResponse>(disputesGET, "/api/disputes", query as Record<string, QueryValue>);

/** Only for an org whose `entitlements.addOns.chargebackAssist` is true. */
export const getDisputeResults = (query?: { siteId?: number }) =>
  call<DisputeResults>(disputeResultsGET, "/api/disputes/results", query);

export const getDispute = (id: string) => call<DisputeListItem>(disputeGET, `/api/disputes/${id}`, undefined, { id });

/** Asks Stripe, and needs `commerce.write`. */
export const getDisputeEvidence = (id: string) =>
  call<DisputeEvidence>(disputeEvidenceGET, `/api/disputes/${id}/evidence`, undefined, { id });

export const listCustomers = (query?: {
  q?: string;
  siteId?: number;
  from?: string;
  to?: string;
  tz?: string;
  page?: number;
  limit?: number;
}) =>
  call<Paginated<Customer>>(customersGET, "/api/customers", query as Record<string, QueryValue>);

/** Detail carries addresses and derived order stats alongside the record. */
export const getCustomer = (id: number) =>
  call<Customer & {
    addresses: CustomerAddress[];
    defaultAddressId: number | null;
  }>(customerGET, `/api/customers/${id}`, undefined, { id: String(id) });

export const getCustomerOrders = (id: number, query?: { page?: number; limit?: number }) =>
  call<{ items: Order[]; page: number; limit: number }>(
    customerOrdersGET,
    `/api/customers/${id}/orders`,
    query as Record<string, QueryValue>,
    { id: String(id) },
  );

export const getCustomerMemberships = (id: number) =>
  call<{ items: CustomerMembership[] }>(
    customerMembershipsGET,
    `/api/customers/${id}/memberships`,
    undefined,
    { id: String(id) },
  );

export type CustomerAddress = {
  id: number;
  customerId: number;
  name: string | null;
  line1: string;
  line2: string | null;
  city: string;
  province: string | null;
  postalCode: string | null;
  country: string;
  phone: string | null;
  isDefault: boolean;
};
