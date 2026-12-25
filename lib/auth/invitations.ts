import "server-only";

import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { appUrl, conflict, forbidden, notFound } from "../api";
import { actionInvocations, db, organizations, staff, type Staff } from "../db";
import type { ActorRequest } from "../actions/types";

/**
 * Joining an organization by invitation (§16, D64).
 *
 * **The email address is the credential, not the link.** An invitation is a
 * `staff` row with no `userId`, and it is accepted only by a signed-in account
 * whose *confirmed* address is the one invited. So a forwarded or leaked link
 * lets nobody in, there is no secret to store, and somebody who lost the mail
 * can still join: `invitationsFor` finds it from the address alone.
 */

/** Who is asking, as `getAuthUser` reports them. */
export type InvitedUser = {
  id: string;
  email: string | null;
  emailConfirmed: boolean;
  name: string | null;
};

export function inviteUrl(staffId: string): string {
  return `${appUrl()}/invite/${staffId}`;
}

const pending = and(eq(staff.status, "invited"), isNull(staff.userId));

function summary(row: { staff: Staff; orgName: string }) {
  return {
    id: row.staff.id,
    orgName: row.orgName,
    role: row.staff.role,
    email: row.staff.email,
  };
}

/** One open invitation, or null when it was cancelled, already used, or never existed. */
export async function findInvitation(id: string) {
  const [row] = await db
    .select({ staff, orgName: organizations.name })
    .from(staff)
    .innerJoin(organizations, eq(organizations.id, staff.orgId))
    .where(and(eq(staff.id, id), pending))
    .limit(1);
  return row ? summary(row) : null;
}

/** Every open invitation for an address, oldest first. */
export async function invitationsFor(email: string) {
  const rows = await db
    .select({ staff, orgName: organizations.name })
    .from(staff)
    .innerJoin(organizations, eq(organizations.id, staff.orgId))
    .where(and(eq(staff.email, email.trim().toLowerCase()), pending))
    .orderBy(asc(staff.createdAt));
  return rows.map(summary);
}

export function emailMatches(invited: string, user: Pick<InvitedUser, "email">): boolean {
  return user.email !== null && user.email.trim().toLowerCase() === invited.trim().toLowerCase();
}

/**
 * Turns an invitation into a membership.
 *
 * **Not a registry action, for the same reason sign-up is not:** an action is
 * authorized by the caller's role in the organization, and the whole point here
 * is that they have none yet. What authorizes this is owning the invited inbox.
 * It writes its own audit row, in the same transaction, so the organization's
 * log shows who joined beside who invited them.
 */
export async function acceptInvitation(id: string, user: InvitedUser, request?: ActorRequest) {
  const invitation = await findInvitation(id);
  if (!invitation) throw notFound("Invitation");
  if (!user.emailConfirmed) {
    throw forbidden("Confirm your email address first, using the link we sent you.");
  }
  if (!emailMatches(invitation.email, user)) {
    throw forbidden(`This invitation is for ${invitation.email}. Sign in with that address to accept it.`);
  }

  return db.transaction(async (tx) => {
    const [target] = await tx.select({ orgId: staff.orgId }).from(staff).where(eq(staff.id, id)).limit(1);
    if (!target) throw notFound("Invitation");

    // One seat per person: they may already be in under a previous address.
    const [already] = await tx
      .select({ id: staff.id })
      .from(staff)
      .where(and(eq(staff.orgId, target.orgId), eq(staff.userId, user.id), ne(staff.id, id)))
      .limit(1);
    if (already) throw conflict("You already belong to this organization.");

    // Conditional on still being open, so two clicks — or a cancellation in between — cannot both win.
    const [row] = await tx
      .update(staff)
      .set({ userId: user.id, status: "active", name: user.name ?? "", lastActiveAt: new Date() })
      .where(and(eq(staff.id, id), pending))
      .returning();
    if (!row) throw notFound("Invitation");

    await tx.insert(actionInvocations).values({
      id: `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      actionId: "team.acceptInvitation",
      actorType: "user",
      actorId: user.id,
      orgId: row.orgId,
      riskTier: "medium",
      input: { memberId: row.id },
      result: null,
      diff: [{ entity: "staff", entityId: row.id, path: "status", before: "invited", after: "active" }],
      ok: true,
      undoable: false,
      ipAddress: request?.ip ?? null,
      userAgent: request?.userAgent ?? null,
    });

    return { orgId: row.orgId, orgName: invitation.orgName, role: row.role };
  });
}
