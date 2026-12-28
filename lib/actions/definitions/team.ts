import { createHash } from "node:crypto";
import { and, asc, count, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { ApiError, badRequest, conflict, forbidden, notFound } from "../../api";
import { inviteUrl } from "../../auth/invitations";
import { newId } from "../../auth/provisioning";
import { roleHasPermission } from "../../auth/permissions";
import { assertGrantWithin, assertManages, storesWithin } from "../../auth/reach";
import { retryCopy } from "../../auth/rate-limits";
import { serializeStaff } from "../../auth/serialize";
import { tokenWorks } from "../../auth/token-state";
import { mintToken } from "../../auth/tokens";
import { assertGrowthAllowed } from "../../billing/standing-guard";
import { apiTokens, organizations, staff, type ApiToken, type Staff, type StaffRole } from "../../db";
import { sendPlatformMail } from "../../email";
import { teamInvite } from "../../email/templates/team-invite";
import { entitlementsFor } from "../../plans";
import { rateLimitHeaders } from "../../rate-limit";
import { consumeRateLimit } from "../../rate-limit-store";
import type { StoreIds } from "../../store-scope";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * Who may act in an organization: its people and its API tokens (§16, D64).
 *
 * These were plain routes until 2026-12-25, which meant inviting someone,
 * changing a role or minting an administrator token left nothing in the audit
 * log and never asked for a second factor — the two things D40 names them for.
 *
 * **Granting is `high` with step-up; taking away is neither, and waits for no
 * hold.** An unattended laptop, an agent or a leaked token must not be able to
 * hand out access, and nothing should slow down cutting it off. The same split
 * as `storefront.createKey` and `storefront.revokeKey`.
 */

/** `owner` is absent on purpose: there is one, on `organizations.ownerId`, moved only by `org.transferOwnership`. */
const grantableRole = z.enum([
  "administrator",
  "catalog_manager",
  "commerce_manager",
  "analyst",
  "developer",
  "viewer",
]);

const storeScope = z.union([z.literal("all"), z.array(z.number().int().positive())]);

const ROLE_WORDS: Record<StaffRole, string> = {
  owner: "Owner",
  administrator: "Administrator",
  catalog_manager: "Catalog manager",
  commerce_manager: "Commerce manager",
  analyst: "Analyst",
  developer: "Developer",
  viewer: "Viewer",
};

type Caller = { orgId: string; userId: string | null; role: StaffRole; storeIds: StoreIds };

/**
 * The caller's own role and stores, which cap what they may hand out (D52).
 * Read from the same rows authorization reads, never from the actor's claims.
 */
async function callerOf(ctx: ActionContext): Promise<Caller> {
  const { actor } = ctx;
  if (!actor.orgId) throw forbidden("No organization in scope");

  if (actor.type === "token") {
    const [token] = await ctx.db
      .select({ role: apiTokens.role, storeIds: apiTokens.storeIds })
      .from(apiTokens)
      .where(and(eq(apiTokens.id, actor.id), eq(apiTokens.orgId, actor.orgId), tokenWorks()))
      .limit(1);
    if (!token) throw forbidden("This token no longer has access");
    return { orgId: actor.orgId, userId: null, ...token };
  }

  if (actor.type === "user" || actor.type === "agent") {
    const userId = actor.type === "agent" ? actor.onBehalfOfUserId : actor.id;
    const [member] = await ctx.db
      .select({ role: staff.role, storeIds: staff.storeIds })
      .from(staff)
      .where(and(eq(staff.userId, userId), eq(staff.orgId, actor.orgId), eq(staff.status, "active")))
      .limit(1);
    if (!member) throw forbidden("You no longer have access to this organization");
    return { orgId: actor.orgId, userId, ...member };
  }

  throw forbidden("Only a member of the organization may do this");
}

/**
 * Loads a member **within the caller's organization**, and refuses the edits
 * that would otherwise be privilege escalation: your own row, the owner's, and
 * anyone whose stores reach past yours (D52).
 */
async function manageableMember(ctx: ActionContext, caller: Caller, memberId: string): Promise<Staff> {
  const [member] = await ctx.db
    .select()
    .from(staff)
    .where(and(eq(staff.id, memberId), eq(staff.orgId, caller.orgId)))
    .limit(1);
  // 404, not 403: a 403 would confirm the id exists in another organization.
  if (!member) throw notFound("Staff member");
  if (member.userId && member.userId === caller.userId) {
    throw forbidden("You cannot change your own role or access");
  }
  if (member.role === "owner") {
    throw forbidden("The owner cannot be changed or removed. They can make someone else the owner first.");
  }
  assertManages(member, caller.storeIds, "member");
  return member;
}

/** Asked again by the write itself: they may have been made the owner since the check above. */
const notOwner = ne(staff.role, "owner");
const CHANGED_MEANWHILE = "This person's access has just changed. Reload the page and try again.";

const DAY = 24 * 60 * 60_000;

/**
 * Invitations are mail from `markii.shop` to an address somebody typed, so one
 * organization can only send so many, and one inbox can only be sent so many by
 * everybody together. Inviting and removing in a loop would otherwise be free.
 */
async function limitInvitationMail(orgId: string, email: string): Promise<void> {
  const inbox = createHash("sha256").update(email).digest("hex").slice(0, 32);
  for (const [key, policy] of [
    [`team-invite:org:${orgId}`, { limit: 50, windowMs: DAY }],
    [`team-invite:inbox:${inbox}`, { limit: 5, windowMs: DAY }],
  ] as const) {
    const decision = await consumeRateLimit(key, policy);
    if (!decision.allowed) {
      throw new ApiError(
        "RATE_LIMITED",
        429,
        `Too many invitations. ${retryCopy(decision)}`,
        { retryAfterSeconds: decision.retryAfterSeconds },
        rateLimitHeaders(decision, policy),
      );
    }
  }
}

export type InvitationEmail = { sent: true } | { sent: false; reason: string };

/**
 * Queues the mail and returns what became of it.
 *
 * The object is filled in by the effect, which runs after commit and before
 * `invokeAction` returns — so the caller is told whether a provider really
 * accepted it (§16: never report an invitation as delivered otherwise). The
 * audit row is written earlier and drops the field, rather than keep a guess.
 */
function queueInvitationMail(ctx: ActionContext, member: Staff, orgName: string): { value: InvitationEmail } {
  const outcome: { value: InvitationEmail } = {
    value: { sent: false, reason: "The email could not be sent." },
  };
  const mail = teamInvite({
    orgName,
    role: ROLE_WORDS[member.role],
    email: member.email,
    url: inviteUrl(member.id),
  });
  ctx.effect(`email a team invitation to ${member.id}`, async () => {
    const sent = await sendPlatformMail({
      to: member.email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    if (sent.sent) outcome.value = { sent: true };
    else console.error("[team] invitation not sent", sent.reason);
  });
  return outcome;
}

type InvitationResult = ReturnType<typeof serializeStaff> & {
  /** For the inviter to pass on when the mail did not go. Useless to anyone but the address invited. */
  inviteUrl: string;
  readonly invitationEmail: InvitationEmail;
};

function invitationResult(member: Staff, outcome: { value: InvitationEmail }): InvitationResult {
  return {
    ...serializeStaff(member),
    inviteUrl: inviteUrl(member.id),
    // Read when the response is built, after the effect has run.
    get invitationEmail() {
      return outcome.value;
    },
  };
}

const withoutMailOutcome = (result: InvitationResult) => ({ ...result, invitationEmail: undefined });

const NOT_SENT_DRY_RUN = { value: { sent: false, reason: "Dry run: nothing was sent." } as InvitationEmail };

async function orgRow(ctx: ActionContext, orgId: string) {
  const [org] = await ctx.db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!org) throw notFound("Organization");
  return org;
}

export const inviteMember = defineAction({
  id: "team.invite",
  description:
    "Invite someone to this organization by email, with a role and the stores they may reach. They join " +
    "once they sign in with that address and accept. The role and stores can never exceed the inviter's own.",
  input: z
    .object({
      email: z.email().max(255),
      role: grantableRole,
      /** Omitted: the inviter's own stores, so a scoped inviter's default is not a refusal. */
      storeIds: storeScope.optional(),
    })
    .strict(),
  permission: "org.staff",
  riskTier: "high",
  requiresStepUp: true,
  openOnBillingHold: true,
  /** The mail cannot be unsent. `team.removeMember` cancels the invitation. */
  undoable: false,
  redactResult: withoutMailOutcome,
  async run(input, ctx) {
    const caller = await callerOf(ctx);
    const email = input.email.toLowerCase();
    const storeIds = input.storeIds ?? caller.storeIds;
    assertGrantWithin({ role: input.role, storeIds }, caller);

    const [existing] = await ctx.db
      .select({ status: staff.status })
      .from(staff)
      .where(and(eq(staff.orgId, caller.orgId), eq(staff.email, email)))
      .limit(1);
    if (existing) {
      throw conflict(
        existing.status === "invited"
          ? `${email} has already been invited. Send the invitation again instead.`
          : `${email} is already a member of this organization`,
      );
    }

    const org = await orgRow(ctx, caller.orgId);
    const seatLimit = entitlementsFor(org).staffSeatLimit;
    if (seatLimit !== null) {
      const [{ c }] = await ctx.db.select({ c: count() }).from(staff).where(eq(staff.orgId, caller.orgId));
      if (Number(c) >= seatLimit) throw conflict(`Your plan allows ${seatLimit} staff seats`);
    }

    if (!ctx.dryRun) await limitInvitationMail(caller.orgId, email);

    const [row] = await ctx.db
      .insert(staff)
      .values({
        id: newId("stf"),
        orgId: caller.orgId,
        // Set when they accept (`lib/auth/invitations.ts`).
        userId: null,
        email,
        role: input.role,
        storeIds,
        status: "invited",
      })
      .returning();

    ctx.recordDiff({ entity: "staff", entityId: row.id, path: "invited", before: null, after: email });
    ctx.recordDiff({ entity: "staff", entityId: row.id, path: "role", before: null, after: row.role });
    ctx.recordDiff({ entity: "staff", entityId: row.id, path: "storeIds", before: null, after: row.storeIds });

    return invitationResult(row, ctx.dryRun ? NOT_SENT_DRY_RUN : queueInvitationMail(ctx, row, org.name));
  },
});

export const resendInvitation = defineAction({
  id: "team.resendInvitation",
  description: "Email an open invitation again. It changes nothing about the role or stores offered.",
  input: z.object({ memberId: z.string().min(1).max(64) }).strict(),
  permission: "org.staff",
  riskTier: "medium",
  openOnBillingHold: true,
  undoable: false,
  redactResult: withoutMailOutcome,
  async run(input, ctx) {
    const caller = await callerOf(ctx);
    const member = await manageableMember(ctx, caller, input.memberId);
    if (member.status !== "invited") throw conflict(`${member.email} has already joined.`);
    const org = await orgRow(ctx, caller.orgId);
    if (ctx.dryRun) return invitationResult(member, NOT_SENT_DRY_RUN);
    await limitInvitationMail(caller.orgId, member.email);
    return invitationResult(member, queueInvitationMail(ctx, member, org.name));
  },
});

export const updateMember = defineAction({
  id: "team.updateMember",
  description:
    "Change a team member's role or stores, or disable and re-enable them. Never your own row, the owner's, " +
    "or anything wider than your own access.",
  input: z
    .object({
      memberId: z.string().min(1).max(64),
      role: grantableRole.optional(),
      storeIds: storeScope.optional(),
      status: z.enum(["active", "disabled"]).optional(),
    })
    .strict(),
  permission: "org.staff",
  riskTier: "high",
  requiresStepUp: true,
  openOnBillingHold: true,
  /** Undoing would hand access back without anyone deciding to. Set it again instead. */
  undoable: false,
  async run(input, ctx) {
    const caller = await callerOf(ctx);
    const member = await manageableMember(ctx, caller, input.memberId);

    const changes: Partial<Pick<Staff, "role" | "storeIds" | "status">> = {
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.storeIds !== undefined ? { storeIds: input.storeIds } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    };
    if (Object.keys(changes).length === 0) throw badRequest("No changes supplied");
    // An open invitation has nobody behind it: "active" would strand it, with no way left to accept.
    if (changes.status && member.status === "invited") {
      throw conflict(`${member.email} has not accepted yet. Cancel the invitation instead.`);
    }
    // The new role and stores are a grant like any other: never wider than yours.
    assertGrantWithin({ role: changes.role, storeIds: changes.storeIds }, caller);

    const [row] = await ctx.db
      .update(staff)
      .set(changes)
      .where(and(eq(staff.id, member.id), eq(staff.orgId, caller.orgId), notOwner))
      .returning();
    if (!row) throw conflict(CHANGED_MEANWHILE);

    for (const path of Object.keys(changes) as (keyof typeof changes)[]) {
      ctx.recordDiff({ entity: "staff", entityId: member.id, path, before: member[path], after: row[path] });
    }
    return serializeStaff(row);
  },
});

/** Kept, not deleted, so past audit entries still name the token that made them. */
async function revoke(ctx: ActionContext, token: ApiToken): Promise<boolean> {
  const now = new Date();
  const [row] = await ctx.db
    .update(apiTokens)
    .set({ revokedAt: now })
    .where(and(eq(apiTokens.id, token.id), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (row) ctx.recordDiff({ entity: "api_token", entityId: row.id, path: "revokedAt", before: null, after: now.toISOString() });
  return Boolean(row);
}

const tokenSummary = (t: ApiToken) => ({
  id: t.id,
  label: t.label,
  role: t.role,
  prefix: t.prefix,
  lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
});

export const removeMember = defineAction({
  id: "team.removeMember",
  description:
    "Remove someone from this organization, or cancel an invitation. Their access ends on their next request. API " +
    "tokens they created keep working and are listed in the result, unless `revokeTokens` is true.",
  input: z
    .object({
      memberId: z.string().min(1).max(64),
      /**
       * Also revoke the API tokens they created (D132). Off unless asked for: a
       * token usually runs something the business still needs.
       */
      revokeTokens: z.boolean().default(false),
    })
    .strict(),
  permission: "org.staff",
  riskTier: "medium",
  openOnAnyHold: true,
  /** Coming back is a new invitation, which they accept. */
  undoable: false,
  async run(input, ctx) {
    const caller = await callerOf(ctx);
    const member = await manageableMember(ctx, caller, input.memberId);
    const gone = await ctx.db
      .delete(staff)
      .where(and(eq(staff.id, member.id), eq(staff.orgId, caller.orgId), notOwner))
      .returning({ id: staff.id });
    if (gone.length === 0) throw conflict(CHANGED_MEANWHILE);
    // The address and role stay in the log, or it would name an id nothing can resolve.
    ctx.recordDiff({ entity: "staff", entityId: member.id, path: "email", before: member.email, after: null });
    ctx.recordDiff({ entity: "staff", entityId: member.id, path: "role", before: member.role, after: null });

    const theirs = member.userId
      ? await ctx.db
          .select()
          .from(apiTokens)
          .where(
            and(eq(apiTokens.orgId, caller.orgId), eq(apiTokens.createdByUserId, member.userId), tokenWorks()),
          )
          .orderBy(asc(apiTokens.createdAt))
      : [];
    const revoked: ApiToken[] = [];
    if (input.revokeTokens) {
      if (!roleHasPermission(caller.role, "tokens.manage")) throw forbidden("Your role cannot revoke API tokens");
      for (const token of theirs) {
        // One that reaches stores the caller does not stays, and is reported as still working (D52).
        if (!storesWithin(token.storeIds, caller.storeIds)) continue;
        await revoke(ctx, token);
        revoked.push(token);
      }
    }
    return {
      deleted: true,
      id: member.id,
      tokensRevoked: revoked.map(tokenSummary),
      /** Created by them, and still working. */
      tokensStillActive: theirs.filter((t) => !revoked.includes(t)).map(tokenSummary),
    };
  },
});

export const createToken = defineAction({
  id: "tokens.create",
  description:
    "Create a scoped API/MCP token. The secret is shown once. Its role and stores can never exceed the creator's own. " +
    "With `expiresAt` it stops working at that moment.",
  input: z
    .object({
      label: z.string().min(1).max(120),
      /**
       * No `owner`: a token that can do everything its creator can, forever,
       * with no second factor, is the credential most worth stealing.
       */
      role: grantableRole,
      storeIds: storeScope.optional(),
      /** When it stops working by itself (D153). Left out or null: it works until it is revoked. */
      expiresAt: z.iso.datetime({ offset: true }).nullish(),
    })
    .strict(),
  permission: "tokens.manage",
  riskTier: "high",
  requiresStepUp: true,
  undoable: false,
  redactResult: (result) => ({ ...(result as Record<string, unknown>), token: "[shown once — not stored]" }),
  async run(input, ctx) {
    const caller = await callerOf(ctx);
    // The growth rung of dunning (D10) is earlier than the one that holds every write.
    if (!ctx.dryRun) await assertGrowthAllowed(caller.orgId, "creating an API token");

    const storeIds = input.storeIds ?? caller.storeIds;
    assertGrantWithin({ role: input.role, storeIds }, caller);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt <= new Date()) throw badRequest("Choose an expiry date in the future.");

    const minted = mintToken();
    const [row] = await ctx.db
      .insert(apiTokens)
      .values({
        id: newId("tok"),
        orgId: caller.orgId,
        label: input.label,
        role: input.role,
        tokenHash: minted.hash,
        prefix: minted.prefix,
        storeIds,
        createdByUserId: caller.userId,
        expiresAt,
      })
      .returning();

    ctx.recordDiff({ entity: "api_token", entityId: row.id, path: "created", before: null, after: row.label });
    ctx.recordDiff({ entity: "api_token", entityId: row.id, path: "role", before: null, after: row.role });
    ctx.recordDiff({ entity: "api_token", entityId: row.id, path: "storeIds", before: null, after: row.storeIds });
    ctx.recordDiff({ entity: "api_token", entityId: row.id, path: "expiresAt", before: null, after: expiresAt?.toISOString() ?? null });

    return {
      id: row.id,
      label: row.label,
      role: row.role,
      prefix: row.prefix,
      storeIds: row.storeIds,
      createdByUserId: row.createdByUserId,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      expired: false,
      // The only time the plaintext exists outside the caller's hands: only its hash is stored.
      token: ctx.dryRun ? "" : minted.plaintext,
      tokenNote: "Copy this now — it cannot be shown again.",
    };
  },
});

export const revokeToken = defineAction({
  id: "tokens.revoke",
  description: "Revoke an API/MCP token. Anything using it is refused from then on.",
  input: z.object({ tokenId: z.string().min(1).max(64) }).strict(),
  permission: "tokens.manage",
  riskTier: "medium",
  openOnAnyHold: true,
  undoable: false,
  async run(input, ctx) {
    const caller = await callerOf(ctx);
    const mine = and(
      eq(apiTokens.id, input.tokenId),
      eq(apiTokens.orgId, caller.orgId),
      isNull(apiTokens.revokedAt),
    );
    const [target] = await ctx.db.select().from(apiTokens).where(mine).limit(1);
    if (!target) throw notFound("Token");
    // Or a member scoped to one store could cut off every store's integrations (D52).
    assertManages(target, caller.storeIds, "token");

    if (!(await revoke(ctx, target))) throw notFound("Token");
    return { deleted: true, id: target.id, label: target.label };
  },
});
