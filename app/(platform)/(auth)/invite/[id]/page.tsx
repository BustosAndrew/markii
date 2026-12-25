import { InvitationCard, InvitationGone } from "@/components/auth/invitation-card";
import { getInvitation } from "@/lib/api/server";
import { ApiClientError } from "@/lib/api/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitation", robots: { index: false } };

export default async function InvitationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const invitation = await getInvitation(id).catch((err) => {
    if (err instanceof ApiClientError && err.status === 404) return null;
    throw err;
  });
  return invitation ? <InvitationCard invitation={invitation} /> : <InvitationGone />;
}
