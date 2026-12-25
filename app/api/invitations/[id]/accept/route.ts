import { NextResponse } from "next/server";
import { handler, unauthorized } from "@/lib/api";
import { acceptInvitation } from "@/lib/auth/invitations";
import { assertMfaSatisfied } from "@/lib/auth/mfa";
import { requestContextFrom } from "@/lib/auth/request-context";
import { getInvitedUser, setActiveOrg } from "@/lib/auth/session";

/**
 * `POST /api/invitations/:id/accept` — join (§16).
 *
 * MFA first, as everywhere a merchant account acts (D40): a stolen password
 * must not be enough to join someone's team.
 */
export const POST = handler(async (req, { params }) => {
  const user = await getInvitedUser();
  if (!user) throw unauthorized();
  await assertMfaSatisfied();

  const { id } = await params;
  const joined = await acceptInvitation(id, user, requestContextFrom(req));
  // They came to work here, so open this one even if they belong to others.
  await setActiveOrg(joined.orgId);
  return NextResponse.json(joined);
});
