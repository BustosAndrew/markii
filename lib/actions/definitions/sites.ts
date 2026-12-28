import { and, count, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { after } from "next/server";
import { z } from "zod";
import { badRequest, conflict, notFound } from "../../api";
import { freeSlug, slugPart } from "../../slug";
import { assertGrowthAllowed } from "../../billing/standing-guard";
import { ownedSite } from "../../builder/store";
import { syncMembershipCollection } from "../../commerce/membership-holds";
import { endRenewals } from "../../commerce/membership-renewals";
import {
  blogPosts,
  customers,
  DEFAULT_PAYMENT_PROVIDERS,
  formSubmissions,
  licenceKeys,
  orders,
  organizations,
  products,
  sites,
  type PaymentProviders,
  type Site,
} from "../../db";
import { invalidateCustomDomain } from "../../domains";
import {
  attachTenantHost,
  detachTenantHost,
  isPlatformConfigured,
  unregisterDomain,
} from "../../domains/platform";
import { ensureLocation } from "../../commerce/locations";
import { assertAlertStaff } from "../../email/store-recipients";
import { entitlementsFor } from "../../plans";
import { SITE_SLUG_MAX, siteCreateSchema, siteSlugProblem, siteUpdateSchema } from "../../validation";
import { patchInverse } from "../inverse";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";
import { X402_ON_HOLD_MESSAGE, x402Available } from "../../x402-hold";

/**
 * Storefronts: opening, editing, publishing and deleting one (§2, D65).
 *
 * These were plain routes until 2026-12-25. Deleting a store takes its
 * customers, catalogue, posts and sold licence keys with it, and any developer
 * or API token could do that in one request that left no record.
 *
 * **Only deleting is `high` with step-up.** The rest stay at `medium`, so an API
 * token that already manages stores keeps working; what they gain is an audit
 * row, a dry run and, for edits, an undo.
 *
 * The input schemas are strict on purpose: `walletAddress`, `customDomain` and
 * the languages belong to other actions (`SITE_FIELDS_ELSEWHERE`), and a field
 * silently dropped would look like one that was saved.
 */

/** The audit row keeps which store it was; the diff already says what changed. */
const siteForAudit = (site: Site) => ({ id: site.id, slug: site.slug, status: site.status });

async function siteInScope(ctx: ActionContext, siteId: number): Promise<Site> {
  if (!ctx.actor.orgId) throw notFound("Site");
  return ownedSite(ctx.db, ctx.actor.orgId, siteId);
}

/** Unscoped on purpose: a slug is a subdomain, so another organization's store counts. */
async function assertSlugFree(ctx: ActionContext, slug: string, exceptSiteId?: number): Promise<void> {
  const [taken] = await ctx.db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.slug, slug), exceptSiteId === undefined ? undefined : ne(sites.id, exceptSiteId)))
    .limit(1);
  if (taken) throw conflict(`site slug "${slug}" is already taken`);
}

/**
 * An address for a store whose name has no letters one can hold, like "東京" (D125).
 * A name that does make one is never numbered: that address is the merchant's to choose.
 */
async function numberedSiteSlug(ctx: ActionContext): Promise<string> {
  const rows = await ctx.db.select({ slug: sites.slug }).from(sites).where(sql`${sites.slug} ~ '^store(-[0-9]+)?$'`);
  return freeSlug("store", new Set(rows.map((r) => r.slug)));
}

/** How long abandoned carts are kept is the merchant's choice, up to what their plan allows (D80). */
async function assertCartDaysAllowed(ctx: ActionContext, days: number): Promise<void> {
  const [org] = await ctx.db.select().from(organizations).where(eq(organizations.id, ctx.actor.orgId!)).limit(1);
  if (!org) throw notFound("Organization");
  const max = entitlementsFor(org).abandonedCartMaxDays;
  if (days > max) {
    throw badRequest(`Your plan keeps abandoned carts for up to ${max} days. Enter ${max} or less.`, { maxDays: max });
  }
}

/** After the response when there is one to follow, in line when there is not. */
async function afterResponse(fn: () => Promise<void>): Promise<void> {
  try {
    after(fn);
  } catch {
    await fn();
  }
}

/**
 * What a changed address or status sets off once it has committed.
 *
 * A slug **is** the storefront's address, so a rename releases the old
 * `{slug}.{ROOT_DOMAIN}` and attaches the new one. Going live attaches it too.
 * Failures are logged, not thrown: the change itself is saved.
 */
function followUp(ctx: ActionContext, before: Site, row: Site): void {
  const slugChanged = row.slug !== before.slug;
  const wentLive = row.status === "live" && before.status !== "live";
  if (slugChanged) {
    ctx.effect(`release the address ${before.slug}`, async () => {
      const detached = await detachTenantHost(before.slug);
      if (!detached.ok) console.error(`tenant host detach failed for old slug ${before.slug}: ${detached.message}`);
    });
  }
  if (row.status === "live" && (slugChanged || wentLive)) {
    ctx.effect(`attach the address ${row.slug}`, async () => {
      const attached = await attachTenantHost(row.slug);
      if (!attached.ok) console.error(`tenant host attach failed for ${row.slug}: ${attached.message}`);
    });
  }
  syncMembersIfPauseMoved(ctx, before, row);
}

/**
 * **Pausing a store stops its members being billed; un-pausing starts them
 * again.** Only when the paused line was crossed, and after the response: it is
 * one Stripe call per member.
 */
function syncMembersIfPauseMoved(ctx: ActionContext, before: Site, row: Site): void {
  if ((row.status === "paused") === (before.status === "paused")) return;
  const orgId = ctx.actor.orgId!;
  ctx.effect("pause or resume member billing", () =>
    afterResponse(async () => {
      try {
        const sync = await syncMembershipCollection(orgId);
        if (sync.failed > 0 || sync.truncated) {
          console.error(
            `membership collection sync after ${before.status} -> ${row.status} on ${row.slug}: ` +
              `${sync.failed} failed${sync.truncated ? `, TRUNCATED at ${sync.considered}` : ""}` +
              (sync.problems.length ? ` — ${sync.problems.join("; ")}` : ""),
          );
        }
      } catch (e) {
        console.error(`membership collection sync threw for ${row.slug}: ${e instanceof Error ? e.message : e}`);
      }
    }),
  );
}

export const createSite = defineAction({
  id: "sites.create",
  description:
    "Open a new storefront. It starts as a draft unless a status is given, and takes card payments by default. " +
    "The slug becomes its address; left out, it is made from the name.",
  input: siteCreateSchema.strict(),
  permission: "cms.write",
  riskTier: "medium",
  /** A new store is the organization's, not one a store-scoped member could then reach (D52). */
  orgWide: true,
  /** The way back is `sites.delete`, which asks for more than an undo does. */
  undoable: false,
  redactResult: siteForAudit,
  async run(input, ctx) {
    const orgId = ctx.actor.orgId;
    if (!orgId) throw notFound("Organization");
    /** A new storefront is growth on an unpaid plan — the day-7 rung of dunning (D10). */
    if (!ctx.dryRun) await assertGrowthAllowed(orgId, "creating a storefront");

    const slug = input.slug ?? (slugPart(input.name, SITE_SLUG_MAX) || (await numberedSiteSlug(ctx)));
    // A name like "Preview" makes a reserved address, which a typed one was already refused for.
    const problem = siteSlugProblem(slug);
    if (problem) throw conflict(`"${slug}" cannot be the store's address. ${problem} Choose another.`);
    await assertSlugFree(ctx, slug);
    if (input.abandonedCartDays !== undefined) await assertCartDaysAllowed(ctx, input.abandonedCartDays);
    if (input.paymentProviders?.x402 && !x402Available()) throw conflict(X402_ON_HOLD_MESSAGE);

    const [row] = await ctx.db
      .insert(sites)
      // Written out so a database without migration 0061 still gets card (D58).
      .values({ ...input, paymentProviders: input.paymentProviders ?? DEFAULT_PAYMENT_PROVIDERS, slug, orgId })
      .returning();
    // Somewhere to keep stock, without which a product with options cannot be stocked or sold (D104).
    await ensureLocation(ctx.db, row.id);

    ctx.recordDiff({
      entity: "site",
      entityId: String(row.id),
      path: "created",
      before: null,
      after: { name: row.name, slug: row.slug, status: row.status },
    });
    if (row.status === "live") {
      ctx.effect(`attach the address ${row.slug}`, async () => {
        const attached = await attachTenantHost(row.slug);
        if (!attached.ok) console.error(`tenant host attach failed for ${row.slug}: ${attached.message}`);
      });
    }
    return row;
  },
});

export const updateSite = defineAction({
  id: "sites.update",
  description:
    "Change a storefront's settings: name, slug (its address), theme, whether it is live or paused, search " +
    "indexing, agent documents, purchases, payment rails, where customers' replies go (`contactEmail`, null for the default), abandoned cart emails to shoppers, how many days abandoned carts are kept after they stop working " +
    "(up to the plan's limit), and the merchant's own emails: new orders, low stock (`lowStockEmailAt`: at that many or fewer, 0 for only sold out, null for never), and which team members get them (`alertStaffIds`, empty for the billing email). Only the fields supplied change. Pausing takes the store offline and stops its members being billed until it is live again.",
  input: siteUpdateSchema.extend({ siteId: z.number().int().positive() }).strict(),
  permission: "cms.write",
  riskTier: "medium",
  undoable: true,
  inverse: patchInverse({
    actionId: "sites.update",
    idField: "siteId",
    map: {
      // A store that never chose a theme is drawn with Studio, and cannot be un-chosen.
      themeId: (before) => ({ themeId: before ?? "studio" }),
      // Left out, `agentCheckout` means "as it is now" below, which would keep the value being undone.
      paymentProviders: (before) => ({ paymentProviders: { agentCheckout: true, ...(before as PaymentProviders) } }),
    },
  }),
  redactResult: siteForAudit,
  async run({ siteId, ...input }, ctx) {
    const site = await siteInScope(ctx, siteId);

    /**
     * Going live is the growth rung of the dunning ladder (D10, day 7): a
     * merchant whose renewal is failing can keep editing a live store, but not
     * publish a new one on the plan they have stopped paying for.
     */
    if (input.status === "live" && site.status !== "live" && !ctx.dryRun) {
      await assertGrowthAllowed(ctx.actor.orgId!, "publishing a storefront");
    }
    if (input.slug && input.slug !== site.slug) {
      const problem = siteSlugProblem(input.slug);
      if (problem) throw badRequest(problem);
      await assertSlugFree(ctx, input.slug, site.id);
    }
    // Not when it is unchanged: after moving down a plan, a form sending every field must still save.
    if (input.abandonedCartDays !== undefined && input.abandonedCartDays !== site.abandonedCartDays) {
      await assertCartDaysAllowed(ctx, input.abandonedCartDays);
    }

    // Not when it is unchanged: somebody on the list may have left since, and the rest of the form must still save.
    if (input.alertStaffIds && !sameFields(site.alertStaffIds, input.alertStaffIds)) {
      await assertAlertStaff(ctx.db, ctx.actor.orgId!, site.id, input.alertStaffIds);
    }

    // The column is replaced whole, so a client that sends only the rails must
    // not switch agent checkout back on for a merchant who refused it (D57).
    let paymentProviders = input.paymentProviders;
    // One already on may stay: it offers nothing, and a form sends every rail back.
    if (paymentProviders?.x402 && !site.paymentProviders.x402 && !x402Available()) throw conflict(X402_ON_HOLD_MESSAGE);
    if (paymentProviders && paymentProviders.agentCheckout === undefined) {
      const { agentCheckout } = site.paymentProviders;
      if (agentCheckout !== undefined) paymentProviders = { ...paymentProviders, agentCheckout };
    }

    const next: Record<string, unknown> = { ...input, ...(paymentProviders ? { paymentProviders } : {}) };
    const current = site as Record<string, unknown>;
    const changed = Object.entries(next).filter(
      ([key, value]) => value !== undefined && !sameFields(current[key], value),
    );
    // Saving a form that changed nothing has always answered with the store.
    if (changed.length === 0) return site;
    for (const [path, value] of changed) {
      ctx.recordDiff({
        entity: "site",
        entityId: String(site.id),
        path,
        before: current[path] ?? null,
        after: value ?? null,
      });
    }

    const [row] = await ctx.db
      .update(sites)
      .set({ ...Object.fromEntries(changed), updatedAt: new Date() })
      .where(eq(sites.id, site.id))
      .returning();
    followUp(ctx, site, row);
    return row;
  },
});

/** Key order is not a change: jsonb hands keys back in its own order. */
function sameFields(a: unknown, b: unknown): boolean {
  const flat = (v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? JSON.stringify(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
      : JSON.stringify(v ?? null);
  return flat(a) === flat(b);
}

/** What a published store's address came to. Filled in after commit, before the caller is answered. */
export type HostOutcome = { hostAttached: boolean; hostProblem: string | null };

export const publishSite = defineAction({
  id: "sites.publish",
  description:
    "Put a storefront live at its own address, or try again to connect the address of one already live. " +
    "To publish design changes to a store, use builder.publish instead.",
  input: z.object({ siteId: z.number().int().positive() }).strict(),
  permission: "cms.write",
  riskTier: "medium",
  undoable: true,
  inverse: patchInverse({ actionId: "sites.update", idField: "siteId" }),
  /** The audit row is written before the address is tried, so it keeps no guess about it. */
  redactResult: ({ site }: { site: Site; host: HostOutcome }) => siteForAudit(site),
  async run({ siteId }, ctx) {
    const site = await siteInScope(ctx, siteId);
    /** The growth rung of dunning (D10) — see `sites.update`. */
    if (site.status !== "live" && !ctx.dryRun) {
      await assertGrowthAllowed(ctx.actor.orgId!, "publishing a storefront");
    }

    const [row] = await ctx.db
      .update(sites)
      .set({ status: "live", updatedAt: new Date() })
      .where(eq(sites.id, site.id))
      .returning();
    if (site.status !== "live") {
      ctx.recordDiff({ entity: "site", entityId: String(site.id), path: "status", before: site.status, after: "live" });
    }

    /**
     * **Its outcome is reported rather than swallowed.** The store really is
     * published either way, but handing back an address while knowing it does
     * not answer is the fabricated success this codebase refuses.
     */
    const host: HostOutcome = { hostAttached: false, hostProblem: "The address was not tried." };
    ctx.effect(`attach the address ${row.slug}`, async () => {
      const attach = await attachTenantHost(row.slug);
      host.hostAttached = attach.ok;
      host.hostProblem = attach.ok
        ? null
        : isPlatformConfigured()
          ? attach.message
          : "Markii has not finished connecting its hosting platform, so this address is not " +
            "reachable yet. Nothing for you to do.";
    });
    // A paused store going live through here must start billing its members again too.
    syncMembersIfPauseMoved(ctx, site, row);
    return { site: row, host };
  },
});

/** What deleting a store takes with it, counted. */
export type SiteDeletionImpact = {
  products: number;
  customers: number;
  /** Kept in Markii's records, but no longer listed, opened or refunded from the dashboard. */
  orders: number;
  blogPosts: number;
  formSubmissions: number;
  /** Keys already sold to somebody. */
  soldLicenceKeys: number;
  /** Memberships still renewing, cancelled at Stripe first. */
  renewingMemberships: number;
};

export const deleteSite = defineAction({
  id: "sites.delete",
  description:
    "Delete a storefront for good, with its products, customers, memberships, blog posts, form messages and " +
    "licence keys. Renewing memberships are cancelled at Stripe first. Its orders stop being visible or " +
    "refundable. There is no undo; pausing the store with sites.update takes it offline and keeps everything. " +
    "A dry run counts what would be lost and changes nothing.",
  input: z.object({ siteId: z.number().int().positive() }).strict(),
  permission: "cms.write",
  riskTier: "high",
  /** Nothing brings a deleted store back, so an unattended laptop must not be enough (D65). */
  requiresStepUp: true,
  undoable: false,
  async run({ siteId }, ctx) {
    const site = await siteInScope(ctx, siteId);
    const n = { n: count() };
    const [[p], [c], [o], [b], [f], [k]] = [
      await ctx.db.select(n).from(products).where(eq(products.siteId, site.id)),
      await ctx.db.select(n).from(customers).where(eq(customers.siteId, site.id)),
      await ctx.db.select(n).from(orders).where(eq(orders.siteId, site.id)),
      await ctx.db.select(n).from(blogPosts).where(eq(blogPosts.siteId, site.id)),
      await ctx.db.select(n).from(formSubmissions).where(eq(formSubmissions.siteId, site.id)),
      await ctx.db
        .select(n)
        .from(licenceKeys)
        .innerJoin(products, eq(products.id, licenceKeys.productId))
        .where(and(eq(products.siteId, site.id), isNotNull(licenceKeys.assignedAt), isNull(licenceKeys.revokedAt))),
    ];
    /**
     * Customers and their memberships cascade too, so recurring ones are ended
     * at Stripe first. Refuses, leaving the store alone, if Stripe cannot
     * confirm. A dry run only counts them.
     */
    const { renewalsEnded } = await endRenewals(ctx.actor.orgId!, { siteId: site.id }, ctx);
    const removed: SiteDeletionImpact = {
      products: p.n,
      customers: c.n,
      orders: o.n,
      blogPosts: b.n,
      formSubmissions: f.n,
      soldLicenceKeys: k.n,
      renewingMemberships: renewalsEnded,
    };
    ctx.recordDiff({
      entity: "site",
      entityId: String(site.id),
      path: "deleted",
      before: { name: site.name, slug: site.slug, status: site.status, customDomain: site.customDomain, ...removed },
      after: null,
    });

    /**
     * The one place a dry run stops short of the real write. The dialog runs it
     * every time it opens, and deleting then rolling back would lock a live
     * store's customers, carts and orders while it did.
     */
    if (ctx.dryRun) return { deleted: false, id: site.id, removed };

    // Nearly everything cascades; orders keep a nulled store reference.
    await ctx.db.delete(sites).where(eq(sites.id, site.id));

    /**
     * The row that named these hostnames is gone, so nothing later could ever
     * release them: they would stay bound to Markii's Vercel project for good.
     * After the delete, not before, or a delete that then failed would have
     * taken a live store offline.
     */
    ctx.effect(`release the addresses of ${site.slug}`, async () => {
      invalidateCustomDomain(site.customDomain);
      if (site.domainStatus === "verified" && site.customDomain) {
        const platform = await unregisterDomain(site.customDomain);
        if (!platform.ok) {
          console.error(`domain detach failed for deleted site ${site.id} (${site.customDomain}): ${platform.message}`);
        }
      }
      const tenant = await detachTenantHost(site.slug);
      if (!tenant.ok) console.error(`tenant host detach failed for deleted site ${site.slug}: ${tenant.message}`);
    });
    return { deleted: true, id: site.id, removed };
  },
});
