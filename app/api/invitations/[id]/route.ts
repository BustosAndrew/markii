import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { emailMatches, findInvitation } from "@/lib/auth/invitations";
import { getInvitedUser } from "@/lib/auth/session";

/**
 * `GET /api/invitations/:id` — what the invitation page shows (§16).
 *
 * Needs no session: the reader may not have an account yet. The id is random
 * and reaches only the invited inbox and the team that sent it, and reading
 * this lets nobody in.
 */
export const GET = handler(async (_req, { params }) => {
  const { id } = await params;
  const invitation = await findInvitation(id);
  if (!invitation) throw notFound("Invitation");
  const user = await getInvitedUser();
  return NextResponse.json({
    ...invitation,
    signedInAs: user?.email ?? null,
    emailMatches: user ? emailMatches(invitation.email, user) : false,
  });
});
