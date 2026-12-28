export type SiteStatus = "draft" | "live" | "paused";

import type { ThemeId } from "@markii/renderer/themes";

/** Defined by the renderer (D53), which draws the themes. */
export type { ThemeId };

export const THEME_IDS: ThemeId[] = ["studio", "atlas", "noir", "bloom"];

export const THEME_LABELS: Record<ThemeId, string> = {
  studio: "Studio",
  atlas: "Atlas",
  noir: "Noir",
  bloom: "Bloom",
};

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IMPORT_FAILED"
  | "INTERNAL";

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode | string;
    message: string;
    /** Object for MFA gates; arrays for validation issues. */
    details?: unknown;
  };
};

export type Paginated<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
};

/**
 * Whether a site's custom domain has been proved (§2, migration 0031).
 *
 * `pending` is a claim, not a connection — nothing routes on it. Never render a
 * `pending` domain as the storefront's address; `storefrontUrl` already falls
 * back to the Markii subdomain for exactly that reason.
 */
export type DomainStatus = "none" | "pending" | "verified";

export type Site = {
  id: number;
  name: string;
  slug: string;
  customDomain: string | null;
  domainStatus: DomainStatus;
  /** ISO. Null unless `domainStatus` is `verified`. */
  domainVerifiedAt: string | null;
  /** ISO. When DNS was last read — distinguishes "never checked" from "not there yet". */
  domainCheckedAt: string | null;
  /** Why the last check did not verify. Present on `pending` domains, not an outage. */
  domainLastError: string | null;
  status: SiteStatus;
  themeId: ThemeId;
  indexed: boolean;
  agentDiscovery: boolean;
  purchasesEnabled: boolean;
  /** `agentCheckout`: may AI agents complete card checkout for their customers? Absent means yes (D57). */
  paymentProviders: { x402: boolean; stripe: boolean; agentCheckout?: boolean };
  walletAddress: string | null;
  googleSiteVerification: string | null;
  /** Recovery mail for abandoned carts (§24). Opt-in; false by default. */
  abandonedCartEmails: boolean;
  /**
   * Days a cart nobody bought is kept after it stops working (D80), as the merchant chose it.
   * Show `cartDaysKept(this, entitlements.abandonedCartMaxDays)` (`lib/retention.ts`): a plan can allow less.
   */
  abandonedCartDays: number;
  /**
   * Team members (`StaffMember.id`, at most `MAX_ALERT_STAFF`) who get this store's own emails: new orders, low stock,
   * bank payments and undelivered order emails (D168). Empty: the organization's billing address.
   */
  alertStaffIds: string[];
  /** Email them about each new order. On by default. */
  newOrderEmails: boolean;
  /** Email them when an item has this many or fewer left (D81). 0 is only when it sells out; null is never. */
  lowStockEmailAt: number | null;
  /**
   * Where customers' replies to this store's emails go (D106). Null: the reply address set on the verified sending
   * domain, or the organization's billing email while there is no such domain.
   */
  contactEmail: string | null;
  /**
   * The language the store's products and pages are written in, served
   * unprefixed (migration 0057). Set with `translations.setLanguages`
   * (`lib/api/translations.ts`) — `PATCH /api/sites/:id` refuses it by name.
   */
  defaultLanguage: string;
  /** Further languages, each served under `/{code}/`. Never includes `defaultLanguage`. */
  languages: string[];
  /** What its products are priced in, main one first; its organization's currency while it has none. Never empty. */
  currencies: string[];
  productCount: number;
  categoryCount: number;
  storefrontUrl: string;
  createdAt: string;
  updatedAt: string;
};

export type Category = {
  id: number;
  siteId: number;
  parentId: number | null;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  enabled: boolean;
  productCount: number;
  site?: { id: number; name: string; slug: string };
  parent?: { id: number; name: string; slug: string } | null;
  children?: { id: number; name: string; slug: string }[];
  createdAt: string;
  updatedAt: string;
};

export type Product = {
  id: number;
  siteId: number;
  categoryId: number | null;
  name: string;
  slug: string;
  description: string | null;
  priceCents: number;
  currency: string;
  sku: string | null;
  brand: string | null;
  /** The barcode number, checked: 8, 12, 13 or 14 digits. For a product that comes in one option. */
  gtin: string | null;
  condition: "new" | "refurbished" | "used";
  /** Its price before a sale, without variants. A sale only while it is above `priceCents`. 2026-12-28. */
  compareAtMinor: number | null;
  /**
   * The stored counter — what a save writes. **Not what sells once the product
   * has variants**: then `stockTrackedBy` is `"variants"`, nothing reads this,
   * and `catalog.updateProduct` refuses to change it. Show `availableStock`.
   */
  stock: number;
  /** What can sell now: the variants' ledger stock summed (none below zero), else `stock`. 2026-12-12. */
  availableStock: number;
  /** Buyable at any stock: `trackStock` is false, or some variant is sold past zero ("Available to order"). */
  continueSelling: boolean;
  /**
   * Whether stock is counted, variants included (D61). False: always available,
   * and `stock` / `availableStock` are numbers nothing reads. A download or a
   * membership whose stock was never set starts this way. 2026-12-24.
   */
  trackStock: boolean;
  /** Whether shoppers see how many are left. Sold out is always said. 2026-12-24. */
  showStock: boolean;
  /** Where stock is changed: the product's own field, or each variant's levels (`inventory.adjust`). */
  stockTrackedBy: "product" | "variants";
  downloadLimit: number | null;
  downloadExpiryDays: number | null;
  requiresTierId: number | null;
  grantsTierId: number | null;
  grantsDurationDays: number | null;
  grantsRenewalInterval: "none" | "month" | "year";
  images: string[];
  enabled: boolean;
  /**
   * Whether tax is charged on it. **Counts only while `stockTrackedBy` is
   * `"product"`**: with variants each has its own `taxable`, and
   * `catalog.updateProduct` refuses to change this one. 2026-12-23.
   */
  taxable: boolean;
  /**
   * Whether it is delivered (D88). **Null is not "no"**: nobody has said, so it sells
   * with no delivery charge and no address asked for. Like `taxable`, this and
   * `weightGrams` count only while `stockTrackedBy` is `"product"`. 2026-12-25.
   */
  requiresShipping: boolean | null;
  weightGrams: number | null;
  suggestedProductIds: number[];
  /**
   * Other products sold with this one. `mandatory` ones are charged with every
   * unit and shown on the product page (2026-12-14). `product` is detail-only.
   */
  addOns: {
    productId: number;
    mandatory: boolean;
    product?: {
      id: number;
      name: string;
      slug: string;
      priceCents: number;
      images: string[];
      enabled: boolean;
      /** Not the product's own: it is not sold as an add-on (D126). */
      currency: string;
      requiresTierId: number | null;
      /** Not `"none"`: a renewing membership, which is never sold as an add-on. */
      grantsRenewalInterval: "none" | "month" | "year";
    } | null;
  }[];
  /**
   * The licence key pool (§18.8) — detail only. `total` 0: this product sells no
   * keys. `available` 0 with a `total`: it ran out, and the next order is owed one.
   * `takenBack` were refunded and stay off sale; `owed` is how many customers wait for (D97).
   */
  licenceKeys?: { available: number; total: number; takenBack: number; owed: number };
  /**
   * Where an imported product came from (§5, D49) — all null for a product
   * made in Markii. Read-only: no route accepts these.
   */
  importSource: "csv" | "shopify" | "woocommerce" | "scrape" | null;
  importSourceId: string | null;
  importSourceUrl: string | null;
  importedAt: string | null;
  digitalAssets?: {
    attachmentId: number;
    assetId: number;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    label: string | null;
    variantId: number | null;
    position: number;
  }[];
  site?: { id: number; name: string; slug: string };
  category?: {
    id: number;
    name: string;
    slug: string;
    parentId: number | null;
  } | null;
  suggestedProducts?: {
    id: number;
    name: string;
    slug: string;
    priceCents: number;
    images: string[];
  }[];
  createdAt: string;
  updatedAt: string;
};

export type Order = {
  /** What every route, link and action takes. **Never show it**: people know the order by `number`. */
  id: number;
  /** "Order #1001", counted per store from 1001 (D167), so two stores can have the same one. */
  number: number;
  // null once the referenced site/product has been deleted (order history is kept)
  siteId: number | null;
  productId: number | null;
  quantity: number;
  status: "pending" | "success" | "cancel" | "failed";
  amountCents: number;
  currency: string;
  /** `free`: nothing was due, so no payment was taken (D96). */
  provider: "x402" | "stripe" | "free";
  txHash: string | null;
  /**
   * §18.7. Money and fulfillment are separate axes from `status`, which keeps
   * its v1 meaning (the payment outcome) — a refunded order is still
   * `status: "success"`, with `financialStatus: "refunded"` beside it.
   */
  financialStatus: "pending" | "paid" | "partially_refunded" | "refunded" | "voided";
  fulfillmentStatus: "unfulfilled" | "partially_fulfilled" | "fulfilled" | "not_required";
  /** Minor units, in `currency`. Never format with a hardcoded `/100` (D31). */
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  shippingMinor: number;
  refundedMinor: number;
  email: string | null;
  /**
   * The storefront language the order was placed in — `"fr"` for a checkout on
   * `/fr/` (D55, `docs/API.md` §30). Its mail goes out in that language. Null
   * means the store's own language (and every order before 2026-12-05).
   */
  language: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  agent: {
    userAgent: string;
    name: string;
    walletAddress: string | null;
  };
  product: { id: number; name: string; slug: string } | null;
  site: { id: number; name: string; slug: string } | null;
  createdAt: string;
};

/** Completed orders in one currency (D83). `netMinor` is after refunds, and the figure to show. */
export type SalesTotal = {
  currency: string;
  orderCount: number;
  grossMinor: number;
  refundedMinor: number;
  netMinor: number;
};

/** **Never add `sales` together**: each is its own currency. Show them with `SalesText`. */
export type Sales = {
  sales: SalesTotal[];
  orderCount: number;
  /** Completed x402 orders. A test network, so they are in none of the figures above. */
  testOrderCount: number;
};

export type OverviewResponse = {
  sites: {
    total: number;
    live: number;
    draft: number;
    paused: number;
  };
  traffic: {
    total: number;
    last7d: number;
    byDay: { date: string; count: number }[];
    topAgents: { agentName: string; count: number }[];
  };
  finances: Sales & {
    bySite: (Sales & { siteId: number; siteName: string; siteSlug: string })[];
  };
};

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
