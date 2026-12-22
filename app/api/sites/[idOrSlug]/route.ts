import { eq, ne, and } from "drizzle-orm";
import { after, NextResponse } from "next/server";
import { conflict } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { assertGrowthAllowed } from "@/lib/billing/standing-guard";
import { endRenewals } from "@/lib/commerce/membership-renewals";
import { syncMembershipCollection } from "@/lib/commerce/membership-holds";
import { db, sites } from "@/lib/db";
import { invalidateCustomDomain } from "@/lib/domains";
import {
  attachTenantHost,
  detachTenantHost,
  unregisterDomain,
} from "@/lib/domains/platform";
import { resolveSite, serializeSite } from "@/lib/queries";
import { assertNoRedirectedSiteFields, siteUpdateSchema } from "@/lib/validation";

export const GET = orgHandler(async (_req, { params, orgId }) => {
  const { idOrSlug } = await params;
  const site = await resolveSite(idOrSlug, orgId);
  return NextResponse.json(await serializeSite(site));
});

export const PATCH = orgHandler(
  async (req, { params, orgId }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    const body = await req.json();
    // Refused by name, not stripped — see SITE_FIELDS_ELSEWHERE.
    assertNoRedirectedSiteFields(body);
    const input = siteUpdateSchema.parse(body);

    /**
     * Going live is the growth rung of the dunning ladder (D10, day 7): a
     * merchant whose renewal is failing can keep editing a live store, but not
     * publish a new one on the plan they have stopped paying for.
     */
    if (input.status === "live" && site.status !== "live") {
      await assertGrowthAllowed(orgId, "publishing a storefront");
    }

    if (input.slug && input.slug !== site.slug) {
      const [taken] = await db
        .select({ id: sites.id })
        .from(sites)
        .where(and(eq(sites.slug, input.slug), ne(sites.id, site.id)))
        .limit(1);
      if (taken) throw conflict(`site slug "${input.slug}" is already taken`);
    }

    // The column is replaced whole, so a client that sends only the rails must
    // not switch agent checkout back on for a merchant who refused it (D57).
    if (input.paymentProviders && input.paymentProviders.agentCheckout === undefined) {
      const { agentCheckout } = site.paymentProviders;
      if (agentCheckout !== undefined) input.paymentProviders.agentCheckout = agentCheckout;
    }

    const [row] = await db
      .update(sites)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(sites.id, site.id))
      .returning();

    /**
     * A slug **is** the storefront's address, so renaming one moves the host it
     * answers on. The old `{slug}.{ROOT_DOMAIN}` has to be released and the new
     * one attached, or the store becomes unreachable at its new name while the
     * old name keeps a project domain slot forever — the same orphan the custom
     * domain paths had.
     *
     * Also covers a storefront going live through this route rather than
     * `/deploy`, which is a second real entry point to the same state.
     *
     * Failures are logged, not thrown: the rename itself committed, and turning
     * a successful write into an error would be worse than a hostname that a
     * re-deploy can reattach.
     */
    const slugChanged = row.slug !== site.slug;
    const wentLive = row.status === "live" && site.status !== "live";

    if (slugChanged) {
      const detached = await detachTenantHost(site.slug);
      if (!detached.ok) {
        console.error(`tenant host detach failed for old slug ${site.slug}: ${detached.message}`);
      }
    }
    if (row.status === "live" && (slugChanged || wentLive)) {
      const attached = await attachTenantHost(row.slug);
      if (!attached.ok) {
        console.error(`tenant host attach failed for ${row.slug}: ${attached.message}`);
      }
    }

    /**
     * **Pausing a store stops its members being billed; un-pausing starts them
     * again.** A merchant who pauses is not trading, and charging their members
     * for access to a dark storefront would be taking money for nothing.
     *
     * Only when `status` actually moved across the paused line — every other
     * edit here (a rename, a theme change) leaves billing exactly as it was, and
     * walking every member's Stripe subscription on those would spend hundreds
     * of calls to change nothing.
     *
     * Failures are logged rather than thrown, like the host attach above: the
     * status change itself committed, and turning a successful write into an
     * error would leave the merchant unsure whether their store paused at all.
     */
    const pausedChanged = (row.status === "paused") !== (site.status === "paused");
    if (pausedChanged) {
      /**
       * Deferred for the same reason as the webhook's copy: this is one Stripe
       * round trip per member, and a merchant clicking "pause" on a store with
       * hundreds of them should not sit watching a spinner for it. The status
       * change itself has already committed, which is what they asked for.
       */
      after(async () => {
        try {
          const sync = await syncMembershipCollection(orgId);
          if (sync.failed > 0 || sync.truncated) {
            console.error(
              `membership collection sync after ${site.status} -> ${row.status} on ${row.slug}: ` +
                `${sync.failed} failed${sync.truncated ? `, TRUNCATED at ${sync.considered}` : ""}` +
                (sync.problems.length ? ` — ${sync.problems.join("; ")}` : ""),
            );
          }
        } catch (e) {
          console.error(
            `membership collection sync threw for ${row.slug}: ${e instanceof Error ? e.message : e}`,
          );
        }
      });
    }

    return NextResponse.json(await serializeSite(row));
  },
  /**
   * Matches `POST /api/sites`, which has always required this. Editing a
   * storefront — whether it takes payments at all — is the same authority as
   * creating one, and this route carried **no** permission until 2026-08-11, so
   * every role including `viewer` could do it.
   *
   * The custom domain is no longer among the fields it can write: it needs proof
   * of ownership, which a field assignment cannot express (`domains.*`, §2).
   */
  { permission: "cms.write" },
);

export const DELETE = orgHandler(
  async (_req, { params, orgId }) => {
    const { idOrSlug } = await params;
    const site = await resolveSite(idOrSlug, orgId);
    /**
     * Customers and their memberships cascade too, so recurring ones are ended
     * at Stripe first. Refuses, leaving the store alone, if Stripe cannot confirm.
     */
    await endRenewals(orgId, { siteId: site.id });
    // categories/products/traffic cascade; orders keep a nulled site reference
    await db.delete(sites).where(eq(sites.id, site.id));
    invalidateCustomDomain(site.customDomain);

    /**
     * Deleting the storefront must release its domain from the hosting platform
     * too (§2 step two). The row that named the hostname is gone, so nothing
     * after this point could ever know to detach it — the domain would stay
     * bound to Markii's Vercel project forever, consuming its allowance and
     * blocking the merchant from attaching that hostname anywhere else.
     *
     * After the delete, not before: detaching a domain for a storefront that
     * then failed to delete would take a live store offline. Only verified
     * domains are ever registered, so only those are detached, and a failure is
     * logged rather than thrown — the deletion itself already succeeded and
     * reporting it as failed would be worse than a stranded domain.
     */
    if (site.domainStatus === "verified" && site.customDomain) {
      const platform = await unregisterDomain(site.customDomain);
      if (!platform.ok) {
        console.error(
          `domain detach failed for deleted site ${site.id} (${site.customDomain}): ${platform.message}`,
        );
      }
    }

    /**
     * The storefront's own `{slug}.{ROOT_DOMAIN}` goes the same way, and for the
     * same reason: the row naming it is gone, so nothing afterwards could
     * release it. Unlike a custom domain this one is only ever Markii's own
     * namespace, but it still occupies a project domain slot indefinitely.
     */
    const tenant = await detachTenantHost(site.slug);
    if (!tenant.ok) {
      console.error(`tenant host detach failed for deleted site ${site.slug}: ${tenant.message}`);
    }

    return NextResponse.json({ deleted: true, id: site.id });
  },
  /** Deleting a storefront cascades its catalog. Read-only roles could do this. */
  { permission: "cms.write" },
);
