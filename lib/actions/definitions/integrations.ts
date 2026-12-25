import { and, asc, count, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { ApiError, badRequest, notFound } from "../../api";
import { withLiveStock } from "../../commerce/live-stock";
import { organizations, products, sites } from "../../db";
import { GoogleRefusal, KEY_REFUSED, merchantClient, parseServiceAccount } from "../../google-merchant/client";
import { sendPage, SYNC_PAGE } from "../../google-merchant/sync";
import {
  getIntegration,
  integrationStatus,
  upsertIntegration,
  CATALOG_FEEDS,
  type CatalogFeed,
} from "../../integrations";
import { storefrontUrl } from "../../queries";
import { ownSites } from "../../tenancy";
import { defineAction } from "../registry";

/**
 * Catalog feeds — publishing products to an outside shopping surface (§8).
 *
 * **Payment rails moved out on 2026-08-08** (`definitions/payments.ts`). Until
 * then one action covered both, so the rules had to be sized for the riskier
 * member: connecting Google Merchant Center required `billing.write` and a fresh
 * MFA step-up, because the x402 wallet address shared the same code path. That
 * made a routine catalog task need the authority to move money.
 *
 * These now sit at the authority a product feed actually warrants. Getting one
 * wrong publishes bad listings, which is fixed by fixing them — nobody's revenue
 * goes anywhere else.
 *
 * The history is worth keeping because the original grouping was reasonable:
 * they are all rows in `integrations`, all "connect an outside service". Storage
 * shape is not authority, and that is the mistake worth not repeating.
 */

const feedSchema = z.enum(CATALOG_FEEDS);

const feedConfigSchemas = {
  google: z
    .object({
      merchantId: z.string().trim().regex(/^\d{1,20}$/, "The Merchant ID is a number, shown in Merchant Center."),
      /** Left out to keep the key already stored. */
      serviceAccountJson: z.string().min(2).max(20_000).optional(),
      /** Where the products are sold. The organization's own country when left out. */
      country: z.string().trim().regex(/^[A-Za-z]{2}$/, "Use a two-letter country code, like US.").transform((c) => c.toUpperCase()).optional(),
      /** A Google account, for Google's one-time registration. Needed only if it has not been done. */
      developerEmail: z.email().max(255).optional(),
    })
    .strict(),
} satisfies Record<CatalogFeed, z.ZodType>;

/** What to do about a refusal, in the merchant's terms; otherwise Google's own words. */
function googleProblem(e: unknown): ApiError {
  if (!(e instanceof GoogleRefusal)) throw e;
  if (e.unregistered) {
    return badRequest(
      "Google needs this project registered once before it accepts products. Add the email of a Google account and connect again. If you just did, give Google about five minutes.",
      { reason: "google_not_registered" },
    );
  }
  if (e.badKey) return badRequest(KEY_REFUSED, { reason: "google_key_refused" });
  if (e.status === null || e.status >= 500) return new ApiError("UPSTREAM_ERROR", 502, "Google did not answer. Try again in a few minutes.");
  return badRequest(`Google refused: ${e.message}`, { reason: "google_refused", status: e.status });
}

export const connectIntegration = defineAction({
  id: "integrations.connect",
  orgWide: true,
  description:
    "Connect or update a catalog feed, so products publish to an outside shopping surface. For google, " +
    "config takes merchantId, serviceAccountJson (left out to keep the stored one), country (two letters, " +
    "where the products are sold) and developerEmail (for Google's one-time registration). " +
    "Payment rails are configured separately — see payments.connectRail.",
  input: z
    .object({
      provider: feedSchema,
      config: z.record(z.string(), z.string()),
    })
    .strict(),
  /**
   * **`catalog.write`, not `billing.write`.** A product feed is catalog work, so
   * a `catalog_manager` — whose whole role is the catalog — can do it without
   * being handed authority over the merchant's money.
   */
  permission: "catalog.write",
  /**
   * Medium, not high: a bad feed publishes wrong listings, which is corrected by
   * correcting them. No step-up — demanding a second factor to reconnect a
   * product feed trains people to treat the prompt as noise, which is how a
   * step-up on something that *does* move money gets clicked through.
   */
  riskTier: "medium",
  /**
   * The service-account JSON is a credential, and the audit row is long-lived
   * and widely readable.
   */
  redactInput: (input) => ({
    provider: input.provider,
    config: { ...input.config, ...("serviceAccountJson" in input.config ? { serviceAccountJson: "[redacted]" } : {}) },
  }),
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;

    const { serviceAccountJson, country, developerEmail, merchantId } = feedConfigSchemas[input.provider].parse(input.config);
    const existing = await getIntegration(orgId, input.provider, ctx.db);
    const key = serviceAccountJson ?? existing?.config.serviceAccountJson;
    if (!key) throw badRequest("Paste the service account's JSON key.");
    const account = parseServiceAccount(key);
    if (!account) {
      throw badRequest("That is not a service account key. Use the JSON file Google Cloud gives you for a service account.");
    }
    const [org] = await ctx.db.select({ country: organizations.country }).from(organizations).where(eq(organizations.id, orgId)).limit(1);

    /** "Connected" is only ever said after Google accepted the key. */
    let message: string | null = null;
    if (!ctx.dryRun) {
      const google = await merchantClient(account, merchantId);
      try {
        await google.check();
      } catch (e) {
        if (!(e instanceof GoogleRefusal && e.unregistered && developerEmail)) throw googleProblem(e);
        try {
          await google.register(developerEmail);
        } catch (again) {
          throw googleProblem(again);
        }
        message = "Registered with Google. Wait about five minutes before the first sync, and accept Google's invitation if it emails you one.";
      }
    }

    ctx.recordDiff({
      entity: "catalogFeed",
      entityId: `${orgId}:${input.provider}`,
      path: "status",
      before: existing?.status ?? null,
      after: "connected",
    });

    const row = await upsertIntegration(
      orgId,
      input.provider,
      "connected",
      {
        merchantId,
        country: country ?? existing?.config.country ?? org?.country ?? "US",
        /** Only what signing needs is kept, whatever was pasted. */
        serviceAccountJson: JSON.stringify(account),
        ...(existing?.config.merchantId === merchantId && existing.config.lastSyncAt ? { lastSyncAt: existing.config.lastSyncAt } : {}),
      },
      message,
      ctx.db,
    );
    return integrationStatus(input.provider, row);
  },
});

export const disconnectIntegration = defineAction({
  id: "integrations.disconnect",
  orgWide: true,
  description:
    "Disconnect a catalog feed. Products stop publishing to that surface; nothing about payments " +
    "changes.",
  input: z.object({ provider: feedSchema }).strict(),
  permission: "catalog.write",
  riskTier: "medium",
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;

    const existing = await getIntegration(orgId, input.provider, ctx.db);
    ctx.recordDiff({
      entity: "catalogFeed",
      entityId: `${orgId}:${input.provider}`,
      path: "status",
      before: existing?.status ?? null,
      after: "not_connected",
    });

    /** Clears the stored credential rather than leaving it dormant on the row. */
    const row = await upsertIntegration(orgId, input.provider, "not_connected", {}, null, ctx.db);
    return integrationStatus(input.provider, row);
  },
});

/**
 * Send one page of products to Google (§8), in id order: call again with
 * `nextCursor` until it is null. A page rather than everything, so a store of
 * any size finishes: this used to send the first 50 products and stop.
 *
 * Google is called inside `run` because what it answers is the result. The
 * audit row is per page, not per product.
 */
export const syncProducts = defineAction({
  id: "integrations.syncProducts",
  orgWide: true,
  description:
    `Send products from every live store to Google Merchant Center, ${SYNC_PAGE} at a time. Start with no cursor and call ` +
    "again with nextCursor until it is null. Sending a product again replaces the copy at Google, so repeating is safe. " +
    "A dry run counts the products and sends nothing.",
  input: z.object({ provider: feedSchema.default("google"), cursor: z.number().int().nonnegative().optional() }).strict(),
  permission: "catalog.write",
  riskTier: "medium",
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;
    const integration = await getIntegration(orgId, input.provider, ctx.db);
    const { merchantId, serviceAccountJson, country = "US" } = integration?.config ?? {};
    const account = serviceAccountJson ? parseServiceAccount(serviceAccountJson) : null;
    if (integration?.status !== "connected" || !merchantId || !account) {
      throw badRequest("Google Merchant Center is not connected");
    }

    const onSale = and(eq(sites.status, "live"), ownSites(orgId), eq(products.enabled, true));
    const [{ total }] = await ctx.db.select({ total: count() }).from(products).innerJoin(sites, eq(sites.id, products.siteId)).where(onSale);
    const empty = { synced: 0, failed: 0, skipped: [], problems: [], stopped: null };
    if (ctx.dryRun) return { ...empty, total, nextCursor: null };

    const rows = await ctx.db
      .select({ product: products, site: sites })
      .from(products)
      .innerJoin(sites, eq(sites.id, products.siteId))
      .where(and(onSale, gt(products.id, input.cursor ?? 0)))
      .orderBy(asc(products.id))
      .limit(SYNC_PAGE);
    const siteOf = new Map(rows.map((r) => [r.product.id, r.site]));
    const live = await withLiveStock(rows.map((r) => r.product));

    const google = await merchantClient(account, merchantId);
    /** Kept, and looked up again only when the country changes or the list is gone: Google limits these calls. */
    let dataSource = integration.config.dataSourceCountry === country ? integration.config.dataSource : undefined;
    try {
      dataSource ??= await google.dataSource(country);
    } catch (e) {
      throw googleProblem(e);
    }

    const page = await sendPage(
      google,
      dataSource,
      live.map((p) => {
        const site = siteOf.get(p.id)!;
        return { ...p, store: { url: storefrontUrl(site), language: site.defaultLanguage } };
      }),
    );
    const last = rows.at(-1)?.product.id ?? null;
    const finished = !page.stopped && page.through === last && rows.length < SYNC_PAGE;

    const config: Record<string, string> = { ...integration.config, dataSource, dataSourceCountry: country };
    if (page.listGone) {
      delete config.dataSource;
      delete config.dataSourceCountry;
    }
    if (finished) config.lastSyncAt = new Date().toISOString();
    await upsertIntegration(orgId, input.provider, "connected", config, finished ? null : integration.message, ctx.db);

    ctx.recordDiff({
      entity: "catalogFeed",
      entityId: `${orgId}:${input.provider}`,
      path: "products",
      before: null,
      after: { synced: page.synced, failed: page.failed },
    });
    return {
      synced: page.synced,
      failed: page.failed,
      skipped: page.skipped,
      problems: page.problems,
      stopped: page.stopped,
      /** Every enabled product in a live store, skipped ones included. */
      total,
      /** Where to go on from, after a stop as well. Null when all have been dealt with. */
      nextCursor: finished ? null : (page.through ?? input.cursor ?? 0),
    };
  },
});
