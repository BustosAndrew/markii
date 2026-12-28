import { is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { grantsIn } from "../commerce/membership-grants";
import * as schema from "../db/schema";

/**
 * What a store export carries, table by table (D53) — and, as importantly,
 * what it leaves out and why.
 *
 * **Every table in the schema is in exactly one of `STORE_TABLES` or
 * `LEFT_OUT`**, and `spec.test.ts` fails the moment a new table is in neither.
 * A store export is a promise to a merchant that their store came with them;
 * a table added later and never classified would silently break it, and the
 * merchant would find out on the other side, with the source store gone.
 *
 * Rows travel **as they are**, keyed by the Drizzle property names, with three
 * kinds of change and no others:
 *
 * - `omit` columns are never written into the file. They are credentials,
 *   state that only means something on this deployment (a lease, a login on
 *   Markii's auth project, a verified domain), or the source's own audit
 *   pointers. The importer leaves them to their column defaults.
 * - Foreign keys are remapped by the importer from Drizzle's own metadata —
 *   nothing here lists them, so a new foreign key is remapped without anyone
 *   remembering to.
 * - `remap` rewrites ids that live **inside JSON**, which no foreign key can
 *   see: a product's suggested products, a discount's targets, a published
 *   version's document ids.
 *
 * `scope` says which rows belong to the store. `site` is a `site_id` column;
 * `parent` is a foreign key into a table earlier in the list, so a variant is
 * exported because its product was. **The list order is the insert order**,
 * and the test holds every foreign key to point at an earlier table.
 */

export type IdMaps = Map<string, Map<number, number>>;

export type Row = Record<string, unknown>;

export type StoreTable = {
  /** The key in the export file, and in the id maps: the Drizzle export name. */
  key: string;
  table: PgTable;
  scope:
    | { kind: "root" }
    | { kind: "site"; column: string }
    | { kind: "parent"; column: string; parent: string }
    /** Rows the store reaches by more than one path — see `digitalAssets`. */
    | { kind: "custom"; reason: string };
  omit?: string[];
  /** Why each omitted column stays behind, for the README and for review. */
  omitReason?: string;
  /**
   * Strips what must not leave this deployment from **inside** a column,
   * where `omit` cannot reach — run at **export**, so the file never holds it.
   * (Doing this at import instead is how head code from past versions once
   * rode along in the file: the test that caught it is in
   * `tests/integration/store-export.test.ts`.)
   */
  scrub?: (row: Row) => Row;
  /** Rewrites ids inside JSON to the importing deployment's — run at **import**. */
  remap?: (row: Row, ids: IdMaps) => Row;
};

/** The places a split order line's units left from (D155). One that did not come along is left out, and a refund uses the line's own. */
const stockParts = (parts: unknown, map: Map<number, number> | undefined): schema.StockPart[] | null => {
  if (!Array.isArray(parts)) return null;
  return (parts as schema.StockPart[]).flatMap((p) => {
    const locationId = map?.get(p.locationId);
    return locationId === undefined ? [] : [{ ...p, locationId }];
  });
};

const mapList = (values: unknown, map: Map<number, number> | undefined): number[] =>
  Array.isArray(values)
    ? values.flatMap((v) => {
        const next = typeof v === "number" ? map?.get(v) : undefined;
        return next === undefined ? [] : [next];
      })
    : [];

/** The source's audit pointers: invocations that stay in the source's log. */
const AUDIT_POINTER = ["invocationId"];

export const STORE_TABLES: StoreTable[] = [
  {
    key: "sites",
    table: schema.sites,
    scope: { kind: "root" },
    omit: [
      "orgId",
      "customDomain",
      "domainStatus",
      "domainVerificationToken",
      "domainVerifiedAt",
      "domainCheckedAt",
      "domainLastError",
      "walletAddress",
      "paymentProviders",
      "status",
      "alertStaffIds",
    ],
    omitReason:
      "A domain is proved again where the store now lives; payout and payment rails are connected " +
      "again by a person (they move only through payments.connectRail); the store arrives as a draft; the team who get its emails stays behind.",
  },
  { key: "categories", table: schema.categories, scope: { kind: "site", column: "siteId" } },
  { key: "membershipTiers", table: schema.membershipTiers, scope: { kind: "site", column: "siteId" } },
  {
    key: "products",
    table: schema.products,
    scope: { kind: "site", column: "siteId" },
    omit: ["searchVector"],
    omitReason: "Generated from the product's own columns.",
    remap: (row, ids) => {
      const products = ids.get("products");
      return {
        ...row,
        suggestedProductIds: mapList(row.suggestedProductIds, products),
        addOns: Array.isArray(row.addOns)
          ? row.addOns.flatMap((a: { productId: number; mandatory: boolean }) => {
              const productId = products?.get(a.productId);
              return productId === undefined ? [] : [{ ...a, productId }];
            })
          : [],
      };
    },
  },
  { key: "productOptions", table: schema.productOptions, scope: { kind: "parent", column: "productId", parent: "products" } },
  { key: "variants", table: schema.variants, scope: { kind: "parent", column: "productId", parent: "products" } },
  { key: "locations", table: schema.locations, scope: { kind: "site", column: "siteId" } },
  {
    key: "inventoryLedger",
    table: schema.inventoryLedger,
    scope: { kind: "parent", column: "variantId", parent: "variants" },
    omit: AUDIT_POINTER,
  },
  { key: "collections", table: schema.collections, scope: { kind: "site", column: "siteId" } },
  { key: "collectionProducts", table: schema.collectionProducts, scope: { kind: "parent", column: "collectionId", parent: "collections" } },
  {
    key: "customers",
    table: schema.customers,
    scope: { kind: "site", column: "siteId" },
    omit: ["authUserId"],
    omitReason:
      "A shopper's login lives in this deployment's auth project. They sign up again where the store " +
      "now lives, with the same email, and find their orders and memberships waiting.",
  },
  { key: "customerAddresses", table: schema.customerAddresses, scope: { kind: "parent", column: "customerId", parent: "customers" } },
  {
    key: "orders",
    table: schema.orders,
    scope: { kind: "site", column: "siteId" },
    // An export from before orders had a number of their own (D167): theirs was their id.
    remap: (row) => ({ ...row, number: row.number ?? row.id }),
  },
  { key: "customerMemberships", table: schema.customerMemberships, scope: { kind: "parent", column: "customerId", parent: "customers" } },
  {
    key: "orderLines",
    table: schema.orderLines,
    scope: { kind: "parent", column: "orderId", parent: "orders" },
    // A refund restocks a line's add-ons by id. One whose product is gone keeps its name and price, under an id no row has.
    remap: (row, ids) => ({
      ...row,
      stockFrom: stockParts(row.stockFrom, ids.get("locations")),
      addOns: Array.isArray(row.addOns)
        ? row.addOns.map((a: { productId: number; variantId?: number | null; locationId?: number | null; stockFrom?: unknown }) => ({
            ...a,
            ...(a.stockFrom ? { stockFrom: stockParts(a.stockFrom, ids.get("locations")) } : {}),
            productId: ids.get("products")?.get(a.productId) ?? -1,
            variantId: a.variantId == null ? null : (ids.get("variants")?.get(a.variantId) ?? null),
            locationId: a.locationId == null ? null : (ids.get("locations")?.get(a.locationId) ?? null),
          }))
        : [],
    }),
  },
  { key: "refunds", table: schema.refunds, scope: { kind: "parent", column: "orderId", parent: "orders" }, omit: AUDIT_POINTER },
  { key: "refundLines", table: schema.refundLines, scope: { kind: "parent", column: "refundId", parent: "refunds" } },
  { key: "fulfillments", table: schema.fulfillments, scope: { kind: "parent", column: "orderId", parent: "orders" }, omit: AUDIT_POINTER },
  { key: "fulfillmentLines", table: schema.fulfillmentLines, scope: { kind: "parent", column: "fulfillmentId", parent: "fulfillments" } },
  {
    key: "orderEvents",
    table: schema.orderEvents,
    scope: { kind: "parent", column: "orderId", parent: "orders" },
    omit: AUDIT_POINTER,
    // A membership grant (`lib/commerce/membership-grants.ts`) is read back by a refund, so its ids must
    // be the new store's. One that cannot be mapped is dropped, and that refund ends the membership whole.
    remap: (row, ids) => {
      const data = row.data as { tiers?: unknown } | null;
      const grants = grantsIn(data);
      if (grants.length === 0) return row;
      return {
        ...row,
        data: {
          ...data,
          tiers: grants.flatMap((g) => {
            const tierId = ids.get("membershipTiers")?.get(g.tierId);
            const orderLineId = ids.get("orderLines")?.get(g.orderLineId);
            if (tierId === undefined || orderLineId === undefined) return [];
            const orderId = g.previous?.orderId == null ? null : (ids.get("orders")?.get(g.previous.orderId) ?? null);
            return [{ ...g, tierId, orderLineId, previous: g.previous && { ...g.previous, orderId } }];
          }),
        },
      };
    },
  },
  {
    key: "discounts",
    table: schema.discounts,
    scope: { kind: "site", column: "siteId" },
    remap: (row, ids) => ({
      ...row,
      appliesToIds: mapList(
        row.appliesToIds,
        row.appliesToScope === "products" ? ids.get("products") : row.appliesToScope === "collections" ? ids.get("collections") : undefined,
      ),
      eligibleCustomerIds: mapList(row.eligibleCustomerIds, ids.get("customers")),
    }),
  },
  { key: "discountRedemptions", table: schema.discountRedemptions, scope: { kind: "parent", column: "discountId", parent: "discounts" } },
  { key: "shippingZones", table: schema.shippingZones, scope: { kind: "site", column: "siteId" } },
  { key: "shippingRates", table: schema.shippingRates, scope: { kind: "parent", column: "zoneId", parent: "shippingZones" } },
  { key: "taxSettings", table: schema.taxSettings, scope: { kind: "site", column: "siteId" } },
  {
    key: "digitalAssets",
    table: schema.digitalAssets,
    scope: {
      kind: "custom",
      reason:
        "An asset belongs to the org and may be shared between its stores, so the store's own assets, " +
        "every asset attached to one of its products and every one its customers were given all travel.",
    },
  },
  { key: "productDigitalAssets", table: schema.productDigitalAssets, scope: { kind: "parent", column: "productId", parent: "products" } },
  { key: "licenceKeys", table: schema.licenceKeys, scope: { kind: "parent", column: "productId", parent: "products" } },
  { key: "owedLicenceKeys", table: schema.owedLicenceKeys, scope: { kind: "parent", column: "orderId", parent: "orders" } },
  /**
   * Kept, tokens and all, so a download link a shopper already holds keeps
   * working once the store's domain points at its new home — for a digital
   * product the link is the product.
   */
  { key: "downloadGrants", table: schema.downloadGrants, scope: { kind: "parent", column: "orderId", parent: "orders" } },
  {
    key: "siteDesigns",
    table: schema.siteDesigns,
    scope: { kind: "site", column: "siteId" },
    omit: ["draftHeadHtml", "publishedHeadHtml", "agentLockSessionId", "agentLockExpiresAt"],
    omitReason:
      "Custom scripts never travel with a design (D53) — they are added again with setHeadCode. " +
      "The brand agent's edit lease means nothing on another deployment.",
  },
  { key: "siteDocuments", table: schema.siteDocuments, scope: { kind: "site", column: "siteId" } },
  {
    key: "siteDesignVersions",
    table: schema.siteDesignVersions,
    scope: { kind: "site", column: "siteId" },
    /**
     * A snapshot names its documents by id, and restore matches on that id
     * (`builder.restoreVersion`). A document deleted since that publish has no
     * new id, so it gets a negative one — unique within the snapshot and never
     * a real row, so restoring inserts it afresh exactly as it would have.
     *
     * A members-only page's tier (§18.9) is an id too. One the import cannot
     * map — a tier deleted after that publish — becomes `-1`, never null: null
     * would restore paid content as public, while an id no tier holds makes
     * `builder.restoreVersion` refuse that version and say why.
     */
    scrub: (row) => {
      // Head code never travels, and a version's snapshot holds the head code of its day.
      const snapshot = row.snapshot as Record<string, unknown> | null;
      if (!snapshot || !("headHtml" in snapshot)) return row;
      const { headHtml: _dropped, ...rest } = snapshot;
      void _dropped;
      return { ...row, snapshot: rest };
    },
    remap: (row, ids) => {
      const snapshot = row.snapshot as { documents?: { id: number; requiresTierId?: number | null }[] } | null;
      if (!snapshot) return row;
      const documents = ids.get("siteDocuments");
      const tiers = ids.get("membershipTiers");
      return {
        ...row,
        snapshot: {
          ...snapshot,
          documents: (snapshot.documents ?? []).map((d, i) => ({
            ...d,
            id: documents?.get(d.id) ?? -(i + 1),
            ...(d.requiresTierId != null ? { requiresTierId: tiers?.get(d.requiresTierId) ?? -1 } : {}),
          })),
        },
      };
    },
  },
  { key: "siteSavedBlocks", table: schema.siteSavedBlocks, scope: { kind: "site", column: "siteId" } },
  { key: "siteRedirects", table: schema.siteRedirects, scope: { kind: "site", column: "siteId" } },
  { key: "blogPosts", table: schema.blogPosts, scope: { kind: "site", column: "siteId" } },
  { key: "siteForms", table: schema.siteForms, scope: { kind: "site", column: "siteId" } },
  { key: "formSubmissions", table: schema.formSubmissions, scope: { kind: "site", column: "siteId" } },
  { key: "formBlocklist", table: schema.formBlocklist, scope: { kind: "site", column: "siteId" } },
  // What a shopper asked this store for holds wherever the store lives.
  { key: "cartReminderOptOuts", table: schema.cartReminderOptOuts, scope: { kind: "site", column: "siteId" } },
  {
    key: "contentTranslations",
    table: schema.contentTranslations,
    scope: { kind: "site", column: "siteId" },
    /**
     * `entityId` names a product, collection, post or document by id with no
     * foreign key (it points at four tables), so the importer cannot see it.
     * One whose thing is gone gets the negated old id — unique per kind, as
     * the index needs, and never a real row, so it simply shows nowhere.
     * Node keys inside `fields` need nothing: a document's node ids travel
     * with its tree.
     */
    remap: (row, ids) => {
      const table = { product: "products", collection: "collections", post: "blogPosts", document: "siteDocuments", form: "siteForms" }[row.kind as string];
      const old = row.entityId as number;
      return { ...row, entityId: (table ? ids.get(table)?.get(old) : undefined) ?? -old };
    },
  },
];

/**
 * Every table a store export deliberately does not carry, with the reason.
 * A reason is required: "forgot" is the failure this list exists to prevent.
 */
export const LEFT_OUT: Record<string, string> = {
  channelFeeds: "The address each file is at changes with the deployment, so it is switched on and given out again there.",
  shopEvents: "Counts of visits to this deployment, like the page views beside them.",
  searchTerms: "Counts of searches made on this deployment.",
  testScenarios: "Questions kept in the Test Lab, which runs on this deployment's own model.",
  testRuns: "Past Test Lab results, about the store as it was here.",
  organizations: "The importing org is chosen on the other side; plan and billing are that deployment's.",
  staff: "People sign in on the new deployment and are invited there.",
  apiTokens: "Credentials. Mint new ones where the store now lives.",
  storefrontKeys: "Credentials. A storefront key opens this deployment's shopper routes only.",
  mfaRecoveryCodes: "Credentials for staff sign-in on this deployment.",
  integrations: "Credentials for third-party accounts; connect them again.",
  actionInvocations: "This deployment's audit log. Its actors and invocation ids mean nothing elsewhere.",
  agentSessions: "Agent conversations on this deployment.",
  agentProposals: "Agent proposals on this deployment.",
  agentUsage: "This deployment's metering of agent tokens.",
  agentTraffic: "Analytics history — large, and not needed to run the store.",
  carts: "Transient: shopper baskets that expire.",
  cartLines: "Transient: shopper baskets that expire.",
  checkoutSessions: "Transient: checkouts in flight. Completed ones are orders, which travel.",
  inventoryReservations: "Transient: stock held for checkouts in flight.",
  stockAlerts: "Which low stock emails this deployment has sent. The first run where the store now lives starts it again.",
  downloadEvents: "Access log of downloads on this deployment.",
  fileUploads: "Transient: sold files still on their way to storage. Finished ones are digital assets, which travel.",
  usageRecords: "Markii's meter of the merchant's sales, for Markii's own fee.",
  feeAssessments: "Markii's fee invoices to the merchant.",
  t12NetSales: "Markii's fee rollup.",
  exchangeRates: "This deployment's copy of the day's exchange rates, for Markii's own fee.",
  dunningNotices: "Markii's billing reminders to the merchant.",
  readinessIssueStates: "Derived per request; recomputed where the store now lives.",
  readinessSnapshots: "Derived per request; recomputed where the store now lives.",
  emailIdentities: "Sending domains are verified with this deployment's mail provider.",
  emailSuppressions: "This deployment's sending reputation, shared across its merchants.",
  emailDeliveries: "This deployment's send log.",
  stripeWebhookEvents: "This deployment's webhook receipts.",
  sitePreviewSessions: "Editor preview links on this deployment.",
  jobRuns: "This deployment's scheduled jobs.",
  connectionChecks: "This deployment's daily check of its own connections.",
  serverErrors: "This deployment's own errors.",
  disputes: "Copies of what Stripe holds, kept up to date by this deployment's webhook. The order's timeline, which travels, tells the story.",
  rateLimitCounters: "This deployment's request counters.",
  themeListings: "Marketplace listings are the org's, on this deployment's marketplace, not one store's.",
  themeListingVersions: "Frozen submissions to this deployment's marketplace.",
  themePurchases: "Licences bought on this deployment's marketplace; the theme itself is in the design rows.",
  themeLicenceSites: "Which stores a marketplace licence covers, on this deployment.",
};

/** Every Drizzle table the schema exports, by its export name. */
export function schemaTables(): Map<string, PgTable> {
  const out = new Map<string, PgTable>();
  for (const [name, value] of Object.entries(schema)) {
    if (isPgTable(value)) out.set(name, value);
  }
  return out;
}

function isPgTable(value: unknown): value is PgTable {
  return is(value, PgTable);
}

export const tableSpec = (key: string) => STORE_TABLES.find((t) => t.key === key);
