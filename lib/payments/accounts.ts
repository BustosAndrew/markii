import { eq, inArray } from "drizzle-orm";
import { carts, customers, db, sites, type Integration } from "../db";
import { getIntegration } from "../integrations";
import type { ConnectAccount } from "./connect";

/**
 * Which Stripe account — the org's current one, the one Markii opened for it,
 * or the one a past payment was taken on (D56).
 *
 * An org can hold **two** accounts over its life: its own, connected through
 * OAuth, and one Markii opened. Exactly one is *active* (`config.accountId`) and
 * takes new payments. The Markii-opened one is also remembered under
 * `managedAccountId` for good, because it may still hold the merchant's balance
 * after they disconnect or move to their own.
 */

type Connection = Pick<Integration, "status" | "config"> | null;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The account a **past** payment lives on.
 *
 * A charge, its refund, its tax record and its subscription exist on one Stripe
 * account and nowhere else. Asking "what is connected now?" was right only while
 * an org could never change accounts. `recorded` is what the row stored; null is
 * a row written before it was stored, where the connected account is the best
 * answer there is.
 *
 * Null means Markii has no access. An account Markii opened stays reachable
 * after a disconnect — it is still on the platform, and a shopper is still owed
 * their refund.
 */
export function accountForPayment(connection: Connection, recorded: string | null): string | null {
  if (recorded && recorded === connection?.config.managedAccountId) return recorded;
  if (connection?.status !== "connected") return null;
  return recorded ?? connection.config.accountId ?? null;
}

/**
 * The account to ask when a **renewal is being stopped** (D138): the one it runs on,
 * even after the merchant disconnected it in Markii. That leaves Markii's access at
 * Stripe in place, and nobody should be charged for something they cannot stop. If
 * the access was removed at Stripe, Stripe says so. Never use this to charge.
 */
export function accountToStop(connection: Connection, recorded: string | null): string | null {
  return accountForPayment(connection, recorded) ?? recorded;
}

export async function paymentAccount(orgId: string, recorded: string | null): Promise<string | null> {
  return accountForPayment(await getIntegration(orgId, "stripe"), recorded);
}

const NOT_ENABLED =
  "Stripe has not enabled charges on this account yet — card checkout stays off until it does.";

type Row = { status: Integration["status"]; config: Record<string, string>; message: string | null };

/**
 * Folds what Stripe says about an account into the integration row.
 *
 * Both accounts report through the same webhook, so the one thing this must
 * never do is let news about the *inactive* account change whether the store can
 * take cards. Returns null when the account is not one of this org's.
 */
export function withAccountState(row: Row, account: ConnectAccount): Row | null {
  const managed = account.accountId === row.config.managedAccountId;
  const active = account.accountId === row.config.accountId;
  if (!managed && !active) return null;

  const due = account.requirementsDue.join(",");
  const config = { ...row.config };
  if (managed) {
    config.managedChargesEnabled = String(account.chargesEnabled);
    config.managedPayoutsEnabled = String(account.payoutsEnabled);
    config.managedRequirementsDue = due;
  }
  /** Late news about an account since disconnected in Stripe must not connect it again. */
  if (!active || row.status === "not_connected") return { ...row, config };

  config.chargesEnabled = String(account.chargesEnabled);
  config.payoutsEnabled = String(account.payoutsEnabled);
  config.requirementsDue = due;
  return { status: "connected", config, message: account.chargesEnabled ? null : NOT_ENABLED };
}

/** Makes `account` the one new payments are taken on. The managed id survives. */
export function withActiveAccount(
  config: Record<string, string>,
  account: ConnectAccount,
  now: Date = new Date(),
): Row {
  /** What the last account was doing says nothing about this one (`cardPaymentsChange`). */
  const kept = { ...config };
  delete kept.chargesEnabled;
  delete kept.chargesOffSince;
  const next = withAccountState(
    {
      status: "connected",
      config: { ...kept, accountId: account.accountId, connectedAt: now.toISOString() },
      message: null,
    },
    account,
  );
  if (!next) throw new Error("unreachable: the account was just made active");
  return next;
}

/** What is left after a disconnect: nothing but the account Markii opened. */
export function disconnectedConfig(config: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(config ?? {}).filter(([key]) => key.startsWith("managed")),
  );
}

/**
 * Forgets the Stripe ids that only exist on the account being left.
 *
 * A shopper's Customer is an object on one account. Kept after a move, the next
 * membership checkout would name one the new account has never heard of and fail
 * on the shopper. A membership's Price needs nothing here: it is looked up on the
 * account being charged (`recurringPrice`). Existing
 * memberships are untouched: they renew on the old account, which their own row
 * records. The cart's cached tax goes too — a calculation made on one account
 * cannot become a tax record on another.
 */
export async function forgetAccountObjects(tx: Tx | typeof db, orgId: string): Promise<void> {
  const ownSiteIds = tx.select({ id: sites.id }).from(sites).where(eq(sites.orgId, orgId));
  await tx
    .update(customers)
    .set({ stripeCustomerId: null })
    .where(inArray(customers.siteId, ownSiteIds));
  await tx
    .update(carts)
    .set({ taxCalculationId: null, taxCalculationFingerprint: null, taxCalculationResult: null })
    .where(inArray(carts.siteId, ownSiteIds));
}
