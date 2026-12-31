import { sql, type SQL } from "drizzle-orm";
import type { DesignTokens } from "@markii/renderer/tokens";
import type { FormField } from "@markii/renderer/forms";
import type { PageNode, PageSeo } from "@markii/renderer/types";
import { DEFAULT_LOW_STOCK, STOCK_LEVELS } from "../low-stock";
import { DEFAULT_CART_DAYS } from "../retention";
import type { TestRunResult } from "../test-lab/types";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export type PaymentProviders = {
  x402: boolean;
  stripe: boolean;
  /**
   * Whether an AI agent may complete card checkout for its customer (D57).
   * Absent means yes. A stated wish, published in `agent.md`: an agent in a
   * browser cannot be reliably told from a person, so nothing enforces it.
   */
  agentCheckout?: boolean;
};

/**
 * Card is what a new store offers (D58). x402 is opt-in: it settles on a test
 * network (`lib/x402.ts`), so as the default it marked orders paid that nobody
 * had paid for.
 */
export const DEFAULT_PAYMENT_PROVIDERS: PaymentProviders = { x402: false, stripe: true };

export type AddOn = { productId: number; mandatory: boolean };

/** An add-on chosen on a cart line: its product id, or with the option (variant) picked when it comes in several. */
export type AddOnChoice = number | { productId: number; variantId: number };

/**
 * An add-on as it was sold, frozen on a checkout and then on its order line.
 * `variantId` is absent on orders from before 2026-12-23. The ids are in JSON,
 * so nothing nulls them when the row they name is deleted.
 */
export type SoldAddOn = {
  productId: number;
  variantId?: number | null;
  /** With the option in it, as a line's title has: "Mug — Blue". */
  name: string;
  unitPriceMinor: number;
  /** Where a variant's stock left from, so a restock returns it there. Order lines only. */
  locationId?: number | null;
  /** As `orderLines.stockFrom`: only when its units left from several places. */
  stockFrom?: StockPart[] | null;
};

/** Units of one variant at, or from, one stock location. */
export type StockPart = { locationId: number; quantity: number };

/** A merchant's billing address (G3). Stripe's own field names, camel-cased. */
export type BillingAddress = {
  line1: string;
  line2: string | null;
  city: string | null;
  /** State, province, or region — Stripe's `state`. */
  state: string | null;
  postalCode: string;
  /** ISO 3166-1 alpha-2, uppercase. */
  country: string;
};

/**
 * Postgres `tsvector`, which Drizzle has no built-in column for. Only ever
 * read through `@@` and `ts_rank_cd` in SQL — nothing selects it as a value,
 * so the TypeScript type is a formality.
 */
const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const sites = pgTable(
  "sites",
  {
    id: serial("id").primaryKey(),
    /**
     * Owning organization — the root of every tenancy check (§16).
     *
     * Nothing else hangs `orgId` off itself: categories, products, orders, and
     * traffic all reach their org through `siteId`, so there is exactly one
     * place tenancy can be got wrong, and one place to fix it. A denormalized
     * copy on four more tables would be faster and would eventually disagree
     * with this one.
     *
     * `NOT NULL` since migration 0005. A nullable version failed closed — an
     * unassigned site matched no org filter — but "invisible" is a weaker
     * guarantee than "cannot exist".
     */
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /**
     * The merchant's own hostname, lowercased and bare — `shop.acme.com`.
     *
     * **Set only through `domains.connect`**, never as a site field: the routes
     * refuse it by name (`SITE_FIELDS_ELSEWHERE`). It used to be plain text any
     * role could write, which meant one org could claim a hostname belonging to
     * another and answer for it the moment DNS pointed here.
     */
    customDomain: text("custom_domain"),
    /**
     * Whether ownership of `customDomain` has been proved (migration 0031).
     *
     * **Only `verified` resolves.** `pending` is a claim, and a claim is not
     * evidence: several orgs may hold a pending claim on the same hostname at
     * once, which is exactly what stops a squatter from locking out the real
     * owner. A partial unique index makes `verified` exclusive.
     */
    domainStatus: text("domain_status", { enum: ["none", "pending", "verified"] })
      .notNull()
      .default("none"),
    /**
     * The nonce published as a DNS TXT record to prove control of the domain.
     *
     * Per site rather than per org: two sites in one org claiming the same
     * hostname is still two claims, and one token shared between them would
     * verify both.
     */
    domainVerificationToken: text("domain_verification_token"),
    domainVerifiedAt: timestamp("domain_verified_at", { withTimezone: true }),
    /** When DNS was last read. Distinguishes "never checked" from "checked, not there yet". */
    domainCheckedAt: timestamp("domain_checked_at", { withTimezone: true }),
    /** Why the last check did not verify, in words a merchant can act on. */
    domainLastError: text("domain_last_error"),
    status: text("status", { enum: ["draft", "live", "paused"] })
      .notNull()
      .default("draft"),
    themeId: text("theme_id", {
      enum: ["studio", "atlas", "noir", "bloom"],
    })
      .notNull()
      .default("studio"),
    indexed: boolean("indexed").notNull().default(true),
    agentDiscovery: boolean("agent_discovery").notNull().default(true),
    purchasesEnabled: boolean("purchases_enabled").notNull().default(true),
    paymentProviders: jsonb("payment_providers")
      .$type<PaymentProviders>()
      .notNull()
      .default(DEFAULT_PAYMENT_PROVIDERS),
    walletAddress: text("wallet_address"),
    googleSiteVerification: text("google_site_verification"),
    /**
     * Whether Markii may email this store's shoppers about carts they left
     * behind (§24). **Opt-in, and off by default**: the mail goes from the
     * merchant's own domain to their own customers and lands on their sending
     * reputation, so turning it on for everyone because the feature shipped
     * would be sending on their behalf without being asked.
     */
    abandonedCartEmails: boolean("abandoned_cart_emails").notNull().default(false),
    /**
     * Days a cart nobody bought is kept after it stops working (D80, migration
     * 0073). The merchant's choice as made: read it through `cartDaysKept`, which
     * applies the plan's limit.
     */
    abandonedCartDays: integer("abandoned_cart_days").notNull().default(DEFAULT_CART_DAYS),
    /**
     * Whether Markii emails the merchant about each new order (D66, migration
     * 0066). On by default: it is Markii's own mail to the merchant, and a sale
     * nobody hears about is worse than one email too many.
     */
    newOrderEmails: boolean("new_order_emails").notNull().default(true),
    /**
     * `staff.id` of the team members who get this store's own emails: new orders,
     * low stock, bank payments and order emails that did not arrive (D168, migration
     * 0091). Empty is the organization's billing email. Read it only through
     * `storeRecipients` (`lib/email/store-recipients.ts`), which drops anyone who has
     * left the team or lost the store.
     */
    alertStaffIds: jsonb("alert_staff_ids").$type<string[]>().notNull().default([]),
    /** The next order's number. Only the database moves it (see `orders.number`). */
    nextOrderNumber: integer("next_order_number").notNull().default(1001),
    /**
     * Markii emails the merchant when an item has this many or fewer left, and when
     * it sells out (D81, migration 0074). 0 is only when it sells out; null is never.
     */
    lowStockEmailAt: integer("low_stock_email_at").default(DEFAULT_LOW_STOCK),
    /**
     * Where customers' replies to this store's emails go, and the address those
     * emails name (D106, migration 0079). Null: replies go where `replyAddress`
     * (`lib/email/index.ts`) says, which can be the billing email.
     */
    contactEmail: text("contact_email"),
    /**
     * Multi-language content (migration 0057): the language the store is
     * written in, served unprefixed, and the further languages it offers at
     * `/{code}/…`. Codes come from `STORE_LANGUAGES` (`@markii/renderer/i18n`)
     * — only languages whose storefront labels Markii has translated.
     * `languages` never contains `defaultLanguage`.
     */
    defaultLanguage: text("default_language").notNull().default("en"),
    languages: jsonb("languages").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sites_slug_uq").on(t.slug),
    index("sites_org_idx").on(t.orgId),
    /** Read on every custom-domain request, before anything renders. */
    index("sites_custom_domain_idx").on(t.customDomain),
    /**
     * A verified domain belongs to exactly one site — enforced here rather than
     * in application code, because the check and the write would otherwise race
     * and two storefronts would answer for one hostname.
     */
    uniqueIndex("sites_custom_domain_verified_uq")
      .on(t.customDomain)
      .where(sql`${t.domainStatus} = 'verified'`),
  ],
);

export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    parentId: integer("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("categories_site_slug_uq").on(t.siteId, t.slug),
    index("categories_site_idx").on(t.siteId),
    index("categories_parent_idx").on(t.parentId).where(sql`${t.parentId} is not null`),
  ],
);

/**
 * How a membership-granting product renews (§18.9).
 *
 * `none` is a one-off purchase that extends access and then lapses — the only
 * behaviour that existed before recurring billing. The other two make the sale a
 * Stripe Subscription **on the merchant's own account**.
 *
 * Declared here rather than beside `PLAN_IDS` because `products` below reads it
 * at module load: a `const` further down the file is hoisted but uninitialised,
 * so the table definition would throw before any query ran. TypeScript cannot
 * see that — only running the module does.
 */
export const MEMBERSHIP_INTERVALS = ["none", "month", "year"] as const;
export type MembershipInterval = (typeof MEMBERSHIP_INTERVALS)[number];

/**
 * A membership tier a store sells access with (§18.9).
 *
 * Tiers belong to a **store**, not an org: a customer is a customer of one
 * merchant's store (`customers` is keyed by `siteId`), so an entitlement that
 * spanned stores would cross a tenancy boundary the rest of the model does not.
 */
export const membershipTiers = pgTable(
  "membership_tiers",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    handle: text("handle").notNull(),
    description: text("description"),
    /**
     * Days a member keeps access after a paid period ends while the renewal is
     * still owed (D74). The merchant's choice; 0 is none. Read by `accessEndsAt`.
     */
    graceDays: integer("grace_days").notNull().default(3),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("membership_tiers_site_handle_uq").on(t.siteId, t.handle),
    index("membership_tiers_site_idx").on(t.siteId),
  ],
);

export const PRODUCT_CONDITIONS = ["new", "refurbished", "used"] as const;
export type ProductCondition = (typeof PRODUCT_CONDITIONS)[number];

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    categoryId: integer("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    priceCents: integer("price_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    sku: text("sku"),
    /**
     * Who makes it, its barcode number and its condition, as shopping sites ask for
     * them (migration 0088, D160). A missing brand or barcode is said to be missing,
     * never filled in with a guess: these sites check them against their own records.
     */
    brand: text("brand"),
    gtin: text("gtin"),
    condition: text("condition", { enum: PRODUCT_CONDITIONS }).notNull().default("new"),
    /**
     * What it cost before a sale, **while it has no variants**: each variant has its
     * own (D164). It is a sale only while this is above the price (`regularPriceOf`).
     */
    compareAtMinor: integer("compare_at_minor"),
    stock: integer("stock").notNull().default(0),
    images: jsonb("images").$type<string[]>().notNull().default([]),
    enabled: boolean("enabled").notNull().default(true),
    /**
     * Whether tax is charged on it, **while it has no variants**: each variant has
     * its own `taxable`, and new ones start from this (migration 0063, D60).
     */
    taxable: boolean("taxable").notNull().default(true),
    /**
     * Whether it is delivered, **while it has no variants**: each variant has its
     * own, and new ones start from this (migration 0075, D88). Null means nobody
     * has said. It then sells as every such product did before the question
     * existed, with no delivery charge and no address asked for.
     */
    requiresShipping: boolean("requires_shipping"),
    /** For weight-based rates. A product with variants has one on each. */
    weightGrams: integer("weight_grams"),
    /**
     * Whether stock is counted, variants included (migration 0064, D61). False:
     * always available, nothing to run out of — what a download or a membership
     * starts as. Read it through `lib/commerce/live-stock.ts`.
     */
    trackStock: boolean("track_stock").notNull().default(true),
    /** Whether shoppers see how many are left. Sold out is said either way. */
    showStock: boolean("show_stock").notNull().default(true),
    suggestedProductIds: jsonb("suggested_product_ids").$type<number[]>().notNull().default([]),
    addOns: jsonb("add_ons").$type<AddOn[]>().notNull().default([]),
    /**
     * Digital delivery policy (§18.8). Both null by default, which means
     * unlimited downloads that never expire.
     *
     * **Whether a product is digital is derived, not stored** — it is digital if
     * it has assets or licence keys attached. A separate `isDigital` flag would
     * be a second source of truth that can disagree with the attachments, and
     * the disagreement would surface as a paid order delivering nothing.
     */
    downloadLimit: integer("download_limit"),
    downloadExpiryDays: integer("download_expiry_days"),
    /**
     * Membership gating (§18.9). Two independent relationships, deliberately not
     * one field:
     *
     * - `requiresTierId` — only members of that tier may view or buy this.
     * - `grantsTierId` — buying this *confers* that tier, for
     *   `grantsDurationDays` (null = no expiry).
     *
     * A product may do both: a "renewal" is a product that requires the tier it
     * grants. Collapsing them into one column would make that inexpressible.
     */
    requiresTierId: integer("requires_tier_id").references(() => membershipTiers.id, {
      onDelete: "set null",
    }),
    grantsTierId: integer("grants_tier_id").references(() => membershipTiers.id, {
      onDelete: "set null",
    }),
    grantsDurationDays: integer("grants_duration_days"),
    /**
     * Whether buying this **renews by itself** (§18.9).
     *
     * `none` is the original behaviour and stays the default: a one-off purchase
     * that extends `ends_at` by `grants_duration_days` and then lapses.
     *
     * `month` / `year` make the purchase a **Stripe Subscription on the
     * merchant's own connected account** — shopper pays merchant (D4). That choice is what makes recurring memberships possible at
     * all here: **Stripe is the scheduler.** Nothing in this deployment runs
     * jobs, so a renewal Markii had to trigger itself would simply never happen.
     * Each Stripe invoice extends `ends_at`, and a cancellation just stops the
     * invoices — which keeps membership status *derived* rather than stored,
     * exactly as `customer_memberships` requires.
     */
    grantsRenewalInterval: text("grants_renewal_interval", { enum: MEMBERSHIP_INTERVALS })
      .notNull()
      .default("none"),
    /**
     * **Not used since 2026-12-25 (D93); never read it.** One Price per product went
     * on charging the old amount after a price change. `recurringPrice` asks Stripe
     * for the Price with the right terms instead. The column stays only because
     * dropping it would break the version still deployed while the new one goes out.
     */
    stripeRecurringPriceId: text("stripe_recurring_price_id"),
    /**
     * Storefront search (G6): Postgres full-text search over the fields a
     * shopper or a buyer agent would type — no separate search vendor, because
     * a per-store catalogue is small and the database already holds it.
     *
     * **Generated, never written**, so it cannot drift from the columns it
     * indexes: an importer, an action, and a seed script all update `name` and
     * the vector follows. Name and SKU are weighted above the description so a
     * product *called* "leather wallet" outranks one that merely mentions one.
     * HTML tags are stripped from the description first, or every product would
     * match "strong" and "p".
     *
     * `english` is a fixed choice, matching the launch countries (G2: US, CA,
     * UK, AU). Stemming another language with the English dictionary is wrong
     * but not broken — the query is stemmed the same way, so exact words still
     * meet — and `searchProducts` falls back to a substring match for the rest.
     * A per-store language belongs on `sites` when a non-English store exists to
     * ask for it; putting the config in the expression now would freeze a guess.
     */
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${products.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${products.sku}, '')), 'A') || setweight(to_tsvector('english', regexp_replace(coalesce(${products.description}, ''), '<[^>]*>', ' ', 'g')), 'B')`,
    ),
    /**
     * Where an imported product came from (§5, D49). All null for a product
     * made in Markii. Written once, by `/api/import/commit`, and by nothing
     * else — no route accepts these fields, so a later edit cannot make a
     * product look imported or launder where it came from.
     *
     * `importSourceId` is the source platform's own id (Shopify product id,
     * WooCommerce product id), which is what lets a re-run of the same import
     * recognise a product it already brought in rather than duplicating it
     * under a slug that happened to change. CSV rows and scraped pages have no
     * stable id, so theirs is null and they fall back to the slug check.
     */
    importSource: text("import_source", { enum: ["csv", "shopify", "woocommerce", "scrape"] }),
    /** The product's page at the source, when there is one. */
    importSourceUrl: text("import_source_url"),
    importSourceId: text("import_source_id"),
    importedAt: timestamp("imported_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("products_site_slug_uq").on(t.siteId, t.slug),
    index("products_site_idx").on(t.siteId),
    index("products_category_idx").on(t.categoryId),
    index("products_requires_tier_idx").on(t.requiresTierId),
    index("products_grants_tier_idx").on(t.grantsTierId),
    index("products_search_idx").using("gin", t.searchVector),
    /**
     * One product per source product per site. Unique, not just an index: the
     * commit route's lookup is the friendly refusal, but two commits of one
     * import racing each other both pass it, and only this stops the second.
     */
    uniqueIndex("products_import_source_uq")
      .on(t.siteId, t.importSource, t.importSourceId)
      .where(sql`${t.importSourceId} is not null`),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
    /**
     * The number people see, counted per store from 1001 (D167, migration 0091). Orders
     * from before that keep the number they had, which was `id`.
     *
     * **Never set it.** A trigger (`assign_order_number`) does, under a lock on the
     * store's row, whoever inserts the order. `id` is still what the API, actions and
     * dashboard addresses take: two stores can both have an order 1001.
     */
    number: integer("number")
      .notNull()
      .$defaultFn(() => sql`default` as unknown as number),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    /**
     * Set for orders placed by a known shopper (§18.3). Null for the existing
     * agent-driven x402 orders, which carry no customer identity — and `set null`
     * on delete so a customer's erasure request does not destroy the merchant's
     * financial record.
     */
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    quantity: integer("quantity").notNull().default(1),
    status: text("status", { enum: ["pending", "success", "cancel", "failed"] })
      .notNull()
      .default("pending"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("USDC"),
    /** `free`: nothing was due, so no payment was taken (D96). */
    provider: text("provider", { enum: ["x402", "stripe", "free"] }).notNull().default("x402"),
    txHash: text("tx_hash"),
    /**
     * The rail's own identifier for the payment: a Stripe PaymentIntent id, or
     * the x402 transaction hash.
     *
     * `txHash` stays exactly as it is — v1, x402-only, and read by §1–8. This is
     * the **rail-neutral** field beside it, and a processor refund is why it has
     * to exist: reversing a card payment means naming the intent it reverses,
     * and the order is the only record a refund starts from. Before this, a
     * Stripe order stored its intent id solely on the checkout session, so the
     * order — the merchant's financial record — could not say what was charged.
     */
    paymentReference: text("payment_reference"),
    /**
     * The connected account `paymentReference` is on (D56). An org can move
     * between its own Stripe account and one Markii opened, and a charge can
     * only be refunded on the account that took it. Null for x402, and for card
     * orders whose org had no account connected when 0060 backfilled them.
     */
    stripeAccountId: text("stripe_account_id"),
    agentUserAgent: text("agent_user_agent").notNull().default(""),
    agentName: text("agent_name").notNull().default("Other"),
    /** Where the shopper came from, copied from the cart (D161). Null: not known. */
    source: text("source"),
    agentWalletAddress: text("agent_wallet_address"),
    /**
     * The money broken out, frozen from the checkout session (§18.7).
     *
     * `amountCents` stays the total and stays named as it is — the v1 `Cents`
     * fields do not get renamed (`CLAUDE.md`). But a refund cannot be metered
     * correctly from a total alone: net sales exclude tax and shipping
     * (`docs/PRICING.md` §4.1), so refunding $50 that contained $4 tax and $5
     * postage must meter −$41, and there is no way to know that after the fact
     * unless the split was written down when the order was created.
     */
    subtotalMinor: integer("subtotal_minor").notNull().default(0),
    discountMinor: integer("discount_minor").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    shippingMinor: integer("shipping_minor").notNull().default(0),
    /**
     * Where it goes and the delivery option chosen, by name (D88), copied from the
     * checkout so the merchant can send it. An order of downloads can carry an
     * address too, given to work out the tax.
     */
    shippingAddress: jsonb("shipping_address").$type<CartAddress | null>(),
    shippingMethod: text("shipping_method"),
    /**
     * The Stripe Tax transaction backing this order's tax (§18.6), on the
     * merchant's own account.
     *
     * Null on every other path and that is not a gap: a manual-rate store, a
     * `provider: "none"` store, and an order placed before Stripe Tax existed
     * all have tax that Stripe was never asked about. It is set only when Stripe
     * calculated the tax *and* accepted the transaction, so its presence is the
     * one honest answer to "is this order in the merchant's Stripe Tax report?"
     * — and it is what a refund reverses against.
     */
    taxTransactionId: text("tax_transaction_id"),
    /** Gross refunded so far, across every refund on this order. */
    refundedMinor: integer("refunded_minor").notNull().default(0),
    /**
     * Where the money stands, kept beside `status` rather than folded into it.
     *
     * `status` is v1's payment outcome and existing code branches on `success`;
     * widening that enum would silently change what every one of those branches
     * means. Refund state is a second axis and gets its own column.
     */
    financialStatus: text("financial_status", {
      enum: ["pending", "paid", "partially_refunded", "refunded", "voided"],
    })
      .notNull()
      .default("pending"),
    /** Manual fulfillment only — Markii does not do fulfillment logistics (`docs/PLAN.md` §3). */
    fulfillmentStatus: text("fulfillment_status", {
      enum: ["unfulfilled", "partially_fulfilled", "fulfilled", "not_required"],
    })
      .notNull()
      .default("unfulfilled"),
    /**
     * Where confirmations and refund notices go. Copied from the checkout
     * session rather than read through `customerId`, because guests have no
     * customer record. Null for an agent's order, and once the buyer is erased
     * (`lib/commerce/erase-customer.ts`), which is refused while it is needed.
     */
    email: text("email"),
    /**
     * The storefront language the order was placed in (D55, migration 0058) —
     * which language its mail goes out in. Copied from the cart at completion.
     * Null means the store's own language: every order before 0058, every
     * agent (x402) order, and every order placed at the store's plain address.
     */
    language: text("language"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("orders_site_idx").on(t.siteId),
    uniqueIndex("orders_site_number_uq").on(t.siteId, t.number),
    index("orders_created_idx").on(t.createdAt),
    index("orders_financial_status_idx").on(t.financialStatus),
    index("orders_fulfillment_status_idx").on(t.fulfillmentStatus),
    // Stripe's refund and dispute events name a PaymentIntent, never an order —
    // this is the only way back to ours.
    index("orders_payment_reference_idx").on(t.paymentReference),
    // One customer's orders, newest first (D79): the customer screens, and the shopper's own account.
    index("orders_customer_idx").on(t.customerId, t.createdAt),
    // Orders placed as a guest, found by the address the shopper proved is theirs (`lib/storefront/shopper-orders.ts`).
    index("orders_guest_email_idx").on(t.siteId, sql`lower(${t.email})`).where(sql`${t.customerId} is null`),
    index("orders_product_idx").on(t.productId).where(sql`${t.productId} is not null`),
  ],
);

/**
 * The stock level each item was at when `lib/email/low-stock.ts` last looked (D81,
 * migration 0074), so a merchant is told of a drop once. `variantId` is null for a
 * product with no variants. Never read this as current stock.
 */
export const stockAlerts = pgTable(
  "stock_alerts",
  {
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: integer("variant_id").references((): AnyPgColumn => variants.id, { onDelete: "cascade" }),
    level: text("level", { enum: STOCK_LEVELS }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Nulls count as equal, or a product with no variants would be a new item every hour.
    unique("stock_alerts_item_uq").on(t.productId, t.variantId).nullsNotDistinct(),
    index("stock_alerts_variant_idx").on(t.variantId),
  ],
);

/** Storefront page views. **Deleted after 13 months** (D77, `lib/retention.ts`). */
export const agentTraffic = pgTable(
  "agent_traffic",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    path: text("path").notNull(),
    agentUserAgent: text("agent_user_agent").notNull().default(""),
    agentName: text("agent_name").notNull().default("Other"),
    /** Where the visitor came from (`lib/traffic-source.ts`, D161). Null: another page of the store, or not known. */
    source: text("source"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("traffic_site_idx").on(t.siteId, t.createdAt),
    index("traffic_created_idx").on(t.createdAt),
    index("agent_traffic_product_idx").on(t.productId).where(sql`${t.productId} is not null`),
  ],
);

/**
 * Per-org integration credentials.
 *
 * `provider` used to be the primary key, which silently made the table
 * single-tenant: the second organization to connect Stripe would have
 * overwritten the first one's credentials. The key is now `(orgId, provider)`,
 * with a surrogate id so the row can be referenced.
 */
export const integrations = pgTable(
  "integrations",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["x402", "google", "stripe"] }).notNull(),
    status: text("status", { enum: ["connected", "not_connected", "error"] })
      .notNull()
      .default("not_connected"),
    config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
    message: text("message"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("integrations_org_provider_uq").on(t.orgId, t.provider),
    index("integrations_org_idx").on(t.orgId),
  ],
);

// ---------------------------------------------------------------------------
// Tenancy — Organization → Stores → Staff (§16)
// ---------------------------------------------------------------------------

export type StaffRole =
  | "owner"
  | "administrator"
  | "catalog_manager"
  | "commerce_manager"
  | "analyst"
  | "developer"
  | "viewer";

/** The plans anyone can buy, with one published price each (`lib/plans.ts`). */
export const PUBLIC_PLAN_IDS = ["starter", "growth", "scale"] as const;
export type PublicPlanId = (typeof PUBLIC_PLAN_IDS)[number];

/** `enterprise` has no published price: its terms are agreed per merchant (D59). */
export const PLAN_IDS = [...PUBLIC_PLAN_IDS, "enterprise"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/**
 * What one merchant agreed with Markii (D59). Written only by an operator, through
 * `platform.setEnterpriseTerms`. Money is minor units; the price is in USD like
 * every plan price, the threshold in the org's billing currency like every
 * threshold.
 */
export type EnterpriseTerms = {
  monthlyPriceMinor: number;
  gmvThresholdMinor: number;
  overageRateBps: { physical: number; digital: number };
  storeLimit: number;
  media: { storageGb: number; monthlyEgressGb: number };
  /** Absent on terms from before 2026-12-25: `enterpriseCartMaxDays` (`lib/plans.ts`) reads it. */
  abandonedCartMaxDays?: number;
};

/**
 * How Markii's sales fee is collected (D59). `per_sale` takes it out of each card
 * sale above the threshold; `invoice` adds it to the monthly Markii invoice, and
 * is honoured only on Enterprise (`collectsPerSale`, `lib/billing/sale-fee.ts`).
 */
export const FEE_COLLECTIONS = ["per_sale", "invoice"] as const;
export type FeeCollection = (typeof FEE_COLLECTIONS)[number];

/** One checkout's sales fee per fee class, with the terms it was worked out on. */
export type SaleFee = Record<
  "physical" | "digital",
  /** The fee and the part of the sale it is on are in the sale's currency; the threshold is in US cents (D134). */
  { feeMinor: number; billableMinor: number; thresholdMinor: number; overageRateBps: number }
>;

/**
 * Stripe's subscription statuses, stored verbatim (§17).
 *
 * **Wider than the five §17 renders**, on purpose. The column is a mirror of
 * Stripe, and collapsing `incomplete` into `canceled` at write time would lose
 * the difference between a signup that stalled in Elements and a merchant who
 * was paying and stopped — the first is worth an email, the second is churn.
 *
 * Which of these actually *grant* the plan is a separate question, answered in
 * one place by `statusGrantsPlan` (`lib/billing/mirror.ts`), never by reading
 * this column directly.
 */
export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "incomplete",
  "incomplete_expired",
  "paused",
] as const;
export type SubscriptionStatusValue = (typeof SUBSCRIPTION_STATUSES)[number];

export const BILLING_INTERVALS = ["month", "year"] as const;

/**
 * An org owns billing; stores are the existing `sites`. A user may belong to
 * several orgs (agencies build stores for clients), so membership lives in
 * `staff` rather than on the user.
 *
 * Identity comes from Supabase Auth; `owner_id` and `staff.user_id` hold
 * `auth.users.id`. There is deliberately **no foreign key** to `auth.users`:
 * it lives in another schema owned by `supabase_auth_admin`, and coupling our
 * migration chain to Supabase's internal schema is a bad trade for a constraint
 * we can enforce in the action registry.
 */
export const organizations = pgTable(
  "organizations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    ownerId: text("owner_id").notNull(),
    billingEmail: text("billing_email").notNull(),
    /** Billing currency, ISO 4217. Minor-unit exponent derives from this, never a constant (D31). */
    currency: text("currency").notNull().default("USD"),
    country: text("country").notNull().default("US"),
    /**
     * Where Markii invoices this merchant (G3). Stripe Tax on Markii's **own**
     * subscription — the opposite direction of money from §18.6 — decides what
     * is owed from the customer's address, so without one no tax can be
     * computed and the subscription is created untaxed. Null until the merchant
     * supplies it; `country` above is the trading country and predates this,
     * and is deliberately not read as a billing location (a country alone is
     * not a taxable address anywhere Markii sells).
     */
    billingAddress: jsonb("billing_address").$type<BillingAddress | null>(),
    planId: text("plan_id", { enum: PLAN_IDS }).notNull().default("starter"),
    /**
     * When Markii gave this account its plan at no charge (D178), through
     * `platform.setPlan`. While it is set, `planId` is Markii's to move and Stripe's
     * answers do not change it, the account is in good standing, and the sales fee is
     * nothing. Null for everyone who pays, or is on their free month.
     */
    planGivenAt: timestamp("plan_given_at", { withTimezone: true }),
    /**
     * Add-ons and purchased extras. Entitlements are otherwise **derived** from
     * `planId` in `lib/plans.ts` rather than stored — a denormalized copy drifts
     * from the plan table the moment pricing changes, and then gates disagree.
     */
    addOnAgentOps: boolean("add_on_agent_ops").notNull().default(false),
    addOnChargebackAssist: boolean("add_on_chargeback_assist").notNull().default(false),
    extraStorefronts: integer("extra_storefronts").notNull().default(0),
    /**
     * The Enterprise terms agreed with this merchant (D59), null for everyone
     * else. Having them is an **offer**, not the plan: `planId` becomes
     * `enterprise` only when Stripe says the subscription is paid.
     */
    enterpriseTerms: jsonb("enterprise_terms").$type<EnterpriseTerms | null>(),
    /** See `FEE_COLLECTIONS`. Read it through `collectsPerSale`, never directly. */
    feeCollection: text("fee_collection", { enum: FEE_COLLECTIONS }).notNull().default("per_sale"),
    /**
     * Markii's own subscription (§17) — a **mirror of Stripe**, never the
     * authority. Stripe decides; these columns exist because every gate reads
     * `plan_id` synchronously and cannot call Stripe on each request.
     *
     * All of it lives on **Markii's platform account**, not on the merchant's
     * Connect account: this is Markii charging the merchant, the opposite
     * direction from `lib/payments/`, where a shopper pays the merchant (D4).
     *
     * Written from exactly two places — the `billing.changePlan` action and the
     * `customer.subscription.*` webhook — both through `lib/billing/mirror.ts`,
     * so they cannot derive different entitlements from the same event.
     */
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    subscriptionStatus: text("subscription_status", { enum: SUBSCRIPTION_STATUSES }),
    subscriptionInterval: text("subscription_interval", { enum: BILLING_INTERVALS }),
    /**
     * The **Stripe billing** period, which is not the metering period. Threshold
     * fees are measured over calendar months (`fee_assessments`); these bounds
     * are when the subscription renews. Conflating them would show a merchant a
     * fee window that does not match their invoice.
     */
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /**
     * **The free month, and deliberately not `trial_ends_at` above.** That one is
     * a mirror of Stripe's `subscription.trial_end` — `mirrorSubscription`
     * overwrites it on every webhook and `mirrorCancellation` nulls it — so
     * storing the signup trial there would have it erased by the first
     * subscription event, taking a merchant's store offline mid-trial.
     *
     * Markii's own trial has no Stripe object behind it at all: signup takes no
     * card, so there is nothing for Stripe to schedule. That is also why this is
     * a date rather than a status — **standing is derived per request**
     * (`lib/billing/standing.ts`), never swept. Nothing in this codebase runs on
     * a clock that could flip a stored flag at the right moment, and a stored
     * "trialing" would keep granting access long after it ran out.
     */
    freeTrialEndsAt: timestamp("free_trial_ends_at", { withTimezone: true }),
    /**
     * When the "your trial is ending" mail went out, so it goes **once**.
     *
     * Claimed before the send, like the abandoned-cart reminder: a crash then
     * costs one missed email rather than a daily repeat at the merchant's
     * address and Markii's sending reputation.
     */
    trialReminderSentAt: timestamp("trial_reminder_sent_at", { withTimezone: true }),
    /**
     * When the subscription first went `past_due` in the current dunning
     * episode (D10). Written by `mirrorSubscription` on the transition in,
     * **kept through `unpaid`** (Stripe giving up does not restart the clock),
     * and cleared the moment a status that grants — or a cancellation — arrives.
     *
     * A timestamp, not a step. The step is derived from it and `now` on every
     * request (`lib/billing/dunning.ts`), for the same reason standing and
     * membership status are derived: nothing here runs on a clock that could
     * be trusted to flip a stored step on the right day.
     */
    pastDueSince: timestamp("past_due_since", { withTimezone: true }),
    /**
     * Held by Markii itself (G12) — set by a platform operator through
     * `platform.suspendOrg`, cleared by `platform.unsuspendOrg`, nothing else.
     *
     * A timestamp rather than a flag for the same reason standing is derived:
     * `accountStanding` reads it on every request and answers `suspended`
     * ahead of every billing state, so the store stops at the second it is
     * set and nothing has to sweep. **Distinct from every billing hold** —
     * paying does not lift it, so the merchant is told `ACCOUNT_SUSPENDED`
     * and pointed at support, never at the subscribe button.
     *
     * `suspendedBy` is the operator's user id, kept here as well as in the
     * audit log so the org row itself says who — the audit row is the
     * merchant's view and can be filtered; this cannot.
     */
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspendedReason: text("suspended_reason"),
    suspendedBy: text("suspended_by"),
    /**
     * Closed by its owner (D70, `org.close`). Everything goes offline at once and
     * nothing is deleted until `eraseDate(closedAt)`; until then `org.reopen`
     * clears it. A timestamp, read on every request like `suspendedAt`.
     */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: text("closed_by"),
    /**
     * When the account's data was deleted (`lib/account/erase.ts`). The row
     * itself stays, emptied of anything personal, because Markii's fee records
     * and the theme licences other merchants bought hang off it.
     */
    erasedAt: timestamp("erased_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("organizations_slug_uq").on(t.slug),
    index("organizations_owner_idx").on(t.ownerId),
    /**
     * Webhooks arrive knowing only Stripe's ids, so this is the lookup that
     * resolves an event to a tenant. Unique because two orgs sharing a
     * subscription would make that resolution ambiguous — and the wrong answer
     * changes somebody's entitlements.
     */
    uniqueIndex("organizations_stripe_customer_uq").on(t.stripeCustomerId),
    uniqueIndex("organizations_stripe_subscription_uq").on(t.stripeSubscriptionId),
  ],
);

/**
 * MFA recovery codes for a staff account (D40).
 *
 * **Supabase ships TOTP and no backup codes**, so without this table a merchant
 * who loses their phone loses their store, their catalogue, and their money —
 * recoverable only by a hand-run service-role reset. D40 makes MFA mandatory for
 * every merchant, which turns that from an unlucky edge case into a guaranteed
 * one at some volume.
 *
 * **Keyed by `auth.users.id`, not by staff membership.** A person in three
 * organizations has one set of factors and one set of codes; scoping these to
 * `staff` would mint three, and using the wrong org's would look like a forged
 * code. No foreign key, matching `staff.userId` — the `auth` schema belongs to
 * `supabase_auth_admin`.
 *
 * **Only hashes are stored.** A recovery code is a bearer credential equivalent
 * to the second factor, so a database leak that included them would hand over
 * every account MFA was protecting.
 */
export const mfaRecoveryCodes = pgTable(
  "mfa_recovery_codes",
  {
    id: text("id").primaryKey(),
    /** `auth.users.id`. */
    userId: text("user_id").notNull(),
    /** scrypt(code, salt) — never the code. */
    codeHash: text("code_hash").notNull(),
    salt: text("salt").notNull(),
    /**
     * Single use. Consumed rather than deleted so "a code was used at this
     * time" survives, which is the first thing anyone asks when an account is
     * accessed unexpectedly.
     */
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("mfa_recovery_codes_user_idx").on(t.userId),
    // Regenerating replaces the whole set, so one hash can appear once per user.
    uniqueIndex("mfa_recovery_codes_hash_uq").on(t.userId, t.codeHash),
  ],
);

export const staff = pgTable(
  "staff",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** `auth.users.id`. Null while the invitation is outstanding. */
    userId: text("user_id"),
    name: text("name").notNull().default(""),
    email: text("email").notNull(),
    role: text("role", {
      enum: [
        "owner",
        "administrator",
        "catalog_manager",
        "commerce_manager",
        "analyst",
        "developer",
        "viewer",
      ],
    }).notNull(),
    /**
     * Per-store scoping: an array of site ids, or `"all"`.
     *
     * The default is written as raw SQL because `.default("all")` emits
     * `DEFAULT 'all'` — a bare token that is not valid JSON, so the CREATE TABLE
     * fails outright. jsonb needs the quotes to be part of the value.
     */
    storeIds: jsonb("store_ids")
      .$type<number[] | "all">()
      .notNull()
      .default(sql`'"all"'::jsonb`),
    status: text("status", { enum: ["active", "invited", "disabled"] })
      .notNull()
      .default("invited"),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("staff_org_email_uq").on(t.orgId, t.email),
    index("staff_user_idx").on(t.userId),
    index("staff_org_idx").on(t.orgId),
  ],
);

// ---------------------------------------------------------------------------
// Commerce core — variants & inventory (§18.1, Phase C)
// ---------------------------------------------------------------------------

/**
 * A product's option axes — "Size", "Color". `values` is ordered; the variant
 * matrix is the cartesian product of every option's values.
 */
export const productOptions = pgTable(
  "product_options",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    values: jsonb("values").$type<string[]>().notNull().default([]),
  },
  (t) => [
    uniqueIndex("product_options_product_name_uq").on(t.productId, t.name),
    index("product_options_product_idx").on(t.productId),
  ],
);

/**
 * A sellable variant. **Money is in minor units with a `Minor` suffix** (D31) —
 * the exponent comes from the currency, never a hardcoded 100.
 */
export const variants = pgTable(
  "variants",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** Display title, derived from `optionValues` — "Navy / L". */
    title: text("title").notNull(),
    /** `{ Color: "Navy", Size: "L" }`. The identity of a variant within its product. */
    optionValues: jsonb("option_values").$type<Record<string, string>>().notNull().default({}),
    sku: text("sku"),
    barcode: text("barcode"),
    priceMinor: integer("price_minor").notNull(),
    compareAtMinor: integer("compare_at_minor"),
    costMinor: integer("cost_minor"),
    weightGrams: integer("weight_grams"),
    requiresShipping: boolean("requires_shipping").notNull().default(true),
    taxable: boolean("taxable").notNull().default(true),
    taxCode: text("tax_code"),
    imageId: text("image_id"),
    /** `deny` stops at zero; `continue` allows overselling deliberately. */
    inventoryPolicy: text("inventory_policy", { enum: ["deny", "continue"] })
      .notNull()
      .default("deny"),
    position: integer("position").notNull().default(0),
    /**
     * When its option was removed from the product (D105, migration 0079). It is no
     * longer for sale, and stays here because orders, refunds and stock history
     * name it, and so that putting the option back brings it back as it was.
     * **Anything that lists or sells a product's variants filters on `offered`**
     * (`lib/commerce/offered.ts`).
     */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("variants_product_idx").on(t.productId),
    // A product cannot have two variants for the same option combination.
    uniqueIndex("variants_product_options_uq").on(t.productId, t.optionValues),
  ],
);

// ---------------------------------------------------------------------------
// Customers (§18.3)
// ---------------------------------------------------------------------------

/**
 * A shopper record, per store.
 *
 * **Not the same thing as a login.** Guest checkout creates a customer with no
 * `authUserId`; an account links one later. Keeping them separate is what lets a
 * merchant have customers before shopper accounts exist at all.
 *
 * **PII rules (§18.3):** never log or prompt-inject these records, support
 * export and deletion, and marketing consent is explicit, timestamped, and never
 * defaulted on.
 *
 * `ordersCount` and `totalSpentMinor` are **derived**, never stored — a
 * denormalised total drifts after the first refund and then the customer list
 * disagrees with the orders list. Same reasoning as inventory levels and plan
 * entitlements.
 */
export const customers = pgTable(
  "customers",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /**
     * `auth.users.id` when this shopper has an account (D32 — staff and shoppers
     * share one Supabase project). Null for guests. No foreign key: the `auth`
     * schema is owned by `supabase_auth_admin`.
     */
    authUserId: text("auth_user_id"),
    email: text("email").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    phone: text("phone"),
    /** Never defaults to true. Consent is given, not assumed. */
    acceptsMarketing: boolean("accepts_marketing").notNull().default(false),
    /** When consent was given. Null whenever `acceptsMarketing` is false. */
    marketingConsentAt: timestamp("marketing_consent_at", { withTimezone: true }),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    note: text("note"),
    /**
     * This shopper as a Customer on the **merchant's** Stripe account (§18.9),
     * created only when they buy a recurring membership.
     *
     * Scoped to the store for the same reason the row is: the shopper is the
     * *merchant's* customer, not Markii's, and the same person buying from two
     * merchants is two Stripe customers on two unrelated accounts. It is
     * therefore useless against Markii's platform key — reading it without a
     * `Stripe-Account` header finds nothing, or worse, someone else.
     */
    stripeCustomerId: text("stripe_customer_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One customer record per email per store. The same person shopping at two
    // merchants is two records — they are the merchants' customers, not Markii's.
    uniqueIndex("customers_site_email_uq").on(t.siteId, t.email),
    /**
     * Unique **per site**, not globally: two merchants' accounts can legitimately
     * mint the same `cus_…` id, and a global unique would reject the second
     * merchant's shopper for a collision that is not one.
     */
    uniqueIndex("customers_site_stripe_customer_uq").on(t.siteId, t.stripeCustomerId),
    index("customers_site_idx").on(t.siteId),
    index("customers_auth_user_idx").on(t.authUserId),
  ],
);

/**
 * A customer's membership in one tier (§18.9).
 *
 * **There is no `status` column, and that is deliberate.** Nothing in this
 * deployment schedules jobs — the same constraint that keeps readiness issues
 * unstored and the §4.5 t12 rollup unbuilt — so a stored `"active"` would go on
 * claiming access the moment `endsAt` passed, with no job to correct it. Status
 * is *derived* from these columns at read time by `membershipStatus()`, which
 * cannot go stale.
 *
 * `revokedAt` is separate from `endsAt` for the same reason a refund is its own
 * record: "the merchant took this away" and "this ran out" are different facts,
 * and a merchant investigating a complaint needs to tell them apart.
 */
export const customerMemberships = pgTable(
  "customer_memberships",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    tierId: integer("tier_id")
      .notNull()
      .references(() => membershipTiers.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    /** Null means no expiry — a lifetime membership, not an unset field. */
    endsAt: timestamp("ends_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    source: text("source", { enum: ["purchase", "manual"] }).notNull(),
    /** The order that conferred it, when it came from a purchase. */
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    /**
     * The Stripe Subscription **on the merchant's account** that renews this
     * (§18.9). Null for a one-off purchase or a manual grant, which is most of
     * them.
     *
     * **It does not decide whether the membership is active** — `ends_at` still
     * does, derived at read time. This only records what will extend `ends_at`
     * next. That separation is what keeps the no-stored-status invariant intact:
     * if Stripe stops billing for any reason, the membership lapses on its own
     * rather than staying "active" because a subscription row said so.
     */
    stripeSubscriptionId: text("stripe_subscription_id"),
    /** The connected account that subscription is on — it keeps renewing there after a move (D56). */
    stripeAccountId: text("stripe_account_id"),
    /**
     * When the shopper (or merchant) stopped the renewal. Access continues to
     * `ends_at` — they paid for the period, and cutting it short would delete
     * time they already bought.
     *
     * Distinct from `revoked_at`, which is the merchant taking access away *now*.
     * A member investigating "why did this stop" needs to tell those apart.
     */
    renewalCanceledAt: timestamp("renewal_canceled_at", { withTimezone: true }),
    /**
     * The last Stripe invoice that extended this membership — **the renewal
     * idempotency key**.
     *
     * Stripe redelivers a webhook for three days, and `invoice.paid` is what
     * buys another period. Without recognising a repeat, one payment could
     * extend a member by three periods; the webhook table's dedupe does not
     * cover it, because a genuinely *new* invoice must always be applied and a
     * redelivery of an old one never must.
     */
    lastRenewalInvoiceId: text("last_renewal_invoice_id"),
    /**
     * When the renewal payment last failed, cleared by the next one that works
     * (D73). **Not a status**: when access stops is `accessEndsAt()` (D74). It is what the
     * member and the merchant are shown.
     */
    renewalFailedAt: timestamp("renewal_failed_at", { withTimezone: true }),
    /** The unpaid Stripe invoice: what "Pay now" opens, and what stops a retry sending the mail again. */
    renewalFailedInvoiceId: text("renewal_failed_invoice_id"),
    /**
     * When a member who started free, or at a lower first price, is first charged in
     * full (D114, D116, D117). Null for everyone else, and again once that payment has
     * been taken or has failed. Stripe holds the real date: the reminder job reads it
     * there and corrects this one.
     */
    firstChargeAt: timestamp("first_charge_at", { withTimezone: true }),
    /** When the member was emailed about it. Cleared if the date moves, so the new one is told. */
    firstChargeRemindedAt: timestamp("first_charge_reminded_at", { withTimezone: true }),
    /** When they joined a renewing membership, until they have been emailed its terms (D117). Null after that. */
    joinMailDueAt: timestamp("join_mail_due_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /**
     * One row per customer per tier. Renewing **extends `endsAt`** on the
     * existing row rather than inserting a second — two overlapping rows for the
     * same tier would make "is this person a member?" a question with two
     * answers, and the gate would have to pick one.
     */
    uniqueIndex("customer_memberships_customer_tier_uq").on(t.customerId, t.tierId),
    /** The hourly reminder job reads only these, which are few. */
    index("customer_memberships_join_mail_idx").on(t.joinMailDueAt).where(sql`join_mail_due_at is not null`),
    index("customer_memberships_first_charge_idx").on(t.firstChargeAt).where(sql`first_charge_at is not null`),
    index("customer_memberships_customer_idx").on(t.customerId),
    index("customer_memberships_tier_idx").on(t.tierId),
    /**
     * How a renewal webhook finds the membership to extend. Unique because one
     * Stripe subscription renews exactly one membership — two rows claiming it
     * would both be extended by a single payment.
     */
    uniqueIndex("customer_memberships_stripe_subscription_uq").on(t.stripeSubscriptionId),
    index("customer_memberships_order_idx").on(t.orderId).where(sql`${t.orderId} is not null`),
  ],
);

export const customerAddresses = pgTable(
  "customer_addresses",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    name: text("name"),
    line1: text("line1").notNull(),
    line2: text("line2"),
    city: text("city").notNull(),
    province: text("province"),
    postalCode: text("postal_code"),
    /** ISO 3166-1 alpha-2. */
    country: text("country").notNull(),
    phone: text("phone"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("customer_addresses_customer_idx").on(t.customerId)],
);

/**
 * Merchandising collections (§18.2).
 *
 * **Collections are not categories.** Categories (§3) are catalog taxonomy — where
 * a product lives. Collections are merchandising — how products are grouped for
 * sale ("Summer Sale", "Under £20"). A product has one category and many
 * collections. `docs/API.md` §18.2 is explicit that these must not be merged.
 */
export type CollectionRule = {
  field: "title" | "price" | "stock" | "sku";
  op: "eq" | "contains" | "gt" | "lt" | "starts_with";
  value: string;
};

export const collections = pgTable(
  "collections",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    handle: text("handle").notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    /** `manual` = an explicit product list; `automated` = whatever matches `rules`. */
    type: text("type", { enum: ["manual", "automated"] })
      .notNull()
      .default("manual"),
    rules: jsonb("rules").$type<CollectionRule[]>().notNull().default([]),
    rulesMatch: text("rules_match", { enum: ["all", "any"] })
      .notNull()
      .default("all"),
    sortOrder: text("sort_order", {
      enum: ["manual", "best_selling", "price_asc", "price_desc", "created_desc"],
    })
      .notNull()
      .default("manual"),
    /** Null until published — an unpublished collection is invisible to storefronts. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("collections_site_handle_uq").on(t.siteId, t.handle),
    index("collections_site_idx").on(t.siteId),
  ],
);

/** Manual membership and ordering. Unused by automated collections. */
export const collectionProducts = pgTable(
  "collection_products",
  {
    collectionId: integer("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.productId] }),
    index("collection_products_product_idx").on(t.productId),
  ],
);

/** Stock-holding locations. One default per store until multi-location matters. */
export const locations = pgTable(
  "locations",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    /**
     * Removed by the merchant (D154, migration 0086), and never deleted: the
     * stock ledger goes with a location that is, and it is append-only. **Whatever
     * lists or picks a location filters on `inUse`** (`lib/commerce/locations.ts`).
     * The default is never removed.
     */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("locations_site_idx").on(t.siteId),
    /** One default per store, so a sale never has to guess where stock leaves from. */
    uniqueIndex("locations_site_default_uq").on(t.siteId).where(sql`${t.isDefault}`),
  ],
);

/**
 * Inventory as an **append-only ledger**, never a mutable integer (§18.1).
 *
 * A running total you overwrite cannot answer "why is this number 3?", cannot be
 * reconciled against a physical count, and cannot be undone — and reconciliation,
 * audit, and the Agent Ops undo path all depend on being able to. Levels are
 * derived by summing this table.
 *
 * Rows are **never updated or deleted**. A mistake is corrected by appending its
 * inverse, which is also what makes an agent's action reversible.
 */
export const inventoryLedger = pgTable(
  "inventory_ledger",
  {
    id: serial("id").primaryKey(),
    variantId: integer("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    /** Change to on-hand stock. Negative for sales and shrinkage. */
    availableDelta: integer("available_delta").notNull().default(0),
    /**
     * Change to stock reserved for unpaid orders. Reserved at payment
     * authorization, released on expiry or failure (§18.4).
     */
    committedDelta: integer("committed_delta").notNull().default(0),
    reason: text("reason").notNull(),
    /** Ties the entry to the action that caused it (§22), so undo can find it. */
    invocationId: text("invocation_id"),
    actorType: text("actor_type", { enum: ["user", "agent", "token", "system", "operator"] }).notNull(),
    actorId: text("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("inventory_ledger_variant_idx").on(t.variantId),
    index("inventory_ledger_location_idx").on(t.locationId),
    index("inventory_ledger_created_idx").on(t.createdAt),
  ],
);

/**
 * Scoped API / MCP tokens (§16, §22 rule 6): programmatic access carries an
 * explicit role and is **never** a user's session cookie.
 *
 * Only a SHA-256 hash is stored. The plaintext is shown once at creation and is
 * unrecoverable afterwards — a token table that can be read back is a list of
 * live credentials waiting for one bad backup.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    /** Same role vocabulary as staff: a token can never exceed what a human could do. */
    role: text("role", {
      enum: [
        "owner",
        "administrator",
        "catalog_manager",
        "commerce_manager",
        "analyst",
        "developer",
        "viewer",
      ],
    }).notNull(),
    /** SHA-256 of the plaintext. Unique so a lookup is a single indexed probe. */
    tokenHash: text("token_hash").notNull(),
    /** Leading characters, for telling tokens apart in a list. Not a secret. */
    prefix: text("prefix").notNull(),
    storeIds: jsonb("store_ids").$type<number[] | "all">().notNull().default(sql`'"all"'::jsonb`),
    createdByUserId: text("created_by_user_id"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /**
     * When it stops working by itself (D153, migration 0086). Null: never. Ask
     * whether a token works through `tokenWorks`, never `revokedAt` alone.
     */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Soft revoke: the row stays so past audit entries remain attributable. */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("api_tokens_hash_uq").on(t.tokenHash),
    index("api_tokens_org_idx").on(t.orgId),
  ],
);

/**
 * Fixed-window request counters, for rate limiting.
 *
 * **In Postgres rather than in memory, because in memory would be a lie.** A
 * `Map` in the module scope is per-instance and resets on every cold start, so
 * on a serverless deployment it would refuse roughly nothing while looking
 * exactly like protection — the shape of fabricated safety the house rules
 * forbid. Shared state is the only version of this that is true, and Postgres
 * is the shared state this project already has.
 *
 * One row per key per window, incremented atomically by an upsert. Rows are not
 * swept: a key is reused on its next window rather than being deleted, so the
 * table's size is bounded by the number of distinct callers, not by traffic —
 * though a caller that never returns is never reclaimed either, so the true
 * ceiling is every credential that has ever called. A handful of tokens for a
 * real merchant; the integration suite mints one per fixture and sweeps its own.
 */
/**
 * Nightly cache of each org's net sales since January 1 (`docs/PRICING.md` §4.5,
 * D120). The name is from when it held the last twelve months.
 *
 * **A cache, never the authority.** Period close still recomputes from
 * `usage_records` — `lib/billing/close.ts` — and `feeAssessments` is what a
 * merchant is billed against. This exists so the *live* meter can answer without
 * summing a year of rows on every dashboard load.
 *
 * It was deliberately absent until 2026-09-08 on the grounds that a cache nobody
 * refreshes is worse than the query it replaces. What changed is that something
 * refreshes it (§25) **and** something checks it: `computedAt` is stored so a
 * reader can tell how old the number is, and `usageMeterFor` falls back to the
 * live sum rather than serving a stale one. A cron that stops running therefore
 * degrades to the previous behaviour instead of quietly reporting last week's
 * figure as today's.
 *
 * One row per `(orgId, productClass)` because each kind of sale has its own rate,
 * though both count toward one threshold. `product_class` is nullable for the same reason
 * the ledger's is: money metered before the split is reported on its own rather
 * than bucketed into either.
 */
export const t12NetSales = pgTable(
  "t12_net_sales",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Null means "metered before the D39 split" — reported, never bucketed. */
    productClass: text("product_class", { enum: ["physical", "digital"] }),
    /** Net sales in the window, in US cents (D134). */
    netSalesMinor: integer("net_sales_minor").notNull().default(0),
    /**
     * Records inside the window that carry no converted amount, and so are
     * excluded from the sum. Carried forward from the live computation because
     * a total that silently omits rows is the exact misreport the meter refuses
     * to make — the reader has to be able to say "and N records could not be
     * converted".
     */
    unconvertedCount: integer("unconverted_count").notNull().default(0),
    /**
     * Records in the window with no fee class — money metered before the D39
     * split. Stored for the same reason as `unconverted_count`: the cached path
     * has to reproduce the live meter's output exactly, and a field the cache
     * cannot supply would silently read as zero on cache hits and non-zero on
     * misses. A number that changes depending on whether a cron ran is worse
     * than either value.
     */
    unclassifiedCount: integer("unclassified_count").notNull().default(0),
    /** The window this sum covers, so a reader can state it rather than assume. */
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowEnd: timestamp("window_end", { withTimezone: true }).notNull(),
    /** When the rollup ran. Staleness is decided from this, never from a flag. */
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /**
     * `product_class` is nullable, and a plain unique index treats two nulls as
     * distinct — which would let the unclassified row be inserted repeatedly.
     * `coalesce` gives the null bucket a stable key.
     */
    uniqueIndex("t12_net_sales_org_class_uq").on(
      t.orgId,
      sql`coalesce(${t.productClass}, '')`,
    ),
    index("t12_net_sales_computed_idx").on(t.computedAt),
  ],
);

export type T12NetSales = typeof t12NetSales.$inferSelect;

/**
 * Dunning notices sent (D10) — one row per org, per dunning episode, per step,
 * claimed **before** the send like the trial reminder and the abandoned-cart
 * email. The episode is identified by `past_due_since`, so a merchant whose
 * card fails again next year gets the sequence again, and a daily sweep that
 * finds the same org on the same day sends nothing twice.
 */
export const dunningNotices = pgTable(
  "dunning_notices",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    pastDueSince: timestamp("past_due_since", { withTimezone: true }).notNull(),
    /** Which notice in the sequence — `0`, `7`, `13` (days into the episode). */
    step: integer("step").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dunning_notices_episode_step_uq").on(t.orgId, t.pastDueSince, t.step)],
);

export type DunningNotice = typeof dunningNotices.$inferSelect;

export const rateLimitCounters = pgTable("rate_limit_counters", {
  /** Scope and subject, e.g. `mcp:tok_abc`. Never a raw secret — token *ids* only. */
  key: text("key").primaryKey(),
  /** Start of the window this count belongs to; a later `now` resets the count. */
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});

/**
 * Audit trail for the action registry (`docs/API.md` §22 rule 5): every
 * invocation, whether it came from a click, an agent turn, an MCP client, or CI.
 *
 * Dry runs are not recorded — nothing happened, and that now holds for a dry run
 * that *failed* too. It used to depend on where the failure landed: one refused
 * by a pre-flight check wrote nothing, one that threw inside `run` was audited.
 *
 * Failures on a real invocation are recorded, because "who tried what and was
 * refused" is the half of an audit log that matters during an incident — and
 * that now includes the refusals raised **before** the action runs: permission
 * denials, `HUMAN_APPROVAL_REQUIRED`, step-up, account standing, and a rejected
 * input. Every one of those escaped unlogged until 2026-09-07, so the log held
 * failures from inside `run` and nothing else.
 *
 * A refusal raised before validation stores **no input**: `redactInput` is
 * written against the parsed shape and cannot strip a secret from raw input, so
 * the payload is replaced by a marker saying why it is absent.
 */
export const actionInvocations = pgTable(
  "action_invocations",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id").notNull(),
    actorType: text("actor_type", { enum: ["user", "agent", "token", "system", "operator"] }).notNull(),
    actorId: text("actor_id"),
    /**
     * Nullable **only because organizations do not exist yet**. Phase A makes it
     * `NOT NULL` with a foreign key — an unattributable invocation is not an
     * audit record.
     */
    orgId: text("org_id"),
    riskTier: text("risk_tier", { enum: ["read", "low", "medium", "high"] }).notNull(),
    /** Validated input, post-parse. Actions handling secrets must redact in `redactInput`. */
    input: jsonb("input").$type<unknown>().notNull(),
    result: jsonb("result").$type<unknown>(),
    diff: jsonb("diff").$type<DiffEntry[]>().notNull().default([]),
    ok: boolean("ok").notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /**
     * Derived from the definition's `inverse`, never hand-set — `defineAction`
     * refuses a definition where the two disagree, so this column cannot claim
     * a way back that does not exist.
     */
    undoable: boolean("undoable").notNull().default(false),
    /** Written by `undoInvocation`, conditionally, so one change is undone once. */
    undoneByInvocationId: text("undone_by_invocation_id"),
    /**
     * The other direction of the same link: this invocation *is* an undo of
     * that one. Both are stored because the audit log is read forwards — a
     * reader looking at a surprising change should see it was an undo without
     * having to scan for a matching inverse.
     */
    undoOfInvocationId: text("undo_of_invocation_id"),
    /**
     * Where the call came from (§16 requires an IP on the audit log).
     *
     * **Nullable, and null is a real answer** — a seed, a migration or the
     * scheduled sweep has no client address, and a placeholder would make an
     * absent fact look recorded. Stamped once in `requireAuthContext`, so every
     * HTTP-invoked action carries it without a call site opting in.
     *
     * **A lead, never an identity.** `x-forwarded-for` is only as trustworthy
     * as the proxy in front of the origin, so nothing authorizes on this; it is
     * read by a human during an incident.
     */
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("action_invocations_occurred_idx").on(t.occurredAt),
    index("action_invocations_action_idx").on(t.actionId),
    index("action_invocations_actor_idx").on(t.actorType, t.actorId),
    /**
     * The audit log is always read newest-first within one org, and every other
     * index here leads with a column the org filter does not use — so the
     * planner had to sort the whole org's history to answer page 1. Composite,
     * in the order the query asks.
     */
    index("action_invocations_org_occurred_idx").on(t.orgId, t.occurredAt),
  ],
);

// ---------------------------------------------------------------------------
// Cart & checkout (§18.4)
// ---------------------------------------------------------------------------

/**
 * A shopper's cart.
 *
 * **No totals are stored here.** `docs/API.md` §18.4 returns `subtotalMinor`,
 * `taxMinor`, `totalMinor` and friends on the cart, but they are computed on
 * every read from the current catalog — see `lib/commerce/pricing.ts`. A stored
 * total is a number someone will eventually trust: it goes stale the moment a
 * merchant edits a price, and the whole non-negotiable rule of this section is
 * that money is recomputed server-side and never taken on faith.
 *
 * The `token` is the shopper's only credential for this cart, so it is a random
 * 256-bit value rather than the row id. A guessable cart id is someone else's
 * address and email.
 */
export const carts = pgTable(
  "carts",
  {
    id: serial("id").primaryKey(),
    /** Unguessable bearer token — this *is* the shopper's authentication. */
    token: text("token").notNull(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /** Set once the shopper identifies themselves; guests stay null (§18.3). */
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    email: text("email"),
    /**
     * Codes as typed by the shopper. Whether they are *valid* is decided at
     * pricing time, not here — discounts are §18.5 and do not exist yet, so an
     * accepted code would be a promise the checkout cannot keep.
     */
    discountCodes: jsonb("discount_codes").$type<string[]>().notNull().default([]),
    shippingAddress: jsonb("shipping_address").$type<CartAddress | null>(),
    shippingRateId: text("shipping_rate_id"),
    /**
     * Fixed by the first line added. Mixing currencies in one cart is refused
     * rather than silently converted — an invented FX rate is a fabricated
     * price.
     */
    currency: text("currency").notNull().default("USD"),
    status: text("status", { enum: ["open", "abandoned", "converted"] })
      .notNull()
      .default("open"),
    /**
     * The last Stripe Tax calculation for this cart, cached (§18.6).
     *
     * **Stripe bills the merchant per calculation**, and `priceCart` runs on
     * every cart render — so calling Stripe each time would charge a merchant
     * for a shopper reloading a page. The fingerprint covers everything that can
     * change the answer (line amounts, shipping, destination, and the store's
     * own settings), so a cache hit is only ever the same question.
     *
     * **Per cart rather than per store**, deliberately. A calculation converts
     * into exactly one Stripe Tax transaction, so two carts sharing one cached
     * id would leave the second sale unrecorded in the merchant's tax report.
     */
    taxCalculationId: text("tax_calculation_id"),
    taxCalculationFingerprint: text("tax_calculation_fingerprint"),
    /** Stripe's own 90-day limit on converting a calculation into a transaction. */
    taxCalculationExpiresAt: timestamp("tax_calculation_expires_at", { withTimezone: true }),
    /** The figures Stripe returned, so a cache hit answers without a round trip. */
    taxCalculationResult: jsonb("tax_calculation_result").$type<CachedTaxCalculation | null>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /**
     * When the recovery email went out. **One per cart, ever** — the sweep runs
     * hourly against a time window, so without a durable marker a cart inside
     * that window would be mailed on every pass.
     */
    abandonedMailSentAt: timestamp("abandoned_mail_sent_at", { withTimezone: true }),
    /**
     * The storefront language the shopper last used this cart in (D55,
     * migration 0058); null for the store's own. Written by the cart and
     * checkout routes, read by the recovery email and copied onto the order.
     */
    language: text("language"),
    /** Where the shopper was when they started it (D161, `lib/traffic-source.ts`). Null: not known. */
    source: text("source"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("carts_token_uq").on(t.token),
    index("carts_site_idx").on(t.siteId),
    index("carts_customer_idx").on(t.customerId),
    index("carts_status_expires_idx").on(t.status, t.expiresAt),
  ],
);

/**
 * A line in a cart.
 *
 * `variantId` is nullable and `productId` is not, which is the honest shape of a
 * catalog mid-migration: variants arrived in §18.1, but every product predating
 * them still sells at the product's own price and stock. Requiring a variant
 * would break every existing product and the live x402 path. Price resolution
 * prefers the variant and falls back to the product — in one place,
 * `lib/commerce/pricing.ts`, so the fallback cannot drift.
 */
export const cartLines = pgTable(
  "cart_lines",
  {
    id: serial("id").primaryKey(),
    cartId: integer("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(1),
    /**
     * The add-ons chosen, matching `products.addOns[].productId` — sorted and
     * unique (`normalizeChoices`), because the line's identity includes them. A
     * required add-on is here only to say which option of it was picked:
     * `priceCart` adds it to every line whatever this holds.
     */
    addOnIds: jsonb("add_on_ids").$type<AddOnChoice[]>().notNull().default([]),
    /**
     * What the item cost when it went in the cart. **Never used to charge** —
     * it exists so the shopper can be *told* the price changed under them.
     * Recomputation is authoritative; this is the disclosure.
     */
    unitPriceMinorAtAdd: integer("unit_price_minor_at_add").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("cart_lines_cart_idx").on(t.cartId),
    // One line per product, variant and choice of add-ons — adding the same item
    // twice raises the quantity instead of growing a second line the shopper has
    // to notice, while the same shirt with and without gift wrap stays two lines
    // (migration 0059; it used to be product/variant only, so the second add
    // merged into the first and lost its add-on).
    uniqueIndex("cart_lines_cart_item_uq").on(t.cartId, t.productId, t.variantId, t.addOnIds),
    index("cart_lines_product_idx").on(t.productId),
    index("cart_lines_variant_idx").on(t.variantId).where(sql`${t.variantId} is not null`),
  ],
);

/**
 * A checkout attempt: the point where a cart's prices stop moving.
 *
 * The amounts here are a **frozen quote** — the numbers the shopper was shown
 * and agreed to pay. They are computed server-side from the catalog at the
 * moment the session opens and are never accepted from a request body. If the
 * catalog changes afterwards, the session is what gets honoured or invalidated;
 * the cart is not silently repriced under an authorized payment.
 */
export const checkoutSessions = pgTable(
  "checkout_sessions",
  {
    id: text("id").primaryKey(),
    cartId: integer("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    email: text("email"),
    /**
     * Peer payment rails, not a hierarchy. x402 is the one that works
     * end-to-end today; that makes it the default demo path, not the identity.
     * `free` is a checkout with nothing to pay (D96), completed as it opens.
     */
    provider: text("provider", { enum: ["stripe", "x402", "free"] }).notNull(),
    status: text("status", {
      enum: ["requires_payment", "processing", "completed", "failed", "expired"],
    })
      .notNull()
      .default("requires_payment"),
    subtotalMinor: integer("subtotal_minor").notNull(),
    discountMinor: integer("discount_minor").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    shippingMinor: integer("shipping_minor").notNull().default(0),
    totalMinor: integer("total_minor").notNull(),
    currency: text("currency").notNull(),
    shippingAddress: jsonb("shipping_address").$type<CartAddress | null>(),
    /** The name of the shipping rate this quote charged, frozen like the amounts. */
    shippingMethod: text("shipping_method"),
    /**
     * Which discounts made up `discountMinor`, frozen with the quote (§18.5).
     *
     * Re-evaluating at completion would be wrong twice over: a code that hit its
     * limit in between would silently raise the price the shopper already
     * agreed to, and the redemption records would not match the money.
     */
    appliedDiscounts: jsonb("applied_discounts")
      .$type<{ discountId: number; code: string | null; amountMinor: number }[]>()
      .notNull()
      .default([]),
    /**
     * The priced lines, frozen with the quote — what becomes `order_lines` on
     * completion (§18.7).
     *
     * Rebuilding lines from the catalog at completion instead would let a price
     * edit made during the 15-minute reservation window produce line totals
     * that do not sum to `subtotalMinor`. The order would then charge one
     * amount and itemise another, and a refund computed from the lines would
     * return the wrong money. The session is where prices stop moving; the line
     * detail has to stop with them.
     */
    lineSnapshot: jsonb("line_snapshot")
      .$type<CheckoutLineSnapshot[]>()
      .notNull()
      .default([]),
    /**
     * The Stripe Tax calculation that produced `taxMinor`, frozen with the quote
     * (§18.6).
     *
     * Carried here rather than looked up at completion because the cart's cache
     * moves: a shopper who edits their basket after opening a checkout would
     * leave the session pointing at a calculation for a different order. This is
     * what the merchant's tax transaction is created from, so it has to be the
     * calculation the shopper actually paid against.
     */
    taxCalculationId: text("tax_calculation_id"),
    /**
     * Markii's fee on this sale as sent to Stripe (D59), frozen with the quote:
     * the payment was opened for exactly this fee, so completion records it and
     * never works it out again. Null when the merchant is billed monthly instead.
     */
    salesFee: jsonb("sales_fee").$type<SaleFee | null>(),
    /** Stripe PaymentIntent id, or the x402 transaction hash. */
    paymentReference: text("payment_reference"),
    /** The connected account the PaymentIntent is on — see `orders.stripeAccountId`. */
    stripeAccountId: text("stripe_account_id"),
    /** Set on completion. The session is the only thing that may create it. */
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    failureReason: text("failure_reason"),
    /** When Stripe was last asked whether an unfinished checkout was paid after all (D75). */
    paymentCheckedAt: timestamp("payment_checked_at", { withTimezone: true }),
    /** When a payment was found that is not `totalMinor`, so no order was made. Set once; the merchant is told then. */
    paymentProblemAt: timestamp("payment_problem_at", { withTimezone: true }),
    /**
     * When Stripe first said this payment was on its way (D169, migration 0091). Some
     * bank payments take days. Its stock is kept until Stripe says how it ended
     * (`lib/commerce/pending-payments.ts`).
     */
    paymentPendingAt: timestamp("payment_pending_at", { withTimezone: true }),
    /** When the shopper and the merchant were emailed that it is on its way. */
    paymentPendingToldAt: timestamp("payment_pending_told_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("checkout_sessions_cart_idx").on(t.cartId),
    index("checkout_sessions_site_idx").on(t.siteId),
    index("checkout_sessions_status_expires_idx").on(t.status, t.expiresAt),
    index("checkout_sessions_pending_idx").on(t.siteId, t.paymentPendingAt).where(sql`${t.paymentPendingAt} is not null`),
    // A payment reference settles exactly one checkout. This is the database
    // half of replay protection: two concurrent completions of the same Stripe
    // intent or the same on-chain transaction cannot both create an order.
    uniqueIndex("checkout_sessions_payment_ref_uq").on(t.paymentReference),
    index("checkout_sessions_customer_idx").on(t.customerId).where(sql`${t.customerId} is not null`),
    index("checkout_sessions_order_idx").on(t.orderId).where(sql`${t.orderId} is not null`),
  ],
);

/**
 * Stock held for an in-flight checkout (§18.4: "reserved at payment
 * authorization, released on expiry or failure").
 *
 * The `inventory_ledger` still records every movement — this table records
 * *state*, which an append-only ledger cannot express without scanning it: what
 * is currently held, by which session, and when it goes stale. Release is then
 * an indexed lookup rather than a replay of history, and the expiry sweeper has
 * something to sweep.
 */
export const inventoryReservations = pgTable(
  "inventory_reservations",
  {
    id: serial("id").primaryKey(),
    checkoutSessionId: text("checkout_session_id")
      .notNull()
      .references(() => checkoutSessions.id, { onDelete: "cascade" }),
    variantId: integer("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    /** `consumed` means the sale happened and the stock actually left. */
    status: text("status", { enum: ["held", "released", "consumed"] })
      .notNull()
      .default("held"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("inventory_reservations_session_idx").on(t.checkoutSessionId),
    index("inventory_reservations_variant_idx").on(t.variantId),
    index("inventory_reservations_sweep_idx").on(t.status, t.expiresAt),
    index("inventory_reservations_location_idx").on(t.locationId),
  ],
);

/**
 * Immutable metering events for the threshold fee engine (§17).
 *
 * Written **at event time and never derived later**, which is why the table
 * lands with checkout rather than with billing: a sale that completes before
 * this row exists is a sale the threshold meter can never learn about. Rows are
 * never updated — a refund is its own row with a negative amount.
 */
export const usageRecords = pgTable(
  "usage_records",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    type: text("type", { enum: ["sale", "refund", "chargeback_lost"] }).notNull(),
    /**
     * Which fee schedule this money is billed under (`docs/PRICING.md` §3).
     *
     * Physical and digital carry **different rates** above one threshold, so
     * a mixed basket writes two records rather than one — the split has to exist
     * in the ledger, because the ledger is what a fee is computed from and it is
     * deliberately immutable. Deriving it later from orders would mean joining
     * live catalog rows whose digital assets may since have been detached.
     *
     * **Null means "written before the split existed"**, and the meter reports
     * those separately rather than bucketing them. Guessing a class for
     * historical money would silently bill it at another rate.
     */
    productClass: text("product_class", { enum: ["physical", "digital"] }),
    /** As transacted. Negative for refunds and lost chargebacks. */
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    /**
     * The same money in **US cents**, which is what every yearly threshold is
     * counted in (D134). Worked out once, when the row is written, and never again.
     * **Null when nobody publishes a rate for the currency**: not counted, carries
     * no fee, and reported on the meter as left out.
     */
    convertedMinor: integer("converted_minor"),
    /** How much of `currency` one US dollar bought. A refund uses the rate of its sale, so the two cancel out. */
    fxRate: numeric("fx_rate", { precision: 18, scale: 8 }),
    /**
     * Markii's fee taken out of this sale (D59), in the sale's currency; negative
     * when a refund gave it back. **Null and zero are different facts**: zero is a
     * sale already settled with nothing owed, null is one whose fee still belongs
     * on the monthly invoice — which is how period close bills no sale twice.
     */
    feeMinor: integer("fee_minor"),
    /** `feeMinor` in US cents, at `fxRate`. Null whenever either is. */
    feeConvertedMinor: integer("fee_converted_minor"),
    /** Test never counts toward the threshold (§17, and the no-fabrication rule). */
    environment: text("environment", { enum: ["test", "production"] }).notNull(),
    /**
     * The idempotency key for this metering event — `sale:{orderId}`,
     * `refund:{refundId}`, `chargeback_lost:{disputeId}`.
     *
     * This replaced a unique key on `(orderId, type)`, which was right while a
     * sale was the only event and wrong the moment §18.7 allowed **partial**
     * refunds: two refunds against one order are two genuine events, and that
     * key would have silently swallowed the second one, permanently
     * over-metering the merchant by the amount it dropped. Keying on the thing
     * that caused the event keeps retries idempotent without conflating
     * distinct ones.
     */
    dedupeKey: text("dedupe_key").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("usage_records_org_occurred_idx").on(t.orgId, t.occurredAt),
    index("usage_records_order_idx").on(t.orderId),
    // The completion path is retried by Stripe webhooks and by agents, and
    // double-counting a sale overcharges a merchant at the threshold.
    uniqueIndex("usage_records_dedupe_uq").on(t.dedupeKey),
    index("usage_records_site_idx").on(t.siteId).where(sql`${t.siteId} is not null`),
  ],
);

// ---------------------------------------------------------------------------
// Discounts (§18.5)
// ---------------------------------------------------------------------------

/**
 * A discount — either code-entered or automatic.
 *
 * `usedCount` is **derived** from `discount_redemptions`, never stored, for the
 * same reason inventory levels and customer totals are: a counter you increment
 * drifts the first time a redemption is reversed, and a usage limit enforced
 * against a drifted counter either blocks valid customers or lets a
 * single-use code run forever.
 */
export const discounts = pgTable(
  "discounts",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /** Null means automatic — applied without the shopper typing anything. */
    code: text("code"),
    title: text("title").notNull(),
    type: text("type", {
      enum: ["percentage", "fixed", "free_shipping"],
    }).notNull(),
    /** Basis points for `percentage`: 1500 is 15%. Integer, never a float (D31). */
    percentageBps: integer("percentage_bps"),
    /**
     * What `valueMinor` and `minimumSubtotalMinor` are in (D122, migration 0083).
     * One with neither works in any currency.
     */
    currency: text("currency").notNull(),
    /** Minor units for `fixed`. */
    valueMinor: integer("value_minor"),
    /** `order` discounts everything; `products`/`collections` narrow it by id. */
    appliesToScope: text("applies_to_scope", { enum: ["order", "products", "collections"] })
      .notNull()
      .default("order"),
    appliesToIds: jsonb("applies_to_ids").$type<number[]>().notNull().default([]),
    minimumSubtotalMinor: integer("minimum_subtotal_minor"),
    /** `specific` restricts to `eligibleCustomerIds`. */
    customerEligibility: text("customer_eligibility", { enum: ["all", "specific"] })
      .notNull()
      .default("all"),
    eligibleCustomerIds: jsonb("eligible_customer_ids").$type<number[]>().notNull().default([]),
    /** Null means unlimited. */
    usageLimit: integer("usage_limit"),
    usageLimitPerCustomer: integer("usage_limit_per_customer"),
    /**
     * Whether this may stack with another discount of each kind. Defaults are
     * all false: stacking is how a store accidentally gives away 70% off, so it
     * is opted into deliberately rather than inherited.
     */
    combinesWithProduct: boolean("combines_with_product").notNull().default(false),
    combinesWithOrder: boolean("combines_with_order").notNull().default(false),
    combinesWithShipping: boolean("combines_with_shipping").notNull().default(false),
    /**
     * What it does to a membership that renews (D94): nothing, the first payment
     * only, or every payment for as long as the member stays. The merchant's
     * choice, and off until made, since `every` is income given up for good.
     */
    renewingMemberships: text("renewing_memberships", { enum: ["none", "first", "every"] })
      .notNull()
      .default("none"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    /** Merchant's on/off switch. `status` is derived from this plus the dates. */
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("discounts_site_idx").on(t.siteId),
    // Codes are matched case-insensitively by upper-casing on write, so this
    // unique index is what actually prevents two codes differing only in case.
    uniqueIndex("discounts_site_code_uq").on(t.siteId, t.code),
  ],
);

/**
 * One use of a discount on one order. Append-only.
 *
 * This table *is* the usage count, and the unique key on `(discountId, orderId)`
 * is what makes a retried checkout completion unable to burn a single-use code
 * twice.
 */
export const discountRedemptions = pgTable(
  "discount_redemptions",
  {
    id: serial("id").primaryKey(),
    discountId: integer("discount_id")
      .notNull()
      .references(() => discounts.id, { onDelete: "cascade" }),
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** The renewing membership it was used on, which has no order. Counts once, however often it renews. */
    stripeSubscriptionId: text("stripe_subscription_id"),
    /** What it actually took off, for the merchant's records and for net sales. */
    amountMinor: integer("amount_minor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("discount_redemptions_discount_idx").on(t.discountId),
    index("discount_redemptions_customer_idx").on(t.customerId),
    uniqueIndex("discount_redemptions_discount_order_uq").on(t.discountId, t.orderId),
    uniqueIndex("discount_redemptions_discount_subscription_uq").on(t.discountId, t.stripeSubscriptionId),
    index("discount_redemptions_order_idx").on(t.orderId).where(sql`${t.orderId} is not null`),
  ],
);

// ---------------------------------------------------------------------------
// Shipping & tax rates (§18.6)
// ---------------------------------------------------------------------------

/**
 * A shipping zone: the set of destinations one group of rates applies to.
 *
 * This is rate **configuration**, not logistics. Carrier rate shopping, label
 * purchase, and tracking sync are permanently out of scope (`docs/PLAN.md` §3) —
 * Markii does everything Shopify does *except fulfillment logistics*.
 */
export const shippingZones = pgTable(
  "shipping_zones",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** ISO 3166-1 alpha-2, uppercase. Empty means "everywhere not matched by another zone". */
    countries: jsonb("countries").$type<string[]>().notNull().default([]),
    /**
     * Optional province/state codes narrowing the countries above. A zone with
     * provinces is more specific than one without, and wins when both match —
     * otherwise "California" and "United States" would be ambiguous.
     */
    provinces: jsonb("provinces").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shipping_zones_site_idx").on(t.siteId)],
);

/**
 * A rate a shopper can choose within a zone.
 *
 * Conditions are stored as explicit bounds rather than a rule expression: a
 * merchant setting up shipping is not writing a query, and a bounded numeric
 * range is something the pricing code can evaluate without an interpreter.
 */
export const shippingRates = pgTable(
  "shipping_rates",
  {
    id: serial("id").primaryKey(),
    zoneId: integer("zone_id")
      .notNull()
      .references(() => shippingZones.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /**
     * `free_over_threshold` is `price_based` with a zero price, but merchants
     * think of it as its own thing and mislabelling it in the UI is how a store
     * ends up giving away shipping it meant to charge for.
     */
    type: text("type", {
      enum: ["flat", "weight_based", "price_based", "free_over_threshold"],
    }).notNull(),
    /**
     * What `priceMinor` and the order-total limits are in (D122, migration 0083).
     * Only a cart in this currency is offered the rate.
     */
    currency: text("currency").notNull(),
    priceMinor: integer("price_minor").notNull().default(0),
    /** Inclusive lower / exclusive upper bounds. Null means unbounded. */
    minWeightGrams: integer("min_weight_grams"),
    maxWeightGrams: integer("max_weight_grams"),
    minSubtotalMinor: integer("min_subtotal_minor"),
    maxSubtotalMinor: integer("max_subtotal_minor"),
    enabled: boolean("enabled").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shipping_rates_zone_idx").on(t.zoneId)],
);

/**
 * Per-store tax configuration (§18.6).
 *
 * **Per store rather than per org**, even though tax registration is a property
 * of a legal entity: `pricesIncludeTax` is a storefront presentation choice a
 * merchant makes differently for a UK shop and a US one, and launch is one
 * currency per store anyway (G2). The org's country is the default.
 *
 * **Markii never gives tax advice** (`docs/DECISIONS.md` G2) — this stores what
 * the merchant told us and applies it. It does not decide what they owe.
 */
export const taxSettings = pgTable(
  "tax_settings",
  {
    siteId: integer("site_id")
      .primaryKey()
      .references(() => sites.id, { onDelete: "cascade" }),
    /**
     * `none` — no tax line is added, prices stand as listed.
     * `manual` — the merchant's own rates, below. Fine for a single jurisdiction.
     * `stripe` — Stripe Tax (the decided provider, `docs/DECISIONS.md` G3).
     */
    provider: text("provider", { enum: ["none", "manual", "stripe"] })
      .notNull()
      .default("none"),
    /**
     * When true the listed price already contains tax, so no separate line is
     * added and the tax figure is shown as *included*. This is the assumption
     * §18.4 has been running on by default (D33); here it becomes explicit.
     */
    pricesIncludeTax: boolean("prices_include_tax").notNull().default(true),
    /** Manual rates by destination: `{ country, province?, rateBps, name }`. */
    manualRates: jsonb("manual_rates").$type<ManualTaxRate[]>().notNull().default([]),
    /** Applied to products with no `taxCode` of their own. Stripe Tax only. */
    defaultTaxCode: text("default_tax_code"),
    /** Where the merchant says they are registered. Displayed, never enforced. */
    registrations: jsonb("registrations").$type<string[]>().notNull().default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
);

// ---------------------------------------------------------------------------
// Order operations (§18.7)
// ---------------------------------------------------------------------------

/**
 * What was actually sold, frozen at completion.
 *
 * Until now an order pointed at one `productId` and carried a total — a v1
 * shape from when a sale was one agent buying one thing. Refunds are what make
 * that unworkable: "refund two of the three mugs and restock them" needs to
 * know which line, at what price, from which location, and how much of the
 * order's discount and tax belonged to it.
 *
 * Everything here is a **snapshot**, not a join. The product may later be
 * renamed, repriced, or deleted; what the shopper bought and paid does not
 * change with it, and a merchant reading a two-year-old order should see the
 * order, not today's catalog.
 */
export const orderLines = pgTable(
  "order_lines",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** `set null`: deleting a product must not destroy the financial record. */
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "set null" }),
    /** Snapshots — the catalog is free to change underneath. */
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    sku: text("sku"),
    quantity: integer("quantity").notNull(),
    /** One unit, excluding add-ons. Add-ons are in `subtotalMinor` and listed below. */
    unitPriceMinor: integer("unit_price_minor").notNull(),
    /** `(unit + add-ons) × quantity`, matching `PricedLine.lineTotalMinor`. */
    subtotalMinor: integer("subtotal_minor").notNull(),
    /**
     * This line's own discount and tax, which sum exactly to the order's.
     *
     * Only what has no line of its own is allocated by price: a whole-order
     * discount, and tax on delivery (`lib/commerce/allocation.ts`). Parts that do
     * not add up are a refund that returns the wrong money.
     */
    discountMinor: integer("discount_minor").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    /** `subtotal − discount + tax`. Shipping is order-level and never allocated. */
    totalMinor: integer("total_minor").notNull(),
    addOns: jsonb("add_ons")
      .$type<SoldAddOn[]>()
      .notNull()
      .default([]),
    /** Units refunded so far. Derived state, but the cap a refund is checked against. */
    quantityRefunded: integer("quantity_refunded").notNull().default(0),
    quantityFulfilled: integer("quantity_fulfilled").notNull().default(0),
    /**
     * Whether it, or an add-on on it, is something to send, as it was when sold
     * (`lib/commerce/fulfillment.ts`, D92, migration 0076). Null: not recorded,
     * and treated as something to send.
     */
    requiresShipping: boolean("requires_shipping"),
    /**
     * Where the stock left from, so a restock puts it back in the same place.
     * Null for variant-less products, which have no ledger to return it to.
     */
    locationId: integer("location_id").references(() => locations.id, { onDelete: "set null" }),
    /**
     * How many units left from each place, when they left from several (D155,
     * migration 0086), in the order a refund returns them. Null: all from
     * `locationId`, which is otherwise the one that gave the most.
     */
    stockFrom: jsonb("stock_from").$type<StockPart[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("order_lines_order_idx").on(t.orderId),
    index("order_lines_product_idx").on(t.productId),
    index("order_lines_variant_idx").on(t.variantId).where(sql`${t.variantId} is not null`),
    index("order_lines_location_idx").on(t.locationId).where(sql`${t.locationId} is not null`),
  ],
);

/**
 * A refund against an order (§18.7).
 *
 * **Recording a refund and moving the money are separate facts**, and this
 * table keeps them separate on purpose. Markii never holds merchant funds
 * (`docs/PRICING.md`), the card rail is not wired, and x402/USDC settlement is
 * irreversible with no chargeback path (§20) — so for most refunds today the
 * merchant is the one who actually sends the money back. Writing `succeeded`
 * because a row was inserted would be a success toast for an unwired action.
 *
 * `method` says who moved it: `manual` is the merchant reporting a refund they
 * issued themselves; `processor` is Markii asking a rail, which currently
 * refuses rather than pretending.
 */
export const refunds = pgTable(
  "refunds",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** The money, split the same way the order is, so metering can exclude tax and shipping. */
    subtotalMinor: integer("subtotal_minor").notNull().default(0),
    discountMinor: integer("discount_minor").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    shippingMinor: integer("shipping_minor").notNull().default(0),
    /** What the shopper gets back: `subtotal − discount + tax + shipping`. */
    amountMinor: integer("amount_minor").notNull(),
    /**
     * The negative that reaches the meter: `subtotal − discount` (D36). Stored
     * rather than recomputed so the usage record and the refund can never
     * disagree about what was metered.
     */
    netSalesMinor: integer("net_sales_minor").notNull(),
    currency: text("currency").notNull(),
    reason: text("reason", {
      enum: ["requested_by_customer", "duplicate", "fraudulent", "item_unavailable", "other"],
    })
      .notNull()
      .default("requested_by_customer"),
    note: text("note"),
    restock: boolean("restock").notNull().default(true),
    /** `manual` — the merchant sent the money. `processor` — a rail did. */
    method: text("method", { enum: ["manual", "processor"] })
      .notNull()
      .default("manual"),
    /** Named explicitly wherever a payment appears (`CLAUDE.md`, rails are peers). */
    rail: text("rail", { enum: ["stripe", "x402", "manual", "external"] }).notNull(),
    /** Stripe refund id, or the on-chain hash of the merchant's return transfer. */
    processorReference: text("processor_reference"),
    /**
     * The Stripe Tax reversal this refund produced (§18.6), when the order's tax
     * was calculated by Stripe.
     *
     * Null means no reversal was recorded — either the order was never in Stripe
     * Tax, or the call failed after the refund committed. The second case leaves
     * the merchant's tax report overstating what they collected, which is a
     * reconciliation problem rather than a money one, so it is recorded as
     * absent rather than allowed to block a refund the shopper is owed.
     */
    taxReversalId: text("tax_reversal_id"),
    actorType: text("actor_type", { enum: ["user", "agent", "token", "system", "operator"] }).notNull(),
    actorId: text("actor_id"),
    /** Ties the refund to the invocation that made it (§22). */
    invocationId: text("invocation_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("refunds_order_idx").on(t.orderId)],
);

/** Which units of which line a refund covered. Absent for a shipping-only refund. */
export const refundLines = pgTable(
  "refund_lines",
  {
    id: serial("id").primaryKey(),
    refundId: integer("refund_id")
      .notNull()
      .references(() => refunds.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => orderLines.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    /** This line's share of the refund, split exactly as the order line was. */
    subtotalMinor: integer("subtotal_minor").notNull(),
    discountMinor: integer("discount_minor").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    restocked: boolean("restocked").notNull().default(false),
  },
  (t) => [
    index("refund_lines_refund_idx").on(t.refundId),
    index("refund_lines_order_line_idx").on(t.orderLineId),
  ],
);

/**
 * A shipment the merchant recorded by hand (§18.7 — **manual only**).
 *
 * Carrier rate shopping, label purchase, and tracking sync are permanently out
 * of scope (`docs/PLAN.md` §3). `carrier` is therefore free text the merchant
 * typed, and `trackingUrl` is whatever they pasted — Markii does not verify
 * either, and the UI must not present them as confirmed by a carrier.
 */
export const fulfillments = pgTable(
  "fulfillments",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "shipped", "delivered", "cancelled"] })
      .notNull()
      .default("shipped"),
    trackingNumber: text("tracking_number"),
    carrier: text("carrier"),
    trackingUrl: text("tracking_url"),
    /** Whether the shopper was emailed. False is a real state, not a failure. */
    notifiedCustomer: boolean("notified_customer").notNull().default(false),
    note: text("note"),
    actorType: text("actor_type", { enum: ["user", "agent", "token", "system", "operator"] }).notNull(),
    actorId: text("actor_id"),
    invocationId: text("invocation_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("fulfillments_order_idx").on(t.orderId)],
);

/** Which units of which line went in a shipment. */
export const fulfillmentLines = pgTable(
  "fulfillment_lines",
  {
    id: serial("id").primaryKey(),
    fulfillmentId: integer("fulfillment_id")
      .notNull()
      .references(() => fulfillments.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => orderLines.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    index("fulfillment_lines_fulfillment_idx").on(t.fulfillmentId),
    index("fulfillment_lines_order_line_idx").on(t.orderLineId),
  ],
);

/**
 * The order timeline: everything that happened, append-only.
 *
 * Merchant notes live here too rather than in a `notes` column, because a note
 * is an event with an author and a time — a single overwritable text field
 * loses who said what and when, which is exactly what anyone opening a disputed
 * order needs.
 *
 * `visibility` marks whether an entry was shown to the shopper. An internal
 * note leaking into a customer-facing timeline is a support incident.
 */
export const orderEvents = pgTable(
  "order_events",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    type: text("type", {
      enum: [
        "placed",
        "note",
        "refunded",
        "cancelled",
        "fulfilled",
        "fulfillment_updated",
        "email_sent",
        "email_failed",
      ],
    }).notNull(),
    /** One line, written to be read by a merchant. */
    message: text("message").notNull(),
    /** Structured detail for the UI — amounts, ids, tracking numbers. */
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    visibility: text("visibility", { enum: ["internal", "customer"] })
      .notNull()
      .default("internal"),
    actorType: text("actor_type", { enum: ["user", "agent", "token", "system", "operator"] }).notNull(),
    actorId: text("actor_id"),
    /** Display name captured at write time — staff leave, the timeline stays readable. */
    actorLabel: text("actor_label"),
    invocationId: text("invocation_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_events_order_created_idx").on(t.orderId, t.createdAt)],
);

/**
 * A customer's dispute with their bank about a card payment (§20, D76), copied
 * from Stripe so the order can show it and the merchant can be emailed.
 *
 * Stripe holds the dispute, and the reply and its draft (D165): neither is stored here. `status` and `reason` are Stripe's
 * own words, not enums: it adds to both, and a new one must not lose the event
 * (`lib/payments/dispute-state.ts` says what they mean).
 */
export const disputes = pgTable(
  "disputes",
  {
    /** Stripe's id. */
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
    /** Null for a membership payment, which has no order. */
    orderId: integer("order_id").references(() => orders.id, { onDelete: "cascade" }),
    /** The account the payment is on, which may not be the one connected now (D56). */
    stripeAccountId: text("stripe_account_id").notNull(),
    paymentReference: text("payment_reference").notNull(),
    status: text("status").notNull(),
    reason: text("reason").notNull(),
    /** What is disputed, which can be less than was paid. */
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    /** Null when the bank accepts no reply. */
    evidenceDueAt: timestamp("evidence_due_at", { withTimezone: true }),
    livemode: boolean("livemode").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
    /** When Stripe made the newest event applied here. An older one arriving late changes nothing. */
    lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
    /** The status the merchant was last emailed about, so each is mailed once. */
    notifiedStatus: text("notified_status"),
    /** Whether a reply was sent, here or in Stripe. Null on one that ended before Markii recorded it (D166). */
    replied: boolean("replied"),
    /** When the last reminder about the deadline went out (`lib/payments/dispute-reminders.ts`). */
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("disputes_order_idx").on(t.orderId), index("disputes_org_idx").on(t.orgId),
    index("disputes_site_idx").on(t.siteId).where(sql`${t.siteId} is not null`),
  ],
);

// ---------------------------------------------------------------------------
// Digital delivery (§18.8) — the D5 beachhead
// ---------------------------------------------------------------------------

/**
 * A file a merchant sells.
 *
 * Stored in the **private** file store and reachable only through a signed URL
 * minted per download. `storagePath` is the file's path there, never a URL:
 * a durable address stored in a row is one leak away from being the product.
 *
 * `sizeBytes` is recorded at upload because it is what the G5 storage quota
 * meters, and Storage cannot be asked cheaply for a per-org total afterwards.
 */
export const digitalAssets = pgTable(
  "digital_assets",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
    /** Path in the private store. Not a URL, and never rendered as one. */
    storagePath: text("storage_path").notNull(),
    /** The merchant's own name for the file. The browser saves it under the end of `storagePath`. */
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    /** Merchant-facing label, when the filename is not descriptive enough. */
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("digital_assets_org_idx").on(t.orgId),
    index("digital_assets_site_idx").on(t.siteId),
    uniqueIndex("digital_assets_path_uq").on(t.storagePath),
  ],
);

/**
 * A sold file on its way from a browser to the private store (D62).
 *
 * The bytes never pass through Markii, so this row is what connects the
 * permission given at the start to the file that turns up: it is written before
 * the permission is issued and removed in the same transaction that creates the
 * `digital_assets` row. While it exists its `sizeBytes` counts against the
 * plan's storage allowance, or starting ten uploads at once would pass a check
 * that each one passes alone.
 *
 * `abandoned` hands that allowance back when an upload is cancelled. **The row
 * stays**, because the permission already issued cannot be withdrawn and a file
 * may still arrive; the nightly sweep deletes the file and the row after
 * `expiresAt`, when none can.
 */
export const fileUploads = pgTable(
  "file_uploads",
  {
    /** Also the random part of `storagePath`. */
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
    storagePath: text("storage_path").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    /** What the browser said, and the most the store will accept. */
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    label: text("label"),
    abandoned: boolean("abandoned").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("file_uploads_org_idx").on(t.orgId), index("file_uploads_expires_idx").on(t.expiresAt),
    index("file_uploads_site_idx").on(t.siteId).where(sql`${t.siteId} is not null`),
  ],
);
export type FileUpload = typeof fileUploads.$inferSelect;

/**
 * Which assets a product (or one of its variants) delivers.
 *
 * A nullable `variantId` means "every variant of this product". That is the
 * common case — a single ebook — and requiring a row per variant would make the
 * simple setup the fiddly one.
 */
export const productDigitalAssets = pgTable(
  "product_digital_assets",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** Null: delivered for any variant. Set: only that one. */
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "cascade" }),
    assetId: integer("asset_id")
      .notNull()
      .references(() => digitalAssets.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    index("product_digital_assets_product_idx").on(t.productId),
    index("product_digital_assets_asset_idx").on(t.assetId),
    uniqueIndex("product_digital_assets_uq").on(t.productId, t.variantId, t.assetId),
    index("product_digital_assets_variant_idx").on(t.variantId).where(sql`${t.variantId} is not null`),
  ],
);

/**
 * A shopper's right to download something they paid for.
 *
 * **The grant is the entitlement, not the link.** A signed URL is minted from a
 * grant on each redemption and lives minutes; the grant lives as long as the
 * merchant's policy says. That separation is what makes a download limit
 * enforceable at all — a URL, once issued, cannot be counted or revoked.
 *
 * `token` is the shopper's only credential, so it is a random 256-bit value
 * rather than the row id. Guests have no account; the emailed link *is* their
 * access, and a guessable one is someone else's purchase.
 */
export const downloadGrants = pgTable(
  "download_grants",
  {
    id: serial("id").primaryKey(),
    /** Unguessable bearer token — this *is* the shopper's authentication. */
    token: text("token").notNull(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id").references(() => orderLines.id, {
      onDelete: "set null",
    }),
    assetId: integer("asset_id")
      .notNull()
      .references(() => digitalAssets.id, { onDelete: "cascade" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    email: text("email"),
    /**
     * Null means unlimited. A limit is a merchant's anti-sharing choice, not a
     * default — silently capping a legitimate buyer at some invented number is
     * worse than not capping at all.
     */
    downloadLimit: integer("download_limit"),
    downloadCount: integer("download_count").notNull().default(0),
    /** Null means the grant does not expire. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /**
     * Set when a merchant withdraws access — after a refund, or a chargeback.
     * Soft, so the record of what was bought and downloaded survives.
     */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    lastDownloadedAt: timestamp("last_downloaded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("download_grants_token_uq").on(t.token),
    index("download_grants_order_idx").on(t.orderId),
    index("download_grants_asset_idx").on(t.assetId),
    index("download_grants_customer_idx").on(t.customerId),
    index("download_grants_order_line_idx").on(t.orderLineId).where(sql`${t.orderLineId} is not null`),
  ],
);

/**
 * One redemption of a grant. Append-only.
 *
 * This table is both the audit trail and the **egress meter** (G5): bytes
 * delivered is what costs money, and it cannot be recovered later because the
 * transfer happens between the shopper and the file store without touching us.
 *
 * `bytes` is the asset's recorded size, and the honest caveat is that this
 * counts bytes we **authorised**, not bytes that arrived — a cancelled download
 * still books a full file. Measuring the truth would mean proxying the transfer,
 * which G5 forbids for the much larger cost it would add. The over-count is
 * stated rather than hidden, and it errs against Markii, never the merchant.
 */
export const downloadEvents = pgTable(
  "download_events",
  {
    id: serial("id").primaryKey(),
    grantId: integer("grant_id")
      .notNull()
      .references(() => downloadGrants.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Authorised, not confirmed delivered. See the note above. */
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("download_events_grant_idx").on(t.grantId),
    // The shape the G5 egress rollup reads: one org, one month.
    index("download_events_org_created_idx").on(t.orgId, t.createdAt),
  ],
);

/**
 * A licence key issued for a purchase.
 *
 * Keys are **pre-loaded by the merchant**, never generated by Markii. A
 * generated key is meaningless unless the merchant's own software can validate
 * it, and inventing a format would either collide with their scheme or hand a
 * buyer a string that unlocks nothing. So a product has a pool, and a sale
 * claims from it.
 *
 * That makes exhaustion a real state the merchant must see coming: `assignedAt`
 * null is unclaimed, and a product whose pool is empty cannot fulfil its next
 * order.
 */
export const licenceKeys = pgTable(
  "licence_keys",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "cascade" }),
    /** The key itself, exactly as the merchant supplied it. */
    key: text("key").notNull(),
    /** Null until a sale claims it. */
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    orderLineId: integer("order_line_id").references(() => orderLines.id, {
      onDelete: "set null",
    }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    /**
     * Taken back by a refund or a cancellation (D97). It keeps its order and is **not
     * sold again**: the customer has seen it. `delivery.resellLicenceKey` puts it back.
     */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("licence_keys_product_idx").on(t.productId),
    index("licence_keys_order_idx").on(t.orderId),
    // Claiming is "the first unassigned key for this product", so that lookup
    // must be an index seek rather than a scan of an exhausted pool.
    index("licence_keys_pool_idx").on(t.productId, t.assignedAt),
    uniqueIndex("licence_keys_org_key_uq").on(t.orgId, t.key),
    index("licence_keys_variant_idx").on(t.variantId).where(sql`${t.variantId} is not null`),
    index("licence_keys_order_line_idx").on(t.orderLineId).where(sql`${t.orderLineId} is not null`),
    index("licence_keys_customer_idx").on(t.customerId).where(sql`${t.customerId} is not null`),
  ],
);

/**
 * Keys an order paid for that the pool did not have (D97, migration 0078). The
 * next keys loaded go here first, oldest order first, and the row goes once
 * nothing is owed. Written and settled only in `lib/commerce/licence-keys.ts`.
 */
export const owedLicenceKeys = pgTable(
  "owed_licence_keys",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => orderLines.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** The option bought. Null takes only a key good for any option. */
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "set null" }),
    units: integer("units").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("owed_licence_keys_product_idx").on(t.productId, t.orderId),
    index("owed_licence_keys_order_idx").on(t.orderId),
    index("owed_licence_keys_line_idx").on(t.orderLineId),
    index("owed_licence_keys_variant_idx").on(t.variantId),
    index("owed_licence_keys_org_idx").on(t.orgId),
    check("owed_licence_keys_units_positive", sql`${t.units} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Billing — threshold fee assessments (§17, `docs/PRICING.md` §4)
// ---------------------------------------------------------------------------

/**
 * What a merchant was assessed for one closed billing period. Immutable.
 *
 * The meter recomputes freely from the usage ledger, but **what was actually
 * charged must never move afterwards**. Once a period closes, the numbers on it
 * are what the merchant was told and what an invoice cites; a late-arriving
 * usage record adjusts the *next* period as a credit (§4.4), it does not
 * silently rewrite a settled one.
 *
 * `workings` stores the inputs to the marginal formula, so "why this number"
 * has an exact answer from the row itself rather than a recomputation that may
 * no longer agree.
 */
export const feeAssessments = pgTable(
  "fee_assessments",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** UTC period bounds. Calendar months until Stripe defines real ones. */
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    /** The plan in force at close — thresholds change, assessments must not. */
    planId: text("plan_id", { enum: PLAN_IDS }).notNull(),
    thresholdMinor: integer("threshold_minor").notNull(),
    overageRateBps: integer("overage_rate_bps").notNull(),
    /**
     * Which fee schedule this assessment is for (`docs/PRICING.md` §3). Physical
     * and digital have different rates above one threshold, so a period
     * closes into **one assessment per class** rather than one blended row — a
     * blended rate would be a number nobody is charged.
     *
     * Null on assessments closed before the split existed.
     */
    productClass: text("product_class", { enum: ["physical", "digital"] }),
    /**
     * Everything sold from January 1 to the period's end (D120), the same on both of
     * a period's rows. On rows closed before that change it is what the column's name
     * says: this class's sales over the last twelve months.
     */
    yearNetSalesMinor: integer("t12_net_sales_minor").notNull(),
    periodNetSalesMinor: integer("period_net_sales_minor").notNull(),
    billableMinor: integer("billable_minor").notNull(),
    /** What is left to invoice — the period's fee less `takenAtSaleMinor`. */
    feeMinor: integer("fee_minor").notNull(),
    /** What already came out of this period's sales, net of fees given back on refunds (D59). */
    takenAtSaleMinor: integer("taken_at_sale_minor").notNull().default(0),
    currency: text("currency").notNull(),
    /** The formula's inputs, for an invoice line that shows its own arithmetic. */
    workings: jsonb("workings").$type<Record<string, unknown>>().notNull().default({}),
    /**
     * Whether this was actually billed — **the line between a measurement and a
     * charge**. Calling an assessment an invoice before this is true would be a
     * claim that money changed hands.
     *
     * True also covers "settled, nothing owed": a merchant under their threshold
     * owes nothing, and that period is closed rather than perpetually pending.
     * `stripeInvoiceItemId` is what distinguishes the two.
     */
    invoiced: boolean("invoiced").notNull().default(false),
    /**
     * The Stripe invoice **item** raised for this period, null when nothing was
     * owed. An item, not an invoice: the fee rides onto the merchant's next
     * subscription invoice as a named line, which is what `docs/PRICING.md`
     * promises and what avoids billing one relationship twice a month.
     *
     * Stored so a second attempt can see the first succeeded even if the
     * transaction that was going to record it rolled back.
     */
    stripeInvoiceItemId: text("stripe_invoice_item_id"),
    invoicedAt: timestamp("invoiced_at", { withTimezone: true }),
    /** How many usage records fed it, for reconciliation against a later recount. */
    recordCount: integer("record_count").notNull().default(0),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One assessment per org per period. Closing twice must not double-bill.
    // One assessment per org per period **per class**. Closing twice must not
    // double-bill, but physical and digital are two genuine assessments.
    uniqueIndex("fee_assessments_period_uq").on(t.orgId, t.periodStart, t.productClass),
    index("fee_assessments_org_idx").on(t.orgId, t.periodStart),
    /**
     * One assessment per Stripe invoice item. Two rows pointing at the same item
     * would mean one charge was recorded as billing two periods — and the second
     * period would then never be billed at all.
     */
    uniqueIndex("fee_assessments_invoice_item_uq").on(t.stripeInvoiceItemId),
  ],
);

// ---------------------------------------------------------------------------
// Agent readiness (§9)
// ---------------------------------------------------------------------------

/**
 * A merchant's decision about one readiness issue.
 *
 * **Issues themselves are not stored.** They are recomputed from the catalog on
 * every request, because a stored issue is a claim that goes stale the moment
 * someone edits a product — a merchant who fixes a description should not have
 * to wait for a job to notice. What genuinely cannot be recomputed is what the
 * *merchant decided*: dismissed, resolved by hand, assigned to someone. Only
 * that lives here.
 *
 * The key is `(orgId, issueId)`, where `issueId` is derived deterministically
 * from the rule and its subject (`lib/readiness/rules.ts`). That is what makes a
 * dismissal survive tomorrow's recomputation.
 */
export const readinessIssueStates = pgTable(
  "readiness_issue_states",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Deterministic — see `issueId()`. Not a foreign key; there is no issue table. */
    issueId: text("issue_id").notNull(),
    status: text("status", { enum: ["open", "resolved", "dismissed", "assigned"] })
      .notNull()
      .default("open"),
    assignedTo: text("assigned_to"),
    /** Why it was dismissed, so the decision is reviewable later. */
    note: text("note"),
    actorId: text("actor_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("readiness_issue_states_uq").on(t.orgId, t.issueId)],
);

/**
 * A score on a day, for the trend line.
 *
 * History is the one part of readiness that **must** be stored: a score is a
 * function of the catalog as it was, and yesterday's catalog is gone. Written
 * at most once per scope per day — a merchant editing products all afternoon
 * wants a trend, not a sawtooth.
 */
export const readinessSnapshots = pgTable(
  "readiness_snapshots",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["organization", "site", "product"] }).notNull(),
    /** Null for organization scope. */
    scopeId: integer("scope_id"),
    /** UTC calendar day, so one row per scope per day. */
    day: text("day").notNull(),
    score: integer("score").notNull(),
    components: jsonb("components").$type<Record<string, number>>().notNull().default({}),
    counts: jsonb("counts")
      .$type<{ critical: number; warning: number; opportunity: number }>()
      .notNull()
      .default({ critical: 0, warning: 0, opportunity: 0 }),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /**
     * **`nullsNotDistinct` is load-bearing, not a detail.** `scopeId` is NULL for
     * organization scope, and Postgres treats NULLs as *distinct* in a unique
     * index by default — so the plain version never conflicted with itself and
     * every single overview request appended another row. The upsert silently
     * became an insert, and a merchant refreshing a dashboard would grow the
     * trend table without bound while the chart drew one point per page view.
     */
    unique("readiness_snapshots_uq")
      .on(t.orgId, t.scope, t.scopeId, t.day)
      .nullsNotDistinct(),
    index("readiness_snapshots_org_day_idx").on(t.orgId, t.day),
  ],
);

// ---------------------------------------------------------------------------
// Email (§6) — merchant sending identities and the suppression list
// ---------------------------------------------------------------------------

/**
 * A domain a merchant sends their own mail from (G1).
 *
 * This table is what makes `sendMerchantMail(orgId, …)` mean anything. The
 * two-stream split is only real if merchant mail leaves from the *merchant's*
 * domain — otherwise their bounces land on Markii's sending reputation, which
 * is the exact failure the split exists to prevent. Without a verified row
 * here, merchant mail does not send at all; it deliberately does not fall back
 * to `markii.shop`.
 *
 * DKIM tokens come from SES at creation and are shown to the merchant as CNAME
 * records. They are not secrets — they are published in DNS by design — so they
 * live in a plain column rather than the credential store.
 */
export const emailIdentities = pgTable(
  "email_identities",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The bare domain, lowercased — `acme.com`, never `mail.acme.com.` or a URL. */
    domain: text("domain").notNull(),
    /**
     * Mailbox part of the From address on this domain. The full sender is
     * `${fromLocalPart}@${domain}`; stored split so a merchant can change the
     * mailbox without re-verifying the domain.
     */
    fromLocalPart: text("from_local_part").notNull().default("orders"),
    /** Display name in the From header. Falls back to the site name when null. */
    fromName: text("from_name"),
    replyTo: text("reply_to"),
    /**
     * `pending` until DNS propagates and SES confirms. **Only `verified` may
     * send** — a `pending` identity that sent anyway would be an unauthenticated
     * message from a domain the merchant may not even own.
     */
    status: text("status", { enum: ["pending", "verified", "failed", "temporary_failure"] })
      .notNull()
      .default("pending"),
    /** The three CNAME records SES wants published, in order. */
    dkimTokens: jsonb("dkim_tokens").$type<string[]>().notNull().default([]),
    /** Set once SES reports success, so "verified when" is answerable. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** Why verification failed, verbatim from SES, for a merchant-facing hint. */
    lastError: text("last_error"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /**
     * A domain belongs to one org. Global, not per-org: two organizations
     * claiming `acme.com` means one of them is sending as a domain they do not
     * own, and the database is the right place to make that impossible.
     */
    uniqueIndex("email_identities_domain_uq").on(t.domain),
    index("email_identities_org_idx").on(t.orgId),
  ],
);

/**
 * Addresses that must not be mailed again, per org.
 *
 * **This is not a nicety — it is what keeps an SES account alive.** AWS suspends
 * senders above roughly 5% bounce or 0.1% complaint, and a hard bounce that
 * keeps being retried counts every time. Suppression is checked before every
 * merchant send, so a single bad address cannot compound into a suspension that
 * takes down mail for every merchant on the platform.
 *
 * Scoped per org because a complaint is about *that merchant's* mail: an address
 * that reported one store as spam has not consented to hear from a different
 * store, and equally should not be denied a receipt from a store it does
 * business with.
 */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Lowercased at write time — suppression is useless if case defeats it. */
    email: text("email").notNull(),
    /**
     * `complaint` is permanent: the recipient marked mail as spam, and sending
     * again is both an AWS violation and a reputation hit. `bounce` is a hard
     * bounce — the mailbox does not exist. `manual` is the merchant's own call.
     */
    reason: text("reason", { enum: ["bounce", "complaint", "manual"] }).notNull(),
    /** SES bounce subtype or complaint feedback type, for support conversations. */
    detail: text("detail"),
    /** The SES message id that produced the event, when there is one. */
    sourceMessageId: text("source_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("email_suppressions_uq").on(t.orgId, t.email),
    index("email_suppressions_org_idx").on(t.orgId),
  ],
);

/**
 * Shoppers who asked one store to stop its cart reminders (D150). Only
 * `sweepAbandonedCarts` reads it: receipts and every other email still go, which
 * is what sets it apart from `email_suppressions`.
 *
 * Kept when a shopper's details are erased, like the other lists of addresses
 * not to email: forgetting it would undo what they asked for.
 */
export const cartReminderOptOuts = pgTable(
  "cart_reminder_opt_outs",
  {
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /** Trimmed and lower case. */
    email: text("email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.email] })],
);

/**
 * Every merchant send attempt, and what came of it.
 *
 * Kept because "did the customer get their receipt?" is a support question that
 * arrives days later, when the order timeline entry is buried and the provider's
 * own logs have rolled off. Bodies are **not** stored — a receipt contains a
 * customer's name, address and purchase history, and keeping a second copy of
 * that indefinitely for debugging is not a trade worth making.
 */
export const emailDeliveries = pgTable(
  "email_deliveries",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** `order_confirmation`, `shipping_notice`, … — see `lib/email/templates/`. */
    template: text("template").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    /** Null when nothing was sent — see `status`. */
    providerMessageId: text("provider_message_id"),
    provider: text("provider", { enum: ["ses", "resend", "none"] }).notNull(),
    /**
     * `capped` is a send refused by the merchant sending cap (G12,
     * `lib/email/sending-cap.ts`). Plain text with a TypeScript enum, so a new
     * value needs no migration — and none of the three values that mean "it
     * left" (`sent`, `bounced`, `complained`) may ever be reused for a refusal,
     * because the cap counts them.
     */
    status: text("status", {
      enum: ["sent", "failed", "suppressed", "not_configured", "bounced", "complained", "capped"],
    }).notNull(),
    /** The refusal or provider error, verbatim. */
    reason: text("reason"),
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_deliveries_org_idx").on(t.orgId, t.createdAt),
    index("email_deliveries_order_idx").on(t.orderId),
    /** Bounce notifications arrive by message id, so that lookup needs an index. */
    index("email_deliveries_message_idx").on(t.providerMessageId),
  ],
);

// ---------------------------------------------------------------------------
// Stripe webhooks (§17)
// ---------------------------------------------------------------------------

/**
 * Every verified Stripe event, recorded before it is acted on.
 *
 * **This table is the idempotency key, and it is not optional.** Stripe
 * redelivers on any non-2xx for up to three days, and delivers at least once
 * even when everything succeeds — a duplicate `invoice.paid` processed twice is
 * a merchant charged twice, which `docs/BACKEND.md` names as the billing dispute
 * to avoid. The event id is the primary key, so the second delivery collides
 * rather than replays.
 *
 * `processedAt` is separate from insertion on purpose: a row exists from the
 * moment the event is claimed, so a crash mid-handler leaves visible evidence of
 * an event that arrived and never finished, rather than either a silent gap or a
 * loop that retries forever. A retry that finds such a row takes it over once it is
 * ten minutes old (D75), and `receivedAt` moves to that attempt.
 *
 * **No `orgId`.** The event arrives before anything is resolved, and a webhook
 * that could not be attributed still has to be recorded — attribution failure is
 * exactly what someone debugging needs to see.
 */
export const stripeWebhookEvents = pgTable(
  "stripe_webhook_events",
  {
    /** Stripe's `evt_…`. Their id, not ours — that is what makes it idempotent. */
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    /**
     * The connected account, when this is a Connect event. **Null means the
     * event is the platform's own**, and the two are routed separately: Connect
     * sends events for merchants' accounts to the same code, and confusing a
     * merchant's `invoice.paid` with Markii's own would bill the wrong party.
     */
    stripeAccount: text("stripe_account"),
    /** Stripe's own test/live flag, kept so test events can never be mistaken for real ones. */
    livemode: boolean("livemode").notNull(),
    status: text("status", { enum: ["received", "processed", "ignored", "failed"] })
      .notNull()
      .default("received"),
    /** Why it was ignored, or how it failed. Present whenever status is not `processed`. */
    detail: text("detail"),
    /**
     * The verified payload, for answering "what did Stripe actually send?".
     * **Emptied after 90 days** (D77); the row itself is kept, because its id is
     * what stops a replay.
     */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    index("stripe_webhook_events_type_idx").on(t.type, t.receivedAt),
    index("stripe_webhook_events_account_idx").on(t.stripeAccount),
  ],
);

/**
 * What one US dollar buys in each currency, as last published by the European
 * Central Bank (D134). One row per currency, replaced nightly: what a sale was
 * counted at is on the sale (`usage_records.fx_rate`). The dollar itself has no row.
 */
export const exchangeRates = pgTable("exchange_rates", {
  currency: text("currency").primaryKey(),
  perUsd: numeric("per_usd", { precision: 18, scale: 8 }).notNull(),
  publishedOn: date("published_on").notNull(),
});

/**
 * What the daily connection check last found (D158, `lib/connections/state.ts`). The
 * key is `domain:…`, `email:…` or `bounces`. Deleted a week after the last check.
 */
export const connectionChecks = pgTable("connection_checks", {
  key: text("key").primaryKey(),
  /** For `bounces`, when the last test email went out. */
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  failingSince: timestamp("failing_since", { withTimezone: true }),
  /** When the merchant was emailed about this break. Cleared when it works again. */
  toldAt: timestamp("told_at", { withTimezone: true }),
  /** `bounces` only: when a test email's bounce last came back. */
  seenAt: timestamp("seen_at", { withTimezone: true }),
});

/**
 * Every run of a scheduled job (D75), written when it starts and again when it
 * ends, so one that was cut off is visible. Read by the daily report and deleted
 * after 90 days. No `orgId`: a run is Markii's, not a merchant's.
 */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: serial("id").primaryKey(),
    /** A key of `JOBS` in `lib/cron/jobs.ts`. */
    job: text("job").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** In words, for a person. Empty is a good run. */
    problems: jsonb("problems").$type<string[]>().notNull().default([]),
  },
  (t) => [index("job_runs_job_started_idx").on(t.job, t.startedAt)],
);

/**
 * Unexpected server errors (D151): one row per error per hour, with how often it
 * happened. Read by the daily report and deleted after 90 days.
 *
 * **Nothing here names a person or a store.** `place` is the route with its ids
 * taken out, and `message` has been through `safeMessage` (`lib/server-errors`).
 */
export const serverErrors = pgTable(
  "server_errors",
  {
    hour: timestamp("hour", { withTimezone: true }).notNull(),
    /** A hash of `place` and `message`. */
    fingerprint: text("fingerprint").notNull(),
    place: text("place").notNull(),
    message: text("message").notNull(),
    /** It happened where shoppers pay, so it was also emailed at once. */
    stopsSales: boolean("stops_sales").notNull().default(false),
    count: integer("count").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.hour, t.fingerprint] })],
);

// ---------------------------------------------------------------------------
// Merchant agents (docs/AGENT-OPS.md, D47)
// ---------------------------------------------------------------------------

/**
 * The agents that exist. One per area, each with its own tools (D47), plus
 * the general assistant that answers questions and guides setup.
 *
 * The column is plain `text` with no check constraint, so adding a kind needs
 * no migration — the enum is enforced here and at the route.
 */
export const AGENT_KINDS = ["catalog", "assistant", "brand"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

/**
 * One merchant's conversation with one agent.
 *
 * **The transcript lives here and only here.** The chat route accepts the
 * merchant's *new* message and loads everything before it from this row, so a
 * client cannot hand the model an invented history — an earlier "tool result"
 * saying a change was approved, say. Stored as the AI SDK's `UIMessage[]`
 * because that is what the stream produces and what a screen renders; it is
 * re-validated against the agent's current tools on every turn.
 *
 * **Private to the person who started it**, not the org: a transcript is what
 * someone typed, and the audit trail of what actually changed is the
 * invocation log, which the org's admins already read.
 */
export const agentSessions = pgTable(
  "agent_sessions",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The staff user's auth id. Sessions are per person. */
    userId: text("user_id").notNull(),
    agent: text("agent", { enum: AGENT_KINDS }).notNull(),
    /** First line of the first message, for a session list. */
    title: text("title"),
    /**
     * The storefront a brand-agent conversation is about (D51). Null for the
     * org-wide agents. One design conversation belongs to one site, so the
     * editor reopens it with that site's context rather than another's.
     */
    siteId: integer("site_id").references(() => sites.id, { onDelete: "cascade" }),
    messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("agent_sessions_owner_idx").on(t.orgId, t.userId, t.updatedAt),
    index("agent_sessions_site_idx").on(t.siteId).where(sql`${t.siteId} is not null`),
  ],
);

export const AGENT_PROPOSAL_STATUSES = [
  "pending",
  /**
   * Claimed by an approval in flight. The claim is a conditional update from
   * `pending`, so two clicks on Approve cannot both execute; an approval that
   * is refused for a reason the merchant can fix (a missing second factor)
   * puts the proposal back to `pending`.
   */
  "approving",
  "executed",
  "rejected",
  "failed",
  /** The store changed between proposing and approving; the diff no longer holds. */
  "stale",
] as const;
export type AgentProposalStatus = (typeof AGENT_PROPOSAL_STATUSES)[number];

/**
 * A change an agent proposed and a person has not yet decided on.
 *
 * **The proposal is a dry run, stored.** `diff` is what `invokeAction` produced
 * with `dryRun: true` — the real action inside a rolled-back transaction — so
 * the merchant approves exactly what the invocation would write, not a model's
 * description of it. Approval re-runs the dry run and refuses as `stale` if
 * the diff has moved, then invokes as the approving **person**: their
 * permissions, their step-up, their name on the audit row.
 *
 * The agent never executes anything. Nothing here can make it.
 */
export const agentProposals = pgTable(
  "agent_proposals",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    agent: text("agent", { enum: AGENT_KINDS }).notNull(),
    actionId: text("action_id").notNull(),
    /** The validated input the dry run accepted, and the input approval invokes. */
    input: jsonb("input").$type<unknown>().notNull(),
    diff: jsonb("diff").$type<DiffEntry[]>().notNull(),
    riskTier: text("risk_tier", { enum: ["read", "low", "medium", "high"] }).notNull(),
    /** The model's words. Shown as such — never as Markii's own claim. */
    summary: text("summary").notNull(),
    rationale: text("rationale"),
    /** Distinct entities the diff touches. */
    affectedCount: integer("affected_count").notNull(),
    status: text("status", { enum: AGENT_PROPOSAL_STATUSES }).notNull().default("pending"),
    /** The invocation approval produced — the audit row, and the undo handle. */
    invocationId: text("invocation_id"),
    /** Why execution failed, verbatim from the refusal. */
    error: text("error"),
    decidedByUserId: text("decided_by_user_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("agent_proposals_session_idx").on(t.sessionId, t.createdAt),
    index("agent_proposals_org_status_idx").on(t.orgId, t.status),
  ],
);

/**
 * Tokens spent, one row per agent turn — the beta usage cap's ledger.
 *
 * Append-only and per turn rather than a running total, for the reason the
 * inventory ledger is: a sum over rows cannot drift from what happened, and a
 * counter that a crashed turn failed to increment can.
 */
export const agentUsage = pgTable(
  "agent_usage",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => agentSessions.id, { onDelete: "set null" }),
    /** `test_lab` is not an agent anyone talks to: it is a Test Lab run (D162), on the same allowance. */
    agent: text("agent", { enum: [...AGENT_KINDS, "test_lab"] }).notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("agent_usage_org_idx").on(t.orgId, t.createdAt),
    index("agent_usage_session_idx").on(t.sessionId).where(sql`${t.sessionId} is not null`),
  ],
);

/**
 * A Stripe Tax answer, cached on the cart that asked for it (§18.6).
 *
 * Stores the *figures*, not just the id, because the point of the cache is to
 * answer without a round trip. `inclusive` records which side of the price the
 * tax sat on when it was calculated — a store that flips `pricesIncludeTax`
 * changes the fingerprint, so a cached answer can never be read under the other
 * meaning.
 */
export type CachedTaxCalculation = {
  taxAmountMinor: number;
  inclusive: boolean;
  breakdown: { name: string; rateBps: number; amountMinor: number }[];
  /** Tax on each line, by its `reference`. Absent when Stripe did not itemise it. */
  lineTaxes?: Record<string, number>;
};

/** One manual tax rate. `rateBps` is basis points — 875 is 8.75%. */
export type ManualTaxRate = {
  country: string;
  province?: string | null;
  /** Basis points, to two decimals of one: 887.5 is 8.875% (D136). `taxOn` makes it an integer. */
  rateBps: number;
  name: string;
};

/**
 * One priced line frozen onto a checkout session, and the direct source of an
 * `order_lines` row. `subtotalMinor` is **before** discount and tax. The line's
 * own share of each is beside it since 2026-12-23; a snapshot without them has
 * them allocated by price at completion (`ownOrAllocated`).
 */
export type CheckoutLineSnapshot = {
  productId: number;
  variantId: number | null;
  title: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  /** `(unit + add-ons) × quantity`. */
  subtotalMinor: number;
  addOns: SoldAddOn[];
  /** What this line got off. A discount on one product is on that product's lines only. */
  discountMinor?: number;
  /** Tax this line carries, delivery's included: orders have nowhere else to put it. */
  taxMinor?: number;
  /** What the line is called on the merchant's Stripe Tax transaction, so a refund can reverse it. */
  taxReferences?: string[];
};

/** A postal address on a cart or checkout. Shape mirrors `customer_addresses`. */
export type CartAddress = {
  name?: string | null;
  line1: string;
  line2?: string | null;
  city: string;
  province?: string | null;
  postalCode?: string | null;
  country: string;
  phone?: string | null;
};

/** One field-level change an invocation made, as `docs/API.md` §22 shapes it. */
export type DiffEntry = {
  entity: string;
  entityId: string;
  path: string;
  before: unknown;
  after: unknown;
  /**
   * This invocation made the row, so its id says nothing until it is saved: a dry
   * run takes one from the sequence and the real run gets the next. Every action
   * that inserts a row an agent may propose sets it (D172).
   */
  isNew?: true;
};

export type Site = typeof sites.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type TrafficEvent = typeof agentTraffic.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type ActionInvocation = typeof actionInvocations.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type Staff = typeof staff.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type ProductOption = typeof productOptions.$inferSelect;
export type Variant = typeof variants.$inferSelect;
export type Location = typeof locations.$inferSelect;
export type InventoryEntry = typeof inventoryLedger.$inferSelect;
export type Collection = typeof collections.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type CustomerAddress = typeof customerAddresses.$inferSelect;
export type Cart = typeof carts.$inferSelect;
export type CartLine = typeof cartLines.$inferSelect;
export type CheckoutSession = typeof checkoutSessions.$inferSelect;
export type InventoryReservation = typeof inventoryReservations.$inferSelect;
export type UsageRecord = typeof usageRecords.$inferSelect;
export type Discount = typeof discounts.$inferSelect;
export type DiscountRedemption = typeof discountRedemptions.$inferSelect;
export type FeeAssessment = typeof feeAssessments.$inferSelect;
export type ReadinessIssueState = typeof readinessIssueStates.$inferSelect;
export type ReadinessSnapshot = typeof readinessSnapshots.$inferSelect;
export type DigitalAsset = typeof digitalAssets.$inferSelect;
export type ProductDigitalAsset = typeof productDigitalAssets.$inferSelect;
export type DownloadGrant = typeof downloadGrants.$inferSelect;
export type DownloadEvent = typeof downloadEvents.$inferSelect;
export type LicenceKey = typeof licenceKeys.$inferSelect;
export type OrderLine = typeof orderLines.$inferSelect;
export type Refund = typeof refunds.$inferSelect;
export type RefundLine = typeof refundLines.$inferSelect;
export type Fulfillment = typeof fulfillments.$inferSelect;
export type FulfillmentLine = typeof fulfillmentLines.$inferSelect;
export type OrderEvent = typeof orderEvents.$inferSelect;
export type Dispute = typeof disputes.$inferSelect;
export type ShippingZone = typeof shippingZones.$inferSelect;
export type ShippingRate = typeof shippingRates.$inferSelect;
export type TaxSettings = typeof taxSettings.$inferSelect;
export type EmailIdentity = typeof emailIdentities.$inferSelect;
export type EmailSuppression = typeof emailSuppressions.$inferSelect;
export type EmailDelivery = typeof emailDeliveries.$inferSelect;
export type StripeWebhookEvent = typeof stripeWebhookEvents.$inferSelect;
export type AgentSession = typeof agentSessions.$inferSelect;
export type AgentProposal = typeof agentProposals.$inferSelect;

// ---------------------------------------------------------------------------
// Site builder (Phase D, D51) — docs/BUILDER.md §4, §12
// ---------------------------------------------------------------------------

/**
 * A site's design: which theme and token overrides it uses, in draft and as
 * published, and the counter every draft write bumps.
 *
 * **Created the first time the builder opens** (`builder.startDesign`). A site
 * without a row has never been designed and renders the fixed storefront
 * (`docs/BUILDER.md` §14). The published theme id stays on `sites.themeId`,
 * where every storefront page already reads it; publishing copies the draft
 * one there.
 *
 * `draftRevision` serialises writers: every builder action takes this row
 * `FOR UPDATE` first, so a merchant and the brand agent cannot lose each
 * other's edit, and the live preview polls it to know when to reload.
 */
export const siteDesigns = pgTable("site_designs", {
  siteId: integer("site_id")
    .primaryKey()
    .references(() => sites.id, { onDelete: "cascade" }),
  draftThemeId: text("draft_theme_id", { enum: ["studio", "atlas", "noir", "bloom"] }).notNull(),
  draftTokens: jsonb("draft_tokens").$type<DesignTokens>().notNull().default({}),
  publishedTokens: jsonb("published_tokens").$type<DesignTokens>().notNull().default({}),
  /**
   * The merchant's theme CSS (M6, `docs/BUILDER.md` §8 level 2), checked on save
   * (`packages/renderer/src/sanitize.ts` `cssProblems`). Written only by a person — the
   * action is `high`, so agents and API tokens are refused. Never served on the
   * cart or account pages.
   */
  draftCustomCss: text("draft_custom_css").notNull().default(""),
  publishedCustomCss: text("published_custom_css").notNull().default(""),
  /**
   * The merchant's head code — custom scripts for analytics and pixels (M6,
   * owner decision 2026-11-13; `lib/builder/head-code.ts`). Stored cleaned.
   * Written only by a signed-in person holding `cms.scripts`, with step-up;
   * rendered with the request's CSP nonce on every storefront page except the
   * cart, account and the builder preview.
   */
  draftHeadHtml: text("draft_head_html").notNull().default(""),
  publishedHeadHtml: text("published_head_html").notNull().default(""),
  draftRevision: integer("draft_revision").notNull().default(0),
  /** `draftRevision` at the last publish; unequal means there are unpublished changes. */
  publishedRevision: integer("published_revision").notNull().default(0),
  publishedVersion: integer("published_version").notNull().default(0),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  /**
   * The brand agent holds the pen while a turn runs (owner, 2026-10-31): any
   * other writer is refused `AGENT_EDITING` until the lease is released or
   * expires. A lease rather than a flag, so a crashed turn frees the site.
   */
  agentLockSessionId: text("agent_lock_session_id"),
  agentLockExpiresAt: timestamp("agent_lock_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One page (or, from M4, template or global region) as a versioned node tree —
 * **never an HTML string** (`docs/BUILDER.md` §4).
 *
 * The draft columns are what the editor and the agent change; the
 * `published*` columns are what the storefront reads, and only `builder.publish`
 * writes them. A page deleted in draft keeps serving until the next publish.
 */
export const siteDocuments = pgTable(
  "site_documents",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["page", "template", "region"] }).notNull().default("page"),
    handle: text("handle").notNull(),
    title: text("title").notNull(),
    seo: jsonb("seo").$type<PageSeo>().notNull().default({}),
    draftTree: jsonb("draft_tree").$type<PageNode>().notNull(),
    draftDeleted: boolean("draft_deleted").notNull().default(false),
    publishedHandle: text("published_handle"),
    publishedTitle: text("published_title"),
    publishedSeo: jsonb("published_seo").$type<PageSeo>(),
    publishedTree: jsonb("published_tree").$type<PageNode>(),
    /**
     * Members-only pages (§18.9, migration 0054): only holders of this tier read
     * the page; everyone else gets its title and a way to join. Pages only —
     * never home, a template or a region. Draft and published like every other
     * page field, so a gate goes live with the design.
     *
     * **No `on delete` clause, on purpose** — unlike `products.requires_tier_id`,
     * which is `set null` and so ungates a product when its tier goes. A deleted
     * tier must not publish paid content to everyone, so `memberships.deleteTier`
     * refuses while anything still names the tier, and the database holds the
     * line if anything else tries.
     */
    requiresTierId: integer("requires_tier_id").references(() => membershipTiers.id),
    publishedRequiresTierId: integer("published_requires_tier_id").references(() => membershipTiers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("site_documents_site_kind_handle_uq").on(t.siteId, t.kind, t.handle),
    index("site_documents_published_idx").on(t.siteId, t.kind, t.publishedHandle),
    index("site_documents_requires_tier_idx").on(t.requiresTierId),
    index("site_documents_published_requires_tier_idx").on(t.publishedRequiresTierId),
  ],
);

/**
 * A snapshot of everything a publish made live, for history and restore.
 * Restore copies a snapshot into the **draft**; it never publishes by itself.
 */
export const siteDesignVersions = pgTable(
  "site_design_versions",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot")
      .$type<{
        themeId: string;
        tokens: DesignTokens;
        /** M6. Absent in snapshots taken before custom CSS existed — read as "". */
        customCss?: string;
        /** M6 head code. Absent in snapshots taken before it existed — read as "". */
        headHtml?: string;
        /** `requiresTierId` from migration 0054; absent in older snapshots — read as public. */
        documents: { id: number; kind: string; handle: string; title: string; seo: PageSeo; tree: PageNode; requiresTierId?: number | null }[];
      }>()
      .notNull(),
    note: text("note"),
    /** `user:…` or `token:…` — who pressed publish. Agents cannot publish. */
    publishedBy: text("published_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("site_design_versions_site_version_uq").on(t.siteId, t.version)],
);

/**
 * A reusable saved block (D51 M7, `docs/BUILDER.md` §11): a block and
 * everything inside it, kept per site so the merchant can insert it on any
 * page. Stored **without node ids** — `node` is the input shape
 * (`packages/renderer/src/tree.ts` `NodeInput`), validated and cleaned when saved, so
 * every insert mints fresh ids and passes the same checks as any other edit.
 * Per site rather than per org because blocks name the site's own products,
 * categories and collections.
 */
export const siteSavedBlocks = pgTable(
  "site_saved_blocks",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** `NodeInput`, ids stripped. Typed loosely here so the schema does not import the tree module. */
    node: jsonb("node").$type<{ type: string; [key: string]: unknown }>().notNull(),
    nodeCount: integer("node_count").notNull(),
    /** `user:…` or `token:…`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("site_saved_blocks_site_name_uq").on(t.siteId, t.name)],
);

/**
 * A blog post (`docs/BUILDER.md` §15 step 12) at `/blog/{handle}`. Its own
 * table rather than a builder document on purpose: the design publishes
 * site-wide and restores from snapshots, and a post must do neither — publishing
 * a post must not push half-finished design work live, and restoring last
 * month's design must not take this week's posts down.
 *
 * **Visibility is derived per request** from `publishedAt`: null is a draft, a
 * time in the future is scheduled, the past is live. Nothing flips a flag on a
 * clock, for the same reason membership status is derived (D34). Edits to a
 * live post are live when saved, as on Shopify's blog.
 *
 * The body is Markdown — the long-form subset in `@markii/renderer/article`,
 * parsed to a tree and rendered through React, never as HTML.
 */
export const blogPosts = pgTable(
  "blog_posts",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    title: text("title").notNull(),
    /** Shown on the blog index, in the feed and as the default description. */
    excerpt: text("excerpt").notNull().default(""),
    body: text("body").notNull().default(""),
    /** https only. */
    coverImage: text("cover_image"),
    coverAlt: text("cover_alt").notNull().default(""),
    /** A display name — not a staff link: the byline is the merchant's to write. */
    author: text("author").notNull().default(""),
    seo: jsonb("seo").$type<PageSeo>().notNull().default({}),
    /** Null: draft. Future: scheduled. Past: live. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /**
     * Members-only posts (§18.9, migration 0054): the body reaches holders of
     * this tier only. No `on delete` clause, for the reason on
     * `site_documents.requires_tier_id`: losing a tier must not publish the post.
     */
    requiresTierId: integer("requires_tier_id").references(() => membershipTiers.id),
    /** `user:…` or `token:…`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("blog_posts_site_handle_uq").on(t.siteId, t.handle),
    index("blog_posts_site_published_idx").on(t.siteId, t.publishedAt),
    index("blog_posts_requires_tier_idx").on(t.requiresTierId),
  ],
);
export type BlogPost = typeof blogPosts.$inferSelect;

/**
 * A storefront form (`docs/BUILDER.md` §15 step 12) — a contact form, a
 * wholesale enquiry. The definition lives here, not in the design: a `form`
 * block names it by handle (portable across theme packages, D53), and
 * submissions stay tied to fields that a design publish cannot reshape.
 */
export const siteForms = pgTable(
  "site_forms",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    name: text("name").notNull(),
    /** `FormField[]` from `@markii/renderer/forms`, validated on write. */
    fields: jsonb("fields").$type<FormField[]>().notNull(),
    submitLabel: text("submit_label").notNull().default("Send"),
    successMessage: text("success_message").notNull().default(""),
    /** Where each submission is emailed. Null: stored only. */
    notifyEmail: text("notify_email"),
    /** `user:…` or `token:…`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("site_forms_site_handle_uq").on(t.siteId, t.handle)],
);
export type SiteForm = typeof siteForms.$inferSelect;

/**
 * What a shopper sent through a form. **Kept permanently** (owner,
 * 2026-11-22): nothing expires a submission, and deleting its form keeps it —
 * `formId` goes null while the handle, name and each field's label are kept on
 * the row, so an old enquiry still reads correctly after the form changes.
 * A merchant may delete one by hand (`forms.deleteSubmission`), which is how an
 * erasure request is honoured.
 */
export const formSubmissions = pgTable(
  "form_submissions",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    formId: integer("form_id").references(() => siteForms.id, { onDelete: "set null" }),
    formHandle: text("form_handle").notNull(),
    formName: text("form_name").notNull(),
    /** Each answer with the label it had when sent. */
    values: jsonb("values").$type<{ name: string; label: string; value: string | boolean }[]>().notNull(),
    /** The first email field's answer, lower-cased — what the blocklist and reply-to read. */
    email: text("email"),
    /** `sent`, `failed` or `off` (the form emails no one); `pending` only while the send is under way. */
    notifyStatus: text("notify_status").notNull(),
    notifyError: text("notify_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("form_submissions_site_created_idx").on(t.siteId, t.createdAt),
    index("form_submissions_form_created_idx").on(t.formId, t.createdAt),
  ],
);
export type FormSubmission = typeof formSubmissions.$inferSelect;

/**
 * Senders a store refuses form submissions from (owner, 2026-11-22): an exact
 * address (`someone@example.com`) or a whole domain (`@example.com`), checked
 * against the submitter's email before anything is stored or sent.
 */
export const formBlocklist = pgTable(
  "form_blocklist",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /** Normalised: lower case; a domain entry starts with `@`. */
    pattern: text("pattern").notNull(),
    note: text("note").notNull().default(""),
    /** `user:…` or `token:…`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("form_blocklist_site_pattern_uq").on(t.siteId, t.pattern)],
);

/**
 * A storefront URL redirect (`docs/BUILDER.md` §15 step 12): an old path —
 * usually a link from the platform the merchant moved from — sent on to where
 * that thing lives now. **Fires only when nothing else answers the path**, so
 * a redirect can never hide a live page, product or collection; the storefront
 * consults it at the point it would otherwise answer 404
 * (`lib/storefront/redirects.ts`). Live the moment it is saved — not part of the
 * draft design, because it changes nothing a shopper could already reach.
 */
export const siteRedirects = pgTable(
  "site_redirects",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    /** Normalised by `normalizeRedirectPath`: leading slash, no query, no trailing slash, lower case. */
    fromPath: text("from_path").notNull(),
    /** A path on this store (`/p/green-tea`) or an absolute `https://` URL. */
    toUrl: text("to_url").notNull(),
    /** 308 when true (search engines move the old URL's standing across), 307 when false. */
    permanent: boolean("permanent").notNull().default(true),
    /** `user:…` or `token:…`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("site_redirects_site_from_uq").on(t.siteId, t.fromPath)],
);

/**
 * A live-preview session: the opaque token the editor's preview frame trades
 * for a cookie on the preview host (M2). Stored hashed; short-lived.
 */
export const sitePreviewSessions = pgTable(
  "site_preview_sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("site_preview_sessions_token_uq").on(t.tokenHash),
    index("site_preview_sessions_site_idx").on(t.siteId),
  ],
);

export type SiteDesign = typeof siteDesigns.$inferSelect;
export type SiteDocument = typeof siteDocuments.$inferSelect;
export type SiteDesignVersion = typeof siteDesignVersions.$inferSelect;

/**
 * Storefront secret keys (D53, 2026-11-20) — how an **exported** storefront's
 * own server vouches for its shoppers to this store's cart, checkout and
 * membership routes.
 *
 * An export's sign-in is its owner's (owner, 2026-11-20), so Markii never
 * issues a shopper a credential that works off its own hosts. Instead the
 * merchant holds one secret per store, on their server, and says *which
 * shopper* a request is for (`Markii-Shopper-Email`). Markii resolves that to
 * the store's `customers` row by email — the record the merchant already owns —
 * which is what lets a member buy and use members-only products from an export.
 *
 * **Deliberately not an `api_tokens` row.** A token is a staff credential into
 * the dashboard API; this one opens nothing but one store's shopper routes, and
 * keeping them in separate tables means a leaked storefront key can never be
 * presented to `/api/*`, nor a staff token to a storefront.
 */
export const storefrontKeys = pgTable(
  "storefront_keys",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    /** SHA-256 of the plaintext; the plaintext is shown once and never stored. */
    keyHash: text("key_hash").notNull(),
    /** Leading characters, for telling keys apart in a list. Not a secret. */
    prefix: text("prefix").notNull(),
    createdByUserId: text("created_by_user_id"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /** Soft revoke, like API tokens: the row stays so the audit log stays readable. */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("storefront_keys_hash_uq").on(t.keyHash),
    index("storefront_keys_site_idx").on(t.siteId),
  ],
);

export type StorefrontKey = typeof storefrontKeys.$inferSelect;

// ---------------------------------------------------------------------------
// Theme marketplace (D53 / D54, migration 0055)
// ---------------------------------------------------------------------------

/**
 * A theme an org offers in the marketplace (D53, owner decisions 2026-11-30):
 * **any org may list, after a platform operator approves it**, and a theme may
 * be **paid — to the designer's own Stripe account**, never to Markii (D4).
 *
 * The design itself is not here: each submission freezes the source store's
 * published design into a theme package file (`theme_listing_versions`), so
 * buyers get what was reviewed and a later edit to the store changes nothing
 * they bought. `listedVersion` is the version buyers get; a new submission
 * goes back to review and the listed one keeps selling meanwhile.
 *
 * Price is in the designer org's own currency, in minor units (D31). Zero is
 * free. Never deleted — buyers' purchases point at it — only delisted.
 */
export const themeListings = pgTable(
  "theme_listings",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The store whose published design a submission freezes. Null once that store is gone. */
    sourceSiteId: integer("source_site_id").references(() => sites.id, { onDelete: "set null" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull().default(""),
    description: text("description").notNull().default(""),
    /** https screenshots from the designer's own uploads; the first is the card image. */
    previewImages: jsonb("preview_images").$type<string[]>().notNull().default([]),
    /**
     * **The designer's licence options** (owner, 2026-11-30: the designer decides
     * how a theme is licensed and how price scales): one to four tiers, each a
     * number of the buyer's stores (`null`: all of them) and its price. A free
     * theme is one unlimited tier at 0. `priceMinor` below is the lowest tier's
     * price, kept for listing and sorting.
     */
    licenceOptions: jsonb("licence_options")
      .$type<{ stores: number | null; priceMinor: number }[]>()
      .notNull()
      .default([{ stores: null, priceMinor: 0 }]),
    priceMinor: integer("price_minor").notNull().default(0),
    currency: text("currency").notNull().default("USD"),
    status: text("status", { enum: ["draft", "pending", "listed", "rejected", "delisted"] })
      .notNull()
      .default("draft"),
    /** What the reviewer said — shown to the designer, so written to them. */
    reviewNote: text("review_note"),
    latestVersion: integer("latest_version").notNull().default(0),
    /** The version buyers get; null until one is approved. */
    listedVersion: integer("listed_version"),
    createdBy: text("created_by").notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: text("reviewed_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("theme_listings_slug_uq").on(t.slug),
    index("theme_listings_org_idx").on(t.orgId),
    index("theme_listings_status_idx").on(t.status),
    index("theme_listings_source_site_idx").on(t.sourceSiteId).where(sql`${t.sourceSiteId} is not null`),
  ],
);
export type ThemeListing = typeof themeListings.$inferSelect;

/**
 * One frozen submission: the theme package file (images inside, by content
 * hash) in the private bucket. Immutable once written; review approves one.
 */
export const themeListingVersions = pgTable(
  "theme_listing_versions",
  {
    id: serial("id").primaryKey(),
    listingId: integer("listing_id")
      .notNull()
      .references(() => themeListings.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** Private-bucket path of the package file. */
    packagePath: text("package_path").notNull(),
    themeId: text("theme_id").notNull(),
    documents: integer("documents").notNull(),
    images: integer("images").notNull(),
    bytes: integer("bytes").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("theme_listing_versions_listing_version_uq").on(t.listingId, t.version)],
);
export type ThemeListingVersion = typeof themeListingVersions.$inferSelect;

/**
 * A purchase of a paid theme — a licence to use it on as many of the buyer's
 * stores as the tier bought allows. **The money never passes through Markii**: the Checkout Session is
 * created on the designer's connected account (`Stripe-Account`), with no
 * application fee, so the sale settles in the designer's balance and refunds
 * are theirs to make, exactly as a shopper's purchase from a merchant (D4).
 *
 * `pending` until the buyer returns and Stripe confirms the session paid —
 * nothing is granted on the strength of a redirect. Free themes need no row.
 */
export const themePurchases = pgTable(
  "theme_purchases",
  {
    id: serial("id").primaryKey(),
    /**
     * Cascades: a designer deleting their account takes their listings with it,
     * and a purchase cannot hold that deletion hostage. What the buyer already
     * installed is a copy in their own draft and stays.
     */
    listingId: integer("listing_id")
      .notNull()
      .references(() => themeListings.id, { onDelete: "cascade" }),
    buyerOrgId: text("buyer_org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /**
     * How many of the buyer's stores this licence covers — the tier bought;
     * null is all of them. Stores are bound at install (`theme_licence_sites`),
     * so a licence fills as the buyer installs, and a deleted store frees its
     * place.
     */
    storeLimit: integer("store_limit"),
    /**
     * The version bought. A buyer may always reinstall it, even after the
     * designer withdraws the listing — what they paid for does not vanish with
     * the shop window. An operator's takedown (`delisted`) stops installs, because
     * that is how an image's rights holder has it removed.
     */
    version: integer("version").notNull(),
    priceMinor: integer("price_minor").notNull(),
    currency: text("currency").notNull(),
    /** The designer's connected account the charge is on, as at purchase. */
    sellerAccountId: text("seller_account_id").notNull(),
    checkoutSessionId: text("checkout_session_id"),
    paymentIntentId: text("payment_intent_id"),
    status: text("status", { enum: ["pending", "paid", "refunded"] }).notNull().default("pending"),
    createdBy: text("created_by").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("theme_purchases_session_uq").on(t.checkoutSessionId),
    index("theme_purchases_listing_buyer_idx").on(t.listingId, t.buyerOrgId),
    index("theme_purchases_payment_intent_idx").on(t.paymentIntentId),
    index("theme_purchases_buyer_idx").on(t.buyerOrgId),
  ],
);
export type ThemePurchase = typeof themePurchases.$inferSelect;

/**
 * Which stores a theme licence covers (D54): bound when the theme is installed
 * there, one row per store. **A store holds at most one licence per theme**
 * (`listing_id` is here for that index), and deleting the store deletes its row,
 * which frees the place in the licence for another store.
 */
export const themeLicenceSites = pgTable(
  "theme_licence_sites",
  {
    id: serial("id").primaryKey(),
    purchaseId: integer("purchase_id")
      .notNull()
      .references(() => themePurchases.id, { onDelete: "cascade" }),
    listingId: integer("listing_id")
      .notNull()
      .references(() => themeListings.id, { onDelete: "cascade" }),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    boundAt: timestamp("bound_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("theme_licence_sites_listing_site_uq").on(t.listingId, t.siteId),
    index("theme_licence_sites_purchase_idx").on(t.purchaseId),
    index("theme_licence_sites_site_idx").on(t.siteId),
  ],
);

/**
 * Multi-language content (migration 0057): what a merchant wrote, in another
 * of their store's languages. One row per store, language and thing
 * translated — a product, a collection, a blog post, or a builder document
 * (page, template or region) — holding only the fields translated so far.
 * Anything missing shows in the store's own language.
 *
 * `fields` maps a field key (`name`, `seo.title`, `node.n_abc1234567.text`)
 * to the translated value and `source`, a hash of the original text it was
 * translated from — so a translation whose original has since changed is
 * reported as outdated rather than shown as current.
 *
 * Translations are **live when saved**, like a product edit; a builder
 * document's draft-and-publish does not apply to them. A translation for a
 * node the published page no longer has simply has nothing to land on.
 * `entityId` names a row in the table `kind` says, so it has no foreign key;
 * deleting the thing leaves its translations unreachable, and the store's
 * deletion removes them.
 */
export const contentTranslations = pgTable(
  "content_translations",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    kind: text("kind", { enum: ["product", "collection", "post", "document", "form"] }).notNull(),
    entityId: integer("entity_id").notNull(),
    fields: jsonb("fields").$type<Record<string, { value: unknown; source: string }>>().notNull().default({}),
    /** `user:…` or `token:…`. */
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("content_translations_entity_uq").on(t.siteId, t.language, t.kind, t.entityId),
  ],
);
export type ContentTranslation = typeof contentTranslations.$inferSelect;

// ---------------------------------------------------------------------------
// Channels, Test Lab and sales analytics (D159 to D162, migration 0088)
// ---------------------------------------------------------------------------

/**
 * One row for each cart that got something in it and each cart that reached a
 * checkout (D161). Carts themselves are deleted once they are old, so counting
 * those would make last year look quieter than it was.
 *
 * Nothing here is about a person. `cartId` has no foreign key on purpose: it only
 * stops one cart being counted twice, and the cart goes first.
 */
export const shopEvents = pgTable(
  "shop_events",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["cart", "checkout"] }).notNull(),
    cartId: integer("cart_id").notNull(),
    source: text("source"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_events_cart_uq").on(t.cartId, t.kind),
    index("shop_events_site_idx").on(t.siteId, t.createdAt),
    index("shop_events_created_idx").on(t.createdAt),
  ],
);

/**
 * What was searched for on a store, counted by the day (D161). Only the words and
 * a count, never who searched, and nothing that looks like contact details
 * (`lib/analytics/search-terms.ts`).
 */
export const searchTerms = pgTable(
  "search_terms",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    term: text("term").notNull(),
    searches: integer("searches").notNull().default(1),
    /** Products the latest of those searches found. */
    found: integer("found").notNull(),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("search_terms_uq").on(t.siteId, t.day, t.term), index("search_terms_day_idx").on(t.day)],
);

export const FEED_CHANNELS = ["microsoft", "meta", "chatgpt"] as const;
export type FeedChannel = (typeof FEED_CHANNELS)[number];

/** A product file a store publishes for a shopping site to read (D160). No row: that file answers 404. */
export const channelFeeds = pgTable(
  "channel_feeds",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: FEED_CHANNELS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** The last time anything but a web browser downloaded it, and what it called itself. */
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    lastReadBy: text("last_read_by"),
  },
  (t) => [uniqueIndex("channel_feeds_uq").on(t.siteId, t.channel)],
);
export type ChannelFeed = typeof channelFeeds.$inferSelect;

/** A question kept in the Test Lab to ask again (D162). */
export const testScenarios = pgTable(
  "test_scenarios",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    query: text("query").notNull(),
    profile: text("profile").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("test_scenarios_name_uq").on(t.siteId, t.name)],
);
export type TestScenario = typeof testScenarios.$inferSelect;

/** One Test Lab run and its result, as it was then (D162). */
export const testRuns = pgTable(
  "test_runs",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    scenarioId: integer("scenario_id").references(() => testScenarios.id, { onDelete: "set null" }),
    query: text("query").notNull(),
    profile: text("profile").notNull(),
    /** The model's id. */
    model: text("model").notNull(),
    result: jsonb("result").$type<TestRunResult>().notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("test_runs_site_idx").on(t.siteId, t.createdAt),
    index("test_runs_scenario_idx").on(t.scenarioId),
    index("test_runs_created_idx").on(t.createdAt),
  ],
);
export type TestRun = typeof testRuns.$inferSelect;
