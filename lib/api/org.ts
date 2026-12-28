import { dryRunAction, invokeAction } from "./actions";
import type { AccountStanding, BillingAddress } from "./billing";
import { apiDelete, apiGet, apiPatch, apiPost } from "./client";
import { callWhenLive } from "./planned";

const ORG_SECTION = "API §16";

/**
 * §16 is landing in pieces. `GET /api/me`, the org profile, staff management,
 * scoped tokens, org switching **and MFA** are live — MFA shipped with D40
 * (`/api/auth/mfa/{enroll,challenge,recover}`), and this comment went on calling
 * it unbuilt for weeks afterwards. That is the one-directional staleness
 * `CLAUDE.md` warns about: work lands and the note does not move, so a "not
 * built" claim here is worth checking before it is believed.
 *
 * **The audit log is live as of 2026-09-06** — `GET /api/org/audit`, a read over
 * the same `action_invocations` rows `/api/actions/invocations` serves. It
 * waited on there being anything to audit, which the Phase C actions settled.
 *
 * **Sessions landed 2026-09-07** — `GET /api/org/sessions` and
 * `DELETE /api/org/sessions/:id`, the last of §16. They are **the caller's own
 * browser sessions**, not the org's: staff offboarding is already answered by
 * `PATCH`/`DELETE /api/org/staff/:id`, and what nothing answered was "which
 * devices am I signed in on". Both are cookie-only and answer `401` to an API
 * token, exactly as `GET /api/me` does.
 *
 * With that, every §16 constant here is `true` and none is left guarding a
 * route that exists.
 */
const ME_API_LIVE = true;
const ORG_API_LIVE = true;
const STAFF_API_LIVE = true;
const ORG_AUDIT_API_LIVE = true;
const ORG_SESSIONS_API_LIVE = true;
const ORG_TOKENS_API_LIVE = true;

export type StaffRole =
  | "owner"
  | "administrator"
  | "catalog_manager"
  | "commerce_manager"
  | "analyst"
  | "developer"
  | "viewer";

export const ROLE_LABEL: Record<StaffRole, string> = {
  owner: "Owner",
  administrator: "Administrator",
  catalog_manager: "Catalog manager",
  commerce_manager: "Commerce manager",
  analyst: "Analyst",
  developer: "Developer",
  viewer: "Viewer",
};

/** `org.audit` resolves only for these two roles — gate the nav on this. */
export function canReadOrgAudit(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator";
}

/** `org.write` / `billing.write` — owner and administrator only. */
export function canWriteOrg(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator";
}

export function canWriteBilling(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator";
}

/**
 * `org.staff` — owner and administrator. **Not paired with an account hold on
 * purpose**: the server keeps staff and token changes open through every hold,
 * so a merchant can always cut off a departing employee.
 */
export function canManageStaff(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator";
}

/** `cms.write` — owner, administrator, and developer. Gates editing a site's design (D51). */
export function canWriteCms(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator" || role === "developer";
}

/** `cms.scripts` — owner, administrator, and developer. Gates the storefront's custom scripts (D51 M6). */
export function canWriteScripts(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator" || role === "developer";
}

/** `tokens.manage` — owner, administrator, and developer. Gates API tokens and storefront keys (D53). */
export function canManageTokens(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator" || role === "developer";
}

/**
 * `store.export` — owner and administrator only (D53). The whole store,
 * customers' personal data included, in one file; hide the button for anyone else.
 */
export function canExportStore(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator";
}

/** `catalog.write` — owner, administrator, and catalog manager. */
export function canWriteCatalog(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator" || role === "catalog_manager";
}

/** `commerce.write` — owner, administrator, and commerce manager. Form submissions and the blocklist. */
export function canWriteCommerce(role: StaffRole | null | undefined): boolean {
  return role === "owner" || role === "administrator" || role === "commerce_manager";
}

/** A billing hold blocks ordinary edits, but not opening an existing Stripe account. */
export function billingHoldsWrites(standing: AccountStanding): boolean {
  return standing.state === "expired" ||
    (standing.state === "past_due" && standing.dunning.holds.writes);
}

/** What closing the account affects (D70). Mirrors `lib/actions/definitions/org.ts`. */
export type AccountClosureImpact = {
  stores: number;
  products: number;
  customers: number;
  orders: number;
  renewingMemberships: number;
  /** ISO. When the paid plan runs out, or null without one. */
  planEndsAt: string | null;
  /** Markii opened their Stripe account, so its balance has to be paid out first. */
  managedPayments: boolean;
};

/** Counts what closing the account affects, changing nothing (a dry run of `org.close`). */
export async function accountClosureImpact(init?: RequestInit): Promise<AccountClosureImpact> {
  const outcome = await dryRunAction<{ impact: AccountClosureImpact }>("org.close", {}, init);
  return outcome.result!.impact;
}

/**
 * Closes the whole account (D70): stores offline now, everything deleted at
 * `eraseAt`. Owner only, and it asks for a fresh second factor.
 */
export async function closeAccount(init?: RequestInit): Promise<{ eraseAt: string }> {
  return (await invokeAction<{ eraseAt: string }>("org.close", {}, init)).result!;
}

/** Undoes `closeAccount` until its `eraseAt`. A paid plan still ends at `planEndsAt` unless kept in Billing. */
export async function reopenAccount(init?: RequestInit): Promise<{ standing: AccountStanding; planEndsAt: string | null }> {
  return (await invokeAction<{ standing: AccountStanding; planEndsAt: string | null }>("org.reopen", {}, init)).result!;
}

/**
 * Makes an active member the account's owner; the caller becomes an administrator.
 * Only the owner may, whatever anyone's role. Expect `403 MFA_REQUIRED`, which the
 * step-up modal handles. Read `getMe()` again after: the caller's role has changed.
 */
export async function transferOwnership(
  memberId: string,
  init?: RequestInit,
): Promise<{ owner: StaffMember; previousOwner: StaffMember }> {
  return (await invokeAction<{ owner: StaffMember; previousOwner: StaffMember }>("org.transferOwnership", { memberId }, init)).result!;
}

type Caller = Pick<MeResponse, "role" | "standing">;

/** False while the account is suspended, closed or on a billing hold that covers writes, whatever the role. */
export function accountTakesWrites(me: Pick<Caller, "standing">): boolean {
  return me.standing.state !== "suspended" && me.standing.state !== "closed" && !billingHoldsWrites(me.standing);
}

export function canEditCommerce(me: Caller | null): boolean {
  return !!me && canWriteCommerce(me.role) && accountTakesWrites(me);
}

/** Replying to a dispute stays open while Markii's own bill is unpaid: the bank's deadline does not wait (D165). */
export function canReplyToDisputes(me: Caller | null): boolean {
  return !!me && canWriteCommerce(me.role) && me.standing.state !== "suspended";
}

/** Products, variants, stock, categories, collections and the files merchants sell. */
export function canEditCatalog(me: Caller | null): boolean {
  return !!me && canWriteCatalog(me.role) && accountTakesWrites(me);
}

/** A storefront's settings, theme, status and custom domain. */
export function canEditSites(me: Caller | null): boolean {
  return !!me && canWriteCms(me.role) && accountTakesWrites(me);
}

/** The org's own settings, sending domains included. Pair with `orgWideBlock` where every store is affected. */
export function canEditOrg(me: Caller | null): boolean {
  return !!me && canWriteOrg(me.role) && accountTakesWrites(me);
}

/** A new store is a site edit that also needs reach over every store (D52). */
export function canCreateSite(me: (Caller & Pick<MeResponse, "storeIds">) | null): boolean {
  return canEditSites(me) && reachesAllStores(me?.storeIds);
}

/**
 * Org-wide writes (D52): billing, payouts, integrations, sending domains, the
 * org profile, a new store. `storeIds === "all"` is the only reach that may.
 */
export function reachesAllStores(storeIds: number[] | "all" | null | undefined): boolean {
  return storeIds === "all";
}

/** Roles a caller may grant — never `owner`, never a role with permissions they lack. */
export const ASSIGNABLE_STAFF_ROLES: StaffRole[] = [
  "administrator",
  "catalog_manager",
  "commerce_manager",
  "analyst",
  "developer",
  "viewer",
];

/**
 * Mirrors `lib/auth/permissions.ts` for grant UIs. Keep in step: a role listed
 * here for a holder must be one `roleWithin` would accept.
 */
const GRANTABLE_FROM: Record<StaffRole, readonly StaffRole[]> = {
  owner: ASSIGNABLE_STAFF_ROLES,
  administrator: ASSIGNABLE_STAFF_ROLES,
  developer: ["developer", "analyst", "viewer"],
  catalog_manager: ["catalog_manager", "analyst", "viewer"],
  commerce_manager: ["commerce_manager", "analyst", "viewer"],
  analyst: ["analyst", "viewer"],
  // Analyst and viewer hold the same permissions, so each may grant the other.
  // Pinned against the server's rule by `lib/api/org.test.ts`.
  viewer: ["analyst", "viewer"],
};

export function grantableRoles(holder: StaffRole): StaffRole[] {
  return [...GRANTABLE_FROM[holder]];
}

/** Whether `requested` reaches no store that `reach` does not. */
export function storesWithinReach(
  requested: number[] | "all",
  reach: number[] | "all",
): boolean {
  if (reach === "all") return true;
  if (requested === "all") return false;
  const allowed = new Set(reach);
  return requested.every((id) => allowed.has(id));
}

export const ORG_WIDE_REACH_COPY =
  "This applies to every store. Ask someone with access to all stores to change it.";

/** For a control the role already allows, where only the hold is in the way. */
export const ACCOUNT_HOLD_COPY = "This is unavailable while account writes are on hold.";

export const EDITING_BLOCKED_COPY =
  "Editing this is unavailable for your role or while account writes are on hold.";

/**
 * Why the caller cannot make an org-wide change, or null when they can. The two
 * causes need different people, so a screen shows the one that applies.
 */
export function orgWideBlock(
  canEdit: boolean,
  storeIds: number[] | "all" | null | undefined,
): string | null {
  if (!canEdit) return EDITING_BLOCKED_COPY;
  return reachesAllStores(storeIds) ? null : ORG_WIDE_REACH_COPY;
}

export type Organization = {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  billingEmail: string;
  currency: string;
  country: string;
  /**
   * Where Markii invoices the org (G3). Null until set — through
   * `updateBillingAddress` in `lib/api/billing.ts`, never `PATCH /api/org`,
   * because the write also goes to Stripe.
   */
  billingAddress: BillingAddress | null;
  planId: string;
  entitlements: {
    storeLimit: number;
    staffSeatLimit: number | null;
    gmvThresholdMinor: number;
    overageRateBps: number;
    addOns: { agentOps: boolean; chargebackAssist: boolean };
    /** The most `Site.abandonedCartDays` may be on this plan (D80). */
    abandonedCartMaxDays: number;
    /** AI use for the whole team each month, in Sonnet tokens (D119). */
    aiSonnetTokensPerMonth: number;
  };
  createdAt: string;
};

export type StaffMember = {
  id: string;
  orgId: string;
  /** Empty until an invitation is accepted. */
  userId: string;
  name: string;
  email: string;
  role: StaffRole;
  storeIds: number[] | "all";
  status: "active" | "invited" | "disabled";
  lastActiveAt: string | null;
};

/**
 * What inviting returns. `sent` is true only when a mail provider accepted it;
 * otherwise show `inviteUrl` so the inviter can pass it on themselves.
 */
export type InvitedMember = StaffMember & {
  inviteUrl: string;
  invitationEmail: { sent: true } | { sent: false; reason: string };
};

export type OrgMembership = {
  id: string;
  name: string;
  slug: string;
  role: StaffRole;
  active: boolean;
};

export type MeResponse = {
  user: {
    id: string;
    name: string | null;
    email: string | null;
  };
  org: Organization;
  role: StaffRole;
  /**
   * Where this person may act (D52). `"all"` is org-wide; a list is those
   * stores only. Hide org-wide writes when this is not `"all"`.
   */
  storeIds: number[] | "all";
  /** Every org this user belongs to — render the switcher from this, no second call. */
  organizations: OrgMembership[];
  entitlements: Organization["entitlements"];
  /**
   * Whether the account may transact at all — carried here, rather than only on
   * `GET /api/billing/subscription`, so the dashboard shell can render the trial
   * banner on every page without a second round trip and without the live Stripe
   * card lookup that endpoint performs.
   *
   * `ungated` means no trial date was recorded (pre-0035 rows) and is good
   * standing; do not render it as a warning.
   */
  standing: AccountStanding;
  /**
   * Whether this person is a platform operator (G12, 2026-09-15) — on the
   * deployment's `PLATFORM_OPERATOR_EMAILS`. Show the `/admin` link when true;
   * it grants nothing by itself, every admin route re-checks.
   */
  operator: boolean;
};

/**
 * `operator` (2026-09-15, G12) is a Markii operator acting on this org —
 * today, suspending or reinstating it. Rendered as "Markii operator"; the
 * merchant's staff list has no row for them, and `actor.name` says so.
 */
export const AUDIT_ACTOR_TYPES = ["user", "agent", "token", "system", "operator"] as const;
export const AUDIT_RISK_TIERS = ["read", "low", "medium", "high"] as const;

export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];
export type AuditRiskTier = (typeof AUDIT_RISK_TIERS)[number];

/** What an action changed, one field at a time, as the action itself recorded it. */
export type AuditChange = {
  entity: string;
  entityId: string;
  path: string;
  before: unknown;
  after: unknown;
};

/**
 * One audited invocation.
 *
 * **This shape was wrong while it was planned**, in the way `CLAUDE.md` warns a
 * stale type is worse than a missing one. It declared a flat
 * `entity`/`before`/`after`, which cannot describe what the log actually holds:
 * a single invocation records a field-level diff that may touch several fields
 * across several entities, so a flat triple would have forced the screen to
 * throw away everything but the first. It also promised `actor.name: string`
 * for an actor whose staff row may since have been deleted.
 */
export type OrgAuditEntry = {
  id: string;
  actor: {
    type: AuditActorType;
    id: string | null;
    /** Null when the staff row or token is gone — render the id, never a guess. */
    name: string | null;
    email: string | null;
  };
  action: string;
  riskTier: AuditRiskTier;
  /** False for a refused attempt. Those are audited too, and are the incident view. */
  ok: boolean;
  error: { code: string | null; message: string | null } | null;
  /** Distinct entities touched, first-seen order. Empty for an action with no diff. */
  entities: { type: string; id: string }[];
  changes: AuditChange[];
  /**
   * **Null is common and correct**, not a loading state: only HTTP callers have
   * an address, so the scheduled sweep and anything invoked from a shell record
   * none. It is a lead during an incident, never proof of identity.
   */
  ip: string | null;
  userAgent: string | null;
  undoable: boolean;
  /** Set when this change was later reversed — `POST /api/actions/:id/undo` (§22). */
  undoneBy: string | null;
  /** Set when this entry *is* the reversal of another. */
  undoOf: string | null;
  occurredAt: string;
};

export type OrgAuditFilters = {
  actorType?: AuditActorType;
  actorId?: string;
  actionId?: string;
  riskTier?: AuditRiskTier;
  ok?: boolean;
  /** ISO date or datetime; a date-only `to` covers the whole day. */
  from?: string;
  to?: string;
  /** The time zone a date-only `from` and `to` are days in. UTC without it. */
  tz?: string;
  page?: number;
  limit?: number;
};

/**
 * One signed-in browser session.
 *
 * `userAgent` was typed `string` before the route existed and is `string | null`
 * now, because a client may send no `User-Agent` header at all — the same reason
 * the audit log's is nullable. A stale non-null type would have made TypeScript
 * promise a value the API can genuinely omit.
 *
 * `lastActiveAt` moves when Supabase refreshes the session, so it tracks use
 * rather than sign-in. `current` marks the session making the request.
 */
export type SessionRecord = {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
};

export type ScopedToken = {
  id: string;
  label: string;
  role: StaffRole;
  /** Leading characters, for telling tokens apart in a list. Not a secret. */
  prefix: string;
  storeIds: number[] | "all";
  /** The `userId` of the member who made it, or null when another token did. */
  createdByUserId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** When it stops working by itself. Null: never (D153). */
  expiresAt: string | null;
  /** It has. Still listed, and refused everywhere. */
  expired: boolean;
};

export type RemovedStaff = {
  deleted: boolean;
  id: string;
  tokensRevoked: TokenSummary[];
  /** Created by them, and still working. */
  tokensStillActive: TokenSummary[];
};
export type TokenSummary = Pick<ScopedToken, "id" | "label" | "role" | "prefix" | "lastUsedAt">;

/**
 * `POST /api/org/tokens` only. `token` is the plaintext and is returned **once** —
 * the server stores only a SHA-256, so it cannot be fetched again. Show it, let
 * the user copy it, and never persist it client-side.
 */
export type CreatedToken = ScopedToken & { token: string; tokenNote: string };

export function getMe(init?: RequestInit) {
  return callWhenLive(ME_API_LIVE, ORG_SECTION, () =>
    apiGet<MeResponse>("/api/me", undefined, init),
  );
}

export function getOrg(init?: RequestInit) {
  return callWhenLive(ORG_API_LIVE, ORG_SECTION, () =>
    apiGet<Organization>("/api/org", undefined, init),
  );
}

export function updateOrg(
  body: Partial<Pick<Organization, "name" | "billingEmail" | "currency" | "country">>,
  init?: RequestInit,
) {
  return callWhenLive(ORG_API_LIVE, ORG_SECTION, () =>
    apiPatch<Organization>("/api/org", body, init),
  );
}

/**
 * Change the active organization. Membership is re-checked server-side, so a
 * `403` here means the user genuinely is not a member — not a stale cookie.
 * Refetch `getMe()` afterwards; every subsequent request is scoped to the new org.
 */
export function switchOrg(body: { orgId: string }, init?: RequestInit) {
  return callWhenLive(ORG_API_LIVE, ORG_SECTION, () =>
    apiPost<{ orgId: string; name: string; slug: string }>("/api/org/switch", body, init),
  );
}

export function listStaff(init?: RequestInit) {
  return callWhenLive(STAFF_API_LIVE, ORG_SECTION, () =>
    apiGet<{ items: StaffMember[] }>("/api/org/staff", undefined, init),
  );
}

/** `team.invite`: expect `403 MFA_REQUIRED`, which the step-up modal handles. */
export function inviteStaff(
  body: { email: string; role: StaffRole; storeIds?: number[] | "all" },
  init?: RequestInit,
) {
  return callWhenLive(STAFF_API_LIVE, ORG_SECTION, () =>
    apiPost<InvitedMember>("/api/org/staff/invite", body, init),
  );
}

export function resendInvitation(id: string, init?: RequestInit) {
  return callWhenLive(STAFF_API_LIVE, ORG_SECTION, () =>
    apiPost<InvitedMember>(`/api/org/staff/${encodeURIComponent(id)}/resend`, undefined, init),
  );
}

export function updateStaff(
  id: string,
  body: Partial<Pick<StaffMember, "role" | "storeIds" | "status">>,
  init?: RequestInit,
) {
  return callWhenLive(STAFF_API_LIVE, ORG_SECTION, () =>
    apiPatch<StaffMember>(`/api/org/staff/${encodeURIComponent(id)}`, body, init),
  );
}

/** API tokens they created keep working unless `revokeTokens` is set (D132). */
export function deleteStaff(id: string, opts: { revokeTokens?: boolean } = {}, init?: RequestInit) {
  return callWhenLive(STAFF_API_LIVE, ORG_SECTION, () =>
    apiDelete<RemovedStaff>(
      `/api/org/staff/${encodeURIComponent(id)}${opts.revokeTokens ? "?revokeTokens=true" : ""}`,
      init,
    ),
  );
}

/**
 * The org's change history, newest first.
 *
 * Requires `org.audit`, which only `owner` and `administrator` hold — a `403`
 * here is a role answer, not a bug. Reading everyone's activity, with the input
 * each action was called with, is deliberately not part of a `viewer` seat.
 */
export function listOrgAudit(filters: OrgAuditFilters = {}, init?: RequestInit) {
  return callWhenLive(ORG_AUDIT_API_LIVE, ORG_SECTION, () =>
    apiGet<{ items: OrgAuditEntry[]; total: number; page: number; limit: number }>(
      "/api/org/audit",
      // Every field is a QueryValue, and buildQuery drops the undefined ones.
      filters,
      init,
    ),
  );
}

/**
 * The signed-in devices on **this user's** account, most recently active first.
 *
 * Not the org's sessions: no role can list anybody else's. Removing a colleague
 * is `deleteStaff`, which ends their access on their next request.
 */
export function listSessions(init?: RequestInit) {
  return callWhenLive(ORG_SESSIONS_API_LIVE, ORG_SECTION, () =>
    apiGet<{ items: SessionRecord[] }>("/api/org/sessions", undefined, init),
  );
}

/**
 * Ends one session. Revoking the **current** one is allowed and is how a "sign
 * out everywhere" control is built — check `wasCurrent` and route to `/sign-in`
 * rather than refetching the list against a cookie that no longer refreshes.
 *
 * An already-issued access token stays valid until it expires (an hour on
 * Supabase's default), so do not tell the merchant the device was cut off
 * *instantly* — "signed out" is the honest word.
 */
export function revokeSession(id: string, init?: RequestInit) {
  return callWhenLive(ORG_SESSIONS_API_LIVE, ORG_SECTION, () =>
    apiDelete<{ deleted: boolean; id: string; wasCurrent: boolean }>(
      `/api/org/sessions/${encodeURIComponent(id)}`,
      init,
    ),
  );
}

export function listTokens(init?: RequestInit) {
  return callWhenLive(ORG_TOKENS_API_LIVE, ORG_SECTION, () =>
    apiGet<{ items: ScopedToken[] }>("/api/org/tokens", undefined, init),
  );
}

export function createToken(
  body: { label: string; role: StaffRole; storeIds?: number[] | "all"; expiresAt?: string | null },
  init?: RequestInit,
) {
  return callWhenLive(ORG_TOKENS_API_LIVE, ORG_SECTION, () =>
    apiPost<CreatedToken>("/api/org/tokens", body, init),
  );
}

export function deleteToken(id: string, init?: RequestInit) {
  return callWhenLive(ORG_TOKENS_API_LIVE, ORG_SECTION, () =>
    apiDelete<{ deleted: boolean; id: string }>(
      `/api/org/tokens/${encodeURIComponent(id)}`,
      init,
    ),
  );
}
