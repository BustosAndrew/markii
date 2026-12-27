import { z } from "zod";
import { eq } from "drizzle-orm";
import { ApiError, badRequest, conflict, notFound } from "../../api";
import { organizations } from "../../db";
import {
  getIntegration,
  integrationStatus,
  upsertIntegration,
  PAYMENT_RAILS,
  type PaymentRail,
} from "../../integrations";
import {
  disconnectedConfig,
  forgetAccountObjects,
  withAccountState,
  withActiveAccount,
} from "../../payments/accounts";
import { fetchAccount } from "../../payments/connect";
import { createManagedAccount, createManagedSession } from "../../payments/managed";
import { renewingOutsideManaged } from "../../payments/account-alerts";
import { endRenewals } from "../../commerce/membership-renewals";
import { matchedPublishableKey } from "../../stripe-mode";
import { defineAction } from "../registry";
import { X402_ON_HOLD_MESSAGE, x402Available } from "../../x402-hold";

/**
 * Payment rails — **where a merchant's money is paid** (§8, §18.4).
 *
 * Split out from `integrations.*` on 2026-08-08. They shared a route and an
 * action until then, which meant one permission and one risk tier had to cover
 * both the x402 wallet address and a Google product feed. Sizing those rules for
 * the wallet — `billing.write`, `high`, step-up — was correct for the money and
 * absurd for the feed: a `catalog_manager` could no longer reconnect Merchant
 * Center, and doing so demanded a fresh MFA challenge.
 *
 * The registry's `permission` is static per action, and that is the right design
 * — it means an action has exactly one authority level, so a genuine difference
 * in stakes has to become a genuine second action rather than a conditional
 * nobody can audit.
 *
 * **What makes this class different:** changing the wallet address redirects
 * revenue to whoever set it, and turning a rail off stops money arriving at all.
 * Neither is recoverable by editing a row back afterwards — the payments have
 * already gone somewhere.
 */

const railSchema = z.enum(PAYMENT_RAILS);

/** Only x402 is configured by supplying anything; Stripe arrives through OAuth. */
const railConfigSchemas: Record<PaymentRail, z.ZodType<Record<string, string>>> = {
  x402: z
    .object({
      walletAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "not a valid EVM address"),
    })
    .strict(),
  stripe: z.object({}).strict(),
};

export const connectRail = defineAction({
  id: "payments.connectRail",
  orgWide: true,
  description:
    "Set or update where a store's payments are received. x402 is not available yet, so this refuses for " +
    "now; it sets the wallet address x402 revenue is paid to. Stripe is not configured here — the merchant connects their own account or sets up Markii Payments, and Markii " +
    "never accepts a merchant's secret key.",
  input: z
    .object({
      rail: railSchema,
      config: z.record(z.string(), z.string()),
    })
    .strict(),
  /**
   * **`billing.write` — owner and administrator only.** Deliberately not
   * `catalog.write` and not `cms.write`: `developer` holds the latter and its
   * role comment already says "no authority over money", which is exactly the
   * line this respects.
   */
  permission: "billing.write",
  /** Changing where revenue is paid. Nothing in this codebase outranks it. */
  riskTier: "high",
  requiresStepUp: true,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;

    if (input.rail === "stripe") {
      throw badRequest(
        "Stripe is not connected by supplying a key, and Markii never stores a merchant secret key. " +
          "Connect your own Stripe account, or set up Markii Payments, from the Payments settings.",
      );
    }

    if (!x402Available()) throw conflict(X402_ON_HOLD_MESSAGE);

    const config = railConfigSchemas[input.rail].parse(input.config);
    const existing = await getIntegration(orgId, input.rail, ctx.db);

    /**
     * The diff anyone investigating a redirected payout looks for first: the old
     * and new destination, with an actor and a timestamp on the invocation.
     */
    ctx.recordDiff({
      entity: "paymentRail",
      entityId: `${orgId}:${input.rail}`,
      path: "walletAddress",
      before: existing?.config.walletAddress ?? null,
      after: config.walletAddress,
    });

    const row = await upsertIntegration(
      orgId,
      input.rail,
      "connected",
      { ...existing?.config, ...config },
      null,
      ctx.db,
    );
    return integrationStatus(input.rail, row);
  },
});

export const disconnectRail = defineAction({
  id: "payments.disconnectRail",
  orgWide: true,
  description:
    "Stop accepting payments on a rail. For x402 this removes the wallet revenue is paid to, so " +
    "the store can no longer take payment that way. For stripe, members whose membership renews go on being " +
    "charged on the merchant's own Stripe account unless renewals is \"end\", which stops them for good: each " +
    "keeps access until the date already paid for, and would have to join again. A dry run says how many there are.",
  input: z
    .object({
      rail: railSchema,
      renewals: z
        .enum(["keep", "end"])
        .default("keep")
        .describe("What happens to memberships that renew on the merchant's own Stripe account."),
    })
    .strict(),
  permission: "billing.write",
  /** Turning a rail off stops money arriving — the same decision reversed. */
  riskTier: "high",
  requiresStepUp: true,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;

    const existing = await getIntegration(orgId, input.rail, ctx.db);
    ctx.recordDiff({
      entity: "paymentRail",
      entityId: `${orgId}:${input.rail}`,
      path: "status",
      before: existing?.status ?? null,
      after: "not_connected",
    });

    /**
     * Said, and ended only when asked (D138). Before this a merchant could
     * disconnect without learning that members were still being charged. The
     * ones on the account Markii opened are untouched: that access stays.
     */
    const managedId = existing?.config.managedAccountId ?? null;
    const renewingMembers = input.rail === "stripe" ? await renewingOutsideManaged(orgId, managedId, ctx.db) : 0;
    const { renewalsEnded } =
      renewingMembers > 0 && input.renewals === "end"
        ? await endRenewals(orgId, { everyStoreExceptAccount: managedId }, ctx)
        : { renewalsEnded: 0 };
    if (renewingMembers > 0) {
      ctx.recordDiff({
        entity: "paymentRail",
        entityId: `${orgId}:stripe`,
        path: "renewingMembers",
        before: renewingMembers,
        after: renewingMembers - renewalsEnded,
      });
    }

    /**
     * Config is cleared rather than kept. A disconnected rail still holding a
     * wallet address would quietly resume paying an old destination if it were
     * ever reconnected without a new one being supplied.
     *
     * **The account Markii opened is the exception** (D56): it is remembered, not
     * used. It may still hold the merchant's balance, and forgetting it would
     * strand that money and open a second account next time.
     */
    const row = await upsertIntegration(
      orgId,
      input.rail,
      "not_connected",
      disconnectedConfig(existing?.config),
      null,
      ctx.db,
    );
    return { ...integrationStatus(input.rail, row), renewingMembers: renewingMembers - renewalsEnded, renewalsEnded };
  },
});

/** Refuses early rather than opening an account whose screens cannot mount. */
function requireMarkiiPayments(): string {
  const key = matchedPublishableKey();
  if (key) return key;
  throw new ApiError(
    "CONFIGURATION_REQUIRED",
    503,
    "Markii Payments is not configured on this deployment.",
    { resolution: "Contact your Markii admin." },
  );
}

/**
 * Markii Payments (D56) — the Stripe account Markii opens for a merchant who
 * does not want to bring one. Terms and reasoning in `lib/payments/managed.ts`.
 *
 * **Never moves a store that is already connected.** A merchant taking cards on
 * their own account would otherwise lose checkout for as long as Stripe takes to
 * verify the new one, so they switch deliberately with
 * `payments.useManagedAccount` once it can take payments.
 *
 * Calling it again opens nothing new; it re-reads the account from Stripe.
 */
export const openManagedAccount = defineAction({
  id: "payments.openManagedAccount",
  orgWide: true,
  description:
    "Open a Stripe account for a merchant who does not have one (Markii Payments), or re-read the " +
    "one already opened. The money is still the merchant's: Stripe charges its own fee, and Markii's " +
    "fee applies only above the plan's sales threshold, as with any account. It cannot take payments until the merchant finishes Stripe's verification. If " +
    "the store already uses another Stripe account, that one stays in use.",
  input: z
    .object({
      country: z
        .string()
        .regex(/^[A-Z]{2}$/, "must be a two-letter country code")
        .describe("Where the business is based. Stripe cannot change it after verification starts."),
    })
    .strict(),
  permission: "billing.write",
  riskTier: "high",
  requiresStepUp: true,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;
    requireMarkiiPayments();

    const [org] = await ctx.db
      .select({ name: organizations.name, email: organizations.billingEmail })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw notFound("Organization");

    const existing = await getIntegration(orgId, "stripe", ctx.db);
    const config = existing?.config ?? {};
    const openedId = config.managedAccountId;

    let account = openedId ? await fetchAccount(openedId) : null;
    if (openedId && !account) {
      // Opening a replacement here could strand a balance in the first one.
      throw new ApiError("UPSTREAM_ERROR", 502, "Stripe could not be reached to check your account. Try again.");
    }
    // A wrong country can be corrected only until the form is submitted.
    const reopen = account && !account.detailsSubmitted && account.country !== input.country;

    if (!account || reopen) {
      ctx.recordDiff({
        entity: "paymentRail",
        entityId: `${orgId}:stripe`,
        path: "managedAccountCountry",
        before: config.managedCountry ?? null,
        after: input.country,
      });
      // Nothing may leave the process on a dry run (§22).
      if (ctx.dryRun) return integrationStatus("stripe", existing);
      const created = await createManagedAccount({
        orgId,
        country: input.country,
        email: org.email,
        businessName: org.name,
      });
      if (!created.ok) throw conflict(`Stripe could not open the account: ${created.reason}`);
      account = created.account;
    }

    const opened = {
      ...config,
      managedAccountId: account.accountId,
      managedCountry: account.country ?? input.country,
    };
    const inUse = existing?.status === "connected" && config.accountId;
    const becomesActive = !inUse || (reopen && config.accountId === openedId);
    if (becomesActive) await forgetAccountObjects(ctx.db, orgId);
    const next = becomesActive
      ? withActiveAccount(opened, account)
      : withAccountState({ status: existing!.status, config: opened, message: existing!.message }, account)!;

    if (next.config.accountId !== config.accountId) {
      ctx.recordDiff({
        entity: "paymentRail",
        entityId: `${orgId}:stripe`,
        path: "accountId",
        before: config.accountId ?? null,
        after: next.config.accountId,
      });
    }
    const row = await upsertIntegration(orgId, "stripe", next.status, next.config, next.message, ctx.db);
    return integrationStatus("stripe", row);
  },
});

export const useManagedAccount = defineAction({
  id: "payments.useManagedAccount",
  orgWide: true,
  description:
    "Switch card payments to the Stripe account Markii opened for this merchant. New payments go " +
    "there; earlier orders are still refunded, and existing memberships still renew, on the account " +
    "they were paid on. Refused until Stripe has enabled charges on it.",
  input: z.object({}).strict(),
  permission: "billing.write",
  riskTier: "high",
  requiresStepUp: true,
  async run(_input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const orgId = ctx.actor.orgId;

    const existing = await getIntegration(orgId, "stripe", ctx.db);
    const openedId = existing?.config.managedAccountId;
    if (!existing || !openedId) throw conflict("Markii Payments has not been set up yet.");
    if (existing.status === "connected" && existing.config.accountId === openedId) {
      return integrationStatus("stripe", existing);
    }

    /** Asked of Stripe now: a stale "enabled" would swap a working checkout for a dead one. */
    const account = await fetchAccount(openedId);
    if (!account) {
      throw new ApiError("UPSTREAM_ERROR", 502, "Stripe could not be reached to check your account. Try again.");
    }
    if (!account.chargesEnabled) {
      throw new ApiError(
        "CONFLICT",
        409,
        "Stripe has not finished verifying this account, so it cannot take payments yet.",
        { requirementsDue: account.requirementsDue },
      );
    }

    ctx.recordDiff({
      entity: "paymentRail",
      entityId: `${orgId}:stripe`,
      path: "accountId",
      before: existing.config.accountId ?? null,
      after: openedId,
    });
    await forgetAccountObjects(ctx.db, orgId);
    const next = withActiveAccount(existing.config, account);
    const row = await upsertIntegration(orgId, "stripe", next.status, next.config, next.message, ctx.db);
    return integrationStatus("stripe", row);
  },
});

/**
 * Opens Stripe's embedded screens on the account Markii opened.
 *
 * **`high` with step-up although it changes nothing here**: the screens it
 * unlocks can change the bank account payouts go to, which is the same decision
 * as the x402 wallet address.
 */
export const openManagedSession = defineAction({
  id: "payments.openManagedSession",
  orgWide: true,
  description:
    "Open Stripe's own screens for the account Markii opened: verification, bank details, payouts, " +
    "disputes and tax registrations. Returns a short-lived secret for the dashboard to mount them.",
  input: z.object({}).strict(),
  permission: "billing.write",
  riskTier: "high",
  requiresStepUp: true,
  /** Their balance and their dispute deadlines, whatever they owe Markii. */
  openOnBillingHold: true,
  /** The audit row stores results, and this one is a credential. */
  redactResult: () => ({ clientSecret: "[redacted]" }),
  async run(_input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Organization");
    const publishableKey = requireMarkiiPayments();
    const existing = await getIntegration(ctx.actor.orgId, "stripe", ctx.db);
    const accountId = existing?.config.managedAccountId;
    if (!accountId) throw conflict("Markii Payments has not been set up yet.");
    if (ctx.dryRun) return { clientSecret: null, publishableKey };

    const session = await createManagedSession(accountId);
    if (!session.ok) throw conflict(`Stripe could not open your account: ${session.reason}`);
    return { clientSecret: session.clientSecret, publishableKey };
  },
});
