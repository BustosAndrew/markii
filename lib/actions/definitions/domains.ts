import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { badRequest, notFound } from "../../api";
import { sites } from "../../db";
import { invalidateCustomDomain } from "../../domains";
import { normalizeDomain } from "../../domains/normalize";
import {
  isPlatformConfigured,
  registerDomain,
  unregisterDomain,
} from "../../domains/platform";
import { dnsRecordsFor } from "../../domains/records";
import { recordDomainTaken, tellDomainTaken } from "../../domains/taken";
import { connectDomain, disconnectDomain, verifyDomain } from "../../domains/verification";
import { ownSites } from "../../tenancy";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * Custom storefront domains (§2).
 *
 * These used to be a field on `PATCH /api/sites/:id`, which meant any role with
 * `cms.write` could write any hostname into the routing table with no proof of
 * ownership — including one belonging to somebody else. The routes now refuse
 * `customDomain` by name (`SITE_FIELDS_ELSEWHERE`) and it moves only through
 * here, which is also what puts it behind one permission check for the UI, the
 * HTTP API, agents, and MCP at once (§22 rule 1).
 *
 * **DNS reads happen on dry runs; DNS writes never do** — there are none. Every
 * database write goes through `ctx.db`, so a dry run rolls back cleanly, and the
 * only thing a merchant is asked to change lives in their own zone file.
 */

async function ownedSite(ctx: ActionContext, siteId: number) {
  if (!ctx.actor.orgId) throw notFound("Site");
  const [row] = await ctx.db
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), ownSites(ctx.actor.orgId)))
    .limit(1);
  // 404 rather than 403 for another org's site: a 403 confirms the id exists.
  if (!row) throw notFound("Site");
  return row;
}

export const connectCustomDomain = defineAction({
  id: "domains.connect",
  description:
    "Connect a custom domain to a storefront and return the DNS records to publish. The domain " +
    "does not serve traffic until it is verified — publishing the TXT record is how the merchant " +
    "proves they control it.",
  input: z
    .object({
      siteId: z.number().int().positive(),
      domain: z.string().min(3).max(253),
    })
    .strict(),
  permission: "cms.write",
  /**
   * Medium, not high: connecting is inert. The claim routes nothing until DNS
   * proves ownership, and a wrong hostname here costs a merchant a re-typed
   * field rather than a live storefront.
   */
  riskTier: "medium",
  undoable: true,
  /**
   * Undoing a *first* connection disconnects it. Undoing one that **replaced**
   * another domain is refused, and that is not a gap in the plumbing:
   * re-connecting the previous hostname would put it back as `pending`, because
   * connecting always issues a fresh nonce and only a `verified` row resolves
   * (`lib/domains/`). An undo that silently took a live storefront offline until
   * someone re-published a TXT record would be worse than no undo. Nothing here
   * can restore a verification, so nothing here pretends to.
   */
  inverse: (recorded) => {
    const siteId = (recorded.input as { siteId?: number } | null)?.siteId;
    if (typeof siteId !== "number") return null;

    const entry = recorded.diff.find((d) => d.path === "customDomain");
    if (!entry || entry.before !== null) return null;

    return {
      actionId: "domains.disconnect",
      input: { siteId },
      /**
       * Disconnecting dry-runs without a diff, so a strict check could only
       * pass vacuously. It refuses on its own when there is no domain left.
       */
      conflictCheck: "none" as const,
    };
  },
  async run(input, ctx) {
    const site = await ownedSite(ctx, input.siteId);

    if (ctx.dryRun) {
      const domain = normalizeDomain(input.domain);
      if (!domain) throw badRequest("That does not look like a domain.");
      return {
        siteId: site.id,
        wouldConnect: domain,
        currentDomain: site.customDomain,
        /** Shown so a proposal can be read before the token exists. */
        records: dnsRecordsFor(domain, "«token issued when you connect»"),
      };
    }

    const result = await connectDomain({ site, domain: input.domain }, ctx.db);
    if (!result.ok) throw badRequest(result.message);

    ctx.recordDiff({
      entity: "site",
      entityId: String(site.id),
      path: "customDomain",
      before: site.customDomain,
      after: result.site.customDomain,
    });

    // The old host must stop resolving as surely as the new one starts, and the
    // new one was very likely cached as a negative result while it was unconnected.
    ctx.effect("invalidate custom-domain cache", async () => {
      invalidateCustomDomain(site.customDomain, result.site.customDomain);
    });

    /**
     * **Replacing a verified domain has to detach the old one.**
     *
     * Connecting overwrites `custom_domain`, so after this the row no longer
     * names the previous hostname — and `domains.disconnect` only ever detaches
     * what the row names. Without this the old host stays attached to Markii's
     * Vercel project *permanently*: nothing left would know to remove it. That
     * consumes the project's domain allowance, and worse, keeps the hostname
     * bound to Markii so the merchant cannot attach it anywhere else.
     *
     * Only verified domains are ever registered, so only those are detached.
     * `unchanged` means they re-connected the same domain — nothing moved.
     */
    const replaced = site.customDomain;
    if (!result.unchanged && site.domainStatus === "verified" && replaced) {
      ctx.effect("detach the replaced domain from the hosting platform", async () => {
        const platform = await unregisterDomain(replaced);
        if (!platform.ok) {
          console.error(`domain detach failed for replaced ${replaced}: ${platform.message}`);
        }
      });
    }

    return {
      siteId: site.id,
      domain: result.site.customDomain,
      status: result.site.domainStatus,
      alreadyVerified: result.unchanged,
      records: result.records,
      /** Another Markii store answers there today, and will until this one is verified (D140). */
      inUseElsewhere: result.inUse,
      note: result.unchanged
        ? "This domain is already verified for this storefront. Nothing changed."
        : result.inUse
          ? "Another Markii store uses this domain today. Publish these records, then run domains.verify: " +
            "that proves the domain is yours, moves it here, and disconnects it from the other store."
          : "Publish these records, then run domains.verify. Until it verifies, the domain does " +
          "not serve this storefront.",
    };
  },
});

export const verifyCustomDomain = defineAction({
  id: "domains.verify",
  description:
    "Re-read a custom domain's DNS and update its status. Verification is the merchant's DNS " +
    "propagating, so this is a pull — nothing here polls on their behalf. If another Markii store was using the " +
    "domain, finding the record moves it here and disconnects it there.",
  input: z.object({ siteId: z.number().int().positive() }).strict(),
  permission: "cms.write",
  riskTier: "low",
  undoable: false,
  async run(input, ctx) {
    const site = await ownedSite(ctx, input.siteId);
    if (!site.customDomain) {
      throw badRequest("No custom domain is connected to this storefront.");
    }

    /**
     * A dry run still reads DNS. Reads are what `dryRun` permits — it promises no
     * *side effects*, and a resolver query leaves nothing behind. Refusing to
     * look would make the proposal useless: the whole answer is what DNS says.
     */
    const result = await verifyDomain(site, ctx.db);

    if (result.verified && site.domainStatus !== "verified") {
      ctx.recordDiff({
        entity: "site",
        entityId: String(site.id),
        path: "domainStatus",
        before: site.domainStatus,
        after: "verified",
      });
      ctx.effect("invalidate custom-domain cache", async () => {
        invalidateCustomDomain(result.site.customDomain);
      });
    }

    /**
     * The store that had it (D140). Its own log says why the domain went, and the
     * merchant is emailed. It is not detached from Vercel: the same project goes on
     * serving that hostname, for this store.
     */
    const taken = result.takenFrom;
    if (taken) {
      await recordDomainTaken(ctx.db, taken);
      ctx.effect("tell the store that had the domain", () => tellDomainTaken(taken));
    }

    /**
     * Step two: attach the hostname to the hosting platform, without which
     * Vercel rejects it at the edge and no certificate is issued — verified or
     * not (§2). Attempted on **every** successful verify rather than only the
     * first, which makes "Check DNS" the repair path for a registration that
     * failed earlier; `registerDomain` is idempotent for exactly that.
     *
     * A post-commit effect, so a Vercel outage cannot roll back a proof of
     * ownership that DNS already gave us. The consequence is that this response
     * cannot report the outcome — `GET /api/sites/:id/domain` reads the
     * platform live and is the honest place to look.
     */
    const domain = result.site.customDomain;
    if (result.verified && domain) {
      ctx.effect("register domain with the hosting platform", async () => {
        const platform = await registerDomain(domain);
        if (!platform.ok) {
          console.error(`domain registration failed for ${domain}: ${platform.message}`);
        }
      });
    }

    return {
      siteId: site.id,
      domain: result.site.customDomain,
      status: result.site.domainStatus,
      verified: result.verified,
      /** False means DNS could not be read — not that the record is missing. */
      checked: result.checked,
      /**
       * Verified and pointing are separate facts. A domain can be proved and
       * still not send traffic here, and saying "verified" alone would imply a
       * storefront is reachable when it is not.
       */
      pointsToMarkii: result.pointsToMarkii,
      verifiedAt: result.site.domainVerifiedAt?.toISOString() ?? null,
      problem: result.problem,
      records: result.records,
      /**
       * **Queued, not done.** Registration runs after this transaction commits,
       * so the only honest thing to say here is that it was attempted. Anything
       * stronger would be a success message for work that has not happened yet.
       * `GET /api/sites/:id/domain` reports what the platform actually says.
       */
      platformRegistration: result.verified
        ? isPlatformConfigured()
          ? ("queued" as const)
          : ("configuration_required" as const)
        : ("not_applicable" as const),
    };
  },
});

export const disconnectCustomDomain = defineAction({
  id: "domains.disconnect",
  description:
    "Remove a custom domain from a storefront. The storefront stays reachable on its Markii " +
    "subdomain; every link and bookmark on the custom domain stops working.",
  input: z.object({ siteId: z.number().int().positive() }).strict(),
  permission: "cms.write",
  /**
   * High: this is a publishing change with no error to warn anyone. Traffic to
   * the domain simply stops arriving, and every inbound link, search result, and
   * agent citation pointing at it breaks at once.
   */
  riskTier: "high",
  undoable: false,
  async run(input, ctx) {
    const site = await ownedSite(ctx, input.siteId);
    if (!site.customDomain) {
      throw badRequest("No custom domain is connected to this storefront.");
    }

    if (ctx.dryRun) {
      return {
        siteId: site.id,
        domain: site.customDomain,
        wouldStopServing: site.domainStatus === "verified",
      };
    }

    const removed = site.customDomain;
    const wasVerified = site.domainStatus === "verified";
    const row = await disconnectDomain(site, ctx.db);
    ctx.recordDiff({
      entity: "site",
      entityId: String(site.id),
      path: "customDomain",
      before: site.customDomain,
      after: null,
    });
    ctx.effect("invalidate custom-domain cache", async () => {
      invalidateCustomDomain(removed);
    });

    /**
     * Detach from the platform too, or the hostname stays bound to Markii's
     * Vercel project — consuming the plan's domain allowance and, worse,
     * blocking the merchant from attaching it anywhere else, including a
     * competitor. Only ever registered if it was verified, so only unregistered
     * in that case.
     */
    if (wasVerified && removed) {
      ctx.effect("detach domain from the hosting platform", async () => {
        const platform = await unregisterDomain(removed);
        if (!platform.ok) {
          console.error(`domain detach failed for ${removed}: ${platform.message}`);
        }
      });
    }

    return {
      siteId: row.id,
      domain: site.customDomain,
      removed: true,
      /** True when this was actually serving traffic — the case worth confirming. */
      stoppedServing: site.domainStatus === "verified",
    };
  },
});
