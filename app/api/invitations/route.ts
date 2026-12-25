import { NextResponse } from "next/server";
import { handler, unauthorized } from "@/lib/api";
import { invitationsFor } from "@/lib/auth/invitations";
import { getInvitedUser, listMemberships } from "@/lib/auth/session";

/**
 * `GET /api/invitations` — open invitations for the signed-in address (§16).
 *
 * Works for an account with no organization, which is who needs it. Only for a
 * confirmed address, or signing up as someone would show who invited them.
 */
export const GET = handler(async () => {
  const user = await getInvitedUser();
  if (!user) throw unauthorized();
  const memberships = await listMemberships(user.id);
  return NextResponse.json({
    email: user.email,
    hasOrganization: memberships.length > 0,
    items: user.email && user.emailConfirmed ? await invitationsFor(user.email) : [],
  });
});
