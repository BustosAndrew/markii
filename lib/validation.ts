import { z } from "zod";
import { badRequest } from "@/lib/api";
import { cleanGtin, GTIN_HELP, isGtin } from "@/lib/gtin";
import { MAX_LOW_STOCK } from "@/lib/low-stock";
import { MAX_ALERT_STAFF } from "@/lib/store-mail";
import { MAX_CART_DAYS, MIN_CART_DAYS } from "@/lib/retention";

// ---------- auth (§16) ----------

/**
 * 8 characters minimum — above Supabase's default of 6. Length is the only
 * requirement: composition rules (a digit, a symbol) measurably push people
 * toward `Password1!` and are not worth the usability cost. The 72-byte ceiling
 * is bcrypt's, and silently truncating past it would make a long password weaker
 * than it looks.
 */
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine((v) => new TextEncoder().encode(v).length <= 72, "Password is too long");

export const credentialsSchema = z.object({
  email: z.email().max(255),
  password: passwordSchema,
});

/**
 * How a person or company appears on the account. Not a unique handle and not
 * the org slug — those stay derived. Spaces and punctuation are allowed so a
 * merchant can use a company name.
 */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name")
  .max(80, "Keep the name under 80 characters");

export const signUpSchema = credentialsSchema.extend({
  name: displayNameSchema.optional(),
});

export const updateNameSchema = z.object({ name: displayNameSchema });

export const emailOnlySchema = z.object({ email: z.email().max(255) });

export const updatePasswordSchema = z.object({ password: passwordSchema });

/**
 * Requesting a move to a new address (§16).
 *
 * Lowercased and trimmed on the way in: Supabase stores what it is given, and
 * an address differing only in case would defeat the "already your address"
 * refusal in the route while creating a change that appears to do nothing.
 */
export const updateEmailSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
});

export const paymentProvidersSchema = z.object({
  x402: z.boolean(),
  stripe: z.boolean(),
  agentCheckout: z.boolean().optional(),
});

const slugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9-]+$/, "lowercase letters, numbers and dashes only");

// ---------- sites ----------

/**
 * Subdomains a storefront may not take.
 *
 * The first line are already Markii hosts: `preview` serves the builder's live
 * preview (D51), `app` and `www` are platform hosts in `proxy.ts`. The rest are
 * names people would take for Markii itself (D125): the store would answer at
 * `billing.markii.shop`, and its email would come from there too.
 */
export const RESERVED_SITE_SLUGS: ReadonlySet<string> = new Set(
  `preview app www
  account accounts admin administrator api auth billing checkout dashboard developer developers docs help helpdesk
  id identity invoice invoices legal login logout mfa my notice notifications official operator password pay payment
  payments payout payouts platform portal privacy recovery refund refunds register reset root secure security
  sign-in sign-up signin signup sso staff status support system terms trust verification verify
  abuse autoconfig autodiscover bounce bounces email hostmaster imap mail mailer mta mx no-reply noreply pop pop3
  postmaster smtp webmail webmaster
  assets blob cdn dev ftp internal localhost ns ns1 ns2 sandbox staging static test uploads webhook webhooks`.split(/\s+/),
);

/** A DNS label holds 63 characters, and the slug is one. */
export const SITE_SLUG_MAX = 63;

/** Why a store cannot have this address, or null. Whether another store has it is a separate question. */
export function siteSlugProblem(slug: string): string | null {
  if (slug.length > SITE_SLUG_MAX) return `A store's address can be at most ${SITE_SLUG_MAX} characters.`;
  if (/^-|-$/.test(slug)) return "A store's address cannot start or end with a dash.";
  // "xn--…" is how a domain in another script is written, and can be made to look like any other.
  if (/^..--/.test(slug)) return "A store's address cannot have two dashes as its third and fourth characters.";
  if (/^\d+$/.test(slug)) return "A store's address needs at least one letter.";
  if (RESERVED_SITE_SLUGS.has(slug) || slug.split("-").includes("markii")) return "That address is reserved by Markii.";
  return null;
}

const siteSlugSchema = slugSchema.superRefine((slug, ctx) => {
  const message = siteSlugProblem(slug);
  if (message) ctx.addIssue({ code: "custom", message });
});

export const themeIdSchema = z.enum(["studio", "atlas", "noir", "bloom"]);

export const siteCreateSchema = z.object({
  name: z.string().min(1).max(200),
  slug: siteSlugSchema.optional(),
  /**
   * **`customDomain` is deliberately absent**, for the same reason as
   * `walletAddress` below: writing it here set the storefront routing table with
   * no proof the merchant owned the hostname. One org could claim another
   * company's domain and answer for it the moment DNS pointed at Markii, and
   * nothing stopped two sites holding the same host — the resolver took
   * whichever row the planner returned first.
   *
   * It now moves only through `domains.connect`, and only a domain whose TXT
   * record has been verified resolves (migration 0031).
   */
  status: z.enum(["draft", "live", "paused"]).optional(),
  themeId: themeIdSchema.optional(),
  indexed: z.boolean().optional(),
  agentDiscovery: z.boolean().optional(),
  purchasesEnabled: z.boolean().optional(),
  paymentProviders: paymentProvidersSchema.optional(),
  /**
   * **`walletAddress` is deliberately absent.** It is the x402 payout
   * destination — `payTo` at checkout — and it moves only through
   * `payments.connectRail`, which requires `billing.write` **and** a fresh MFA
   * factor (D40 step-up).
   *
   * It used to live here, and because these routes write `{ ...input }` and
   * carried no permission option at all, any staff member — `viewer` included —
   * could redirect a store's crypto payouts. That is the same hole
   * `PUT /api/integrations/:provider` had before it was converted to actions;
   * this route was simply never looked at. The routes now refuse the field by
   * name rather than letting zod strip it silently, because a payout change
   * that quietly does nothing is its own kind of dangerous.
   */
  /**
   * Opt-in, and it stays opt-in: this sends mail from the merchant's domain to
   * their customers, so it is theirs to switch on (§24).
   */
  abandonedCartEmails: z.boolean().optional(),
  /** Days to keep a cart nobody bought once it stops working (D80). The plan's own limit is checked by the action. */
  abandonedCartDays: z.number().int().min(MIN_CART_DAYS).max(MAX_CART_DAYS).optional(),
  /** Markii's own email to the merchant about each new order. On by default (D66). */
  newOrderEmails: z.boolean().optional(),
  /** Email the merchant when this many or fewer are left (D81). 0 is only when it sells out; null is never. */
  lowStockEmailAt: z.number().int().min(0).max(MAX_LOW_STOCK).nullish(),
  /** Where customers' replies go, and the address the store's emails name (D106). Null for the default. */
  contactEmail: z.string().trim().email("Enter an email address, like help@yourstore.com.").max(320).nullish(),
  googleSiteVerification: z.string().max(200).nullish(),
});

/**
 * Fields the site routes must never write, with where they belong instead.
 *
 * Refused explicitly rather than stripped: a caller who thinks they changed a
 * payout destination and did not is worse off than one who got an error.
 */
export const SITE_FIELDS_ELSEWHERE: Record<string, string> = {
  walletAddress:
    "The x402 payout address is set with the payments.connectRail action, which requires " +
    "billing permission and a fresh MFA challenge.",
  customDomain:
    "A custom domain is connected with the domains.connect action and starts serving only " +
    "once domains.verify finds its DNS ownership record. Use domains.disconnect to remove one.",
  defaultLanguage: "A store's languages are set with the translations.setLanguages action.",
  languages: "A store's languages are set with the translations.setLanguages action.",
};

/** Throws when a request body carries a field this route refuses to write. */
export function assertNoRedirectedSiteFields(body: unknown) {
  if (typeof body !== "object" || body === null) return;
  for (const [field, where] of Object.entries(SITE_FIELDS_ELSEWHERE)) {
    if (field in (body as Record<string, unknown>)) {
      throw badRequest(`"${field}" cannot be set here. ${where}`);
    }
  }
}

/** `sites.update` checks a new slug itself: a form sends the present one back, which a later rule may not allow. */
export const siteUpdateSchema = siteCreateSchema.partial().extend({
  slug: slugSchema.optional(),
  /** The team members who get this store's own emails (D168). Empty is the billing email. Checked by the action. */
  alertStaffIds: z
    .array(z.string().min(1).max(100))
    .max(MAX_ALERT_STAFF, `Choose up to ${MAX_ALERT_STAFF} people.`)
    .transform((ids) => [...new Set(ids)])
    .optional(),
});

// ---------- categories ----------

export const categoryCreateSchema = z.object({
  siteId: z.number().int().positive(),
  name: z.string().min(1).max(200),
  slug: slugSchema.optional(),
  parentId: z.number().int().positive().nullish(),
  description: z.string().max(5000).nullish(),
  imageUrl: z.string().max(2000).nullish(),
  enabled: z.boolean().optional(),
});

export const categoryUpdateSchema = categoryCreateSchema.partial().extend({
  /** A slug change leaves a redirect from the old `/c/` address unless this is false. */
  redirectOldLink: z.boolean().optional(),
});

// ---------- products ----------

export const addOnSchema = z.object({
  productId: z.number().int().positive(),
  mandatory: z.boolean(),
});

export const productCreateSchema = z.object({
  siteId: z.number().int().positive(),
  name: z.string().min(1).max(200),
  priceCents: z.number().int().nonnegative(),
  slug: slugSchema.optional(),
  categoryId: z.number().int().positive().nullish(),
  description: z.string().max(10000).nullish(),
  /** ISO 4217. Without one, a new product is priced in what its store sells in (D126). */
  currency: z.string().length(3).optional(),
  sku: z.string().max(100).nullish(),
  /** Who makes it. The longest Google takes. */
  brand: z.string().trim().min(1).max(70).nullish(),
  /** The barcode number (UPC, EAN, JAN or ISBN-13), for a product that comes in one option. */
  gtin: z.string().max(40).overwrite(cleanGtin).refine(isGtin, GTIN_HELP).nullish(),
  condition: z.enum(["new", "refurbished", "used"]).optional(),
  /** What it cost before a sale, for a product without variants. Shown and listed while it is above the price. */
  compareAtMinor: z.number().int().nonnegative().nullish(),
  stock: z.number().int().nonnegative().optional(),
  images: z.array(z.string().max(2000)).max(20).optional(),
  enabled: z.boolean().optional(),
  /** For a product without variants. One with them is set per variant, with `catalog.updateVariant`. */
  taxable: z.boolean().optional(),
  /** Whether it is delivered, for a product without variants. Null: not said, so no delivery is charged or asked about. */
  requiresShipping: z.boolean().nullish(),
  weightGrams: z.number().int().nonnegative().max(10_000_000).nullish(),
  /** False: no stock is counted, variants included, so it never sells out (D61). */
  trackStock: z.boolean().optional(),
  /** False: shoppers are not told how many are left. */
  showStock: z.boolean().optional(),
  suggestedProductIds: z.array(z.number().int().positive()).max(20).optional(),
  addOns: z.array(addOnSchema).max(20).optional(),
  requiresTierId: z.number().int().positive().nullish(),
  grantsTierId: z.number().int().positive().nullish(),
  grantsDurationDays: z.number().int().positive().max(3650).nullish(),
  grantsRenewalInterval: z.enum(["none", "month", "year"]).optional(),
});

export const productUpdateSchema = productCreateSchema.partial().extend({
  /** A slug change leaves a redirect from the old `/p/` address unless this is false. */
  redirectOldLink: z.boolean().optional(),
  /** The stock being replaced, as the caller last read it. Refused if something sold or came back since (D157). */
  stockWas: z.number().int().optional().describe("Send with stock: the stock you read. Refused if it has changed since."),
});

// ---------- preview / template bundle ----------

export const bundleProductSchema = z.object({
  name: z.string().min(1),
  slug: slugSchema.optional(),
  priceCents: z.number().int().nonnegative().default(0),
  currency: z.string().length(3).default("USD"),
  description: z.string().nullish(),
  categorySlug: z.string().nullish(),
  sku: z.string().nullish(),
  stock: z.number().int().nonnegative().default(0),
  images: z.array(z.string()).default([]),
});

export const bundleCategorySchema = z.object({
  name: z.string().min(1),
  slug: slugSchema.optional(),
  parentSlug: z.string().nullish(),
  description: z.string().nullish(),
});

export const previewSchema = z.object({
  site: z.object({
    name: z.string().min(1).default("Untitled store"),
    slug: slugSchema.optional(),
    description: z.string().nullish(),
    indexed: z.boolean().default(true),
    themeId: themeIdSchema.default("studio"),
  }),
  categories: z.array(bundleCategorySchema).default([]),
  products: z.array(bundleProductSchema).default([]),
});

export type PreviewBundle = z.infer<typeof previewSchema>;

// ---------- import ----------

export const importItemSchema = z.object({
  tempId: z.string().min(1),
  name: z.string().min(1),
  slug: slugSchema.optional(),
  priceCents: z.number().int().nonnegative().default(0),
  /** The importer always says. Without one, what the store it goes to sells in. */
  currency: z.string().length(3).optional(),
  sku: z.string().nullish(),
  brand: z.string().trim().min(1).max(70).nullish(),
  gtin: z.string().max(40).overwrite(cleanGtin).refine(isGtin, GTIN_HELP).nullish(),
  condition: z.enum(["new", "refurbished", "used"]).optional(),
  compareAtCents: z.number().int().nonnegative().nullish(),
  stock: z.number().int().nonnegative().default(0),
  /** Informational — the staged stock is 0 when this is false. Not stored. */
  stockKnown: z.boolean().optional(),
  description: z.string().nullish(),
  images: z.array(z.string()).max(20).default([]),
  categoryName: z.string().nullish(),
  /** Whether it is delivered, and what it weighs, when the source says (Shopify). */
  requiresShipping: z.boolean().nullish(),
  weightGrams: z.number().int().nonnegative().max(10_000_000).nullish(),
  /** Option axes and variants (Shopify imports). Built through `catalog.setProductOptions`. */
  options: z
    .array(z.object({ name: z.string().min(1).max(60), values: z.array(z.string().min(1).max(120)).min(1).max(100) }))
    .max(3)
    .optional(),
  variants: z
    .array(
      z.object({
        title: z.string().max(255).optional(),
        optionValues: z.record(z.string(), z.string().min(1).max(120)),
        priceCents: z.number().int().nonnegative(),
        compareAtCents: z.number().int().nonnegative().nullish(),
        sku: z.string().max(120).nullish(),
        barcode: z.string().max(120).nullish(),
        stock: z.number().int().nonnegative().nullish(),
        requiresShipping: z.boolean().nullish(),
        weightGrams: z.number().int().nonnegative().nullish(),
      }),
    )
    .max(250)
    .optional(),
  /** Provenance, written to `products.import_*` and never accepted by any other route. */
  source: z.enum(["csv", "shopify", "woocommerce", "scrape"]).optional(),
  sourceId: z.string().max(100).nullish(),
  sourceUrl: z.string().max(2000).nullish(),
});

export const importCategorySchema = z.object({
  tempId: z.string().min(1),
  name: z.string().min(1),
});

export const importCommitSchema = z.object({
  /** The same on every batch of one import, so the change history has one line for it (D156). */
  importId: z.uuid().optional(),
  items: z.array(importItemSchema).default([]),
  categories: z.array(importCategorySchema).default([]),
  allocations: z
    .array(
      z.object({
        tempId: z.string().min(1),
        siteId: z.number().int().positive(),
        categoryTempId: z.string().nullish(),
        categoryId: z.number().int().positive().nullish(),
        parentCategoryId: z.number().int().positive().nullish(),
      }),
    )
    .min(1),
});

export const importUrlSchema = z.object({ url: z.string().url() });

// ---------- checkout ----------

export const checkoutSchema = z.object({
  productId: z.number().int().positive().optional(),
  productSlug: z.string().optional(),
  /** Which variant — required when the product has more than one (the x402 checkout will not guess). */
  variantId: z.number().int().positive().optional(),
  quantity: z.number().int().positive().max(1000).default(1),
  /** Optional add-ons to buy with it — product ids the product lists. Required ones are always included. */
  addOnIds: z.array(z.number().int().positive()).max(20).optional(),
  /** The option of each add-on that comes in several — variant ids. Naming one buys its add-on. */
  addOnVariantIds: z.array(z.number().int().positive()).max(20).optional(),
});
