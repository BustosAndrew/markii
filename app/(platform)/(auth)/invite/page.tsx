import { InvitationList, InvitationSignIn } from "@/components/auth/invitation-card";
import { listInvitations } from "@/lib/api/server";
import { ApiClientError } from "@/lib/api/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitations", robots: { index: false } };

/** Where the dashboard sends someone who is signed in and belongs to no organization. */
export default async function InvitationsPage() {
  const mine = await listInvitations().catch((err) => {
    // Never a redirect to /sign-in: that page returns a live session to the dashboard, and so back here.
    if (err instanceof ApiClientError && err.status === 401) return null;
    throw err;
  });
  return mine ? <InvitationList mine={mine} /> : <InvitationSignIn />;
}
