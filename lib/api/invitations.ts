import { apiPost } from "./client";
import type { Organization, StaffRole } from "./org";

/** Joining an organization by invitation (§16). Reads are `getInvitation` / `listInvitations` in `./server`. */

export type Invitation = {
  id: string;
  orgName: string;
  role: StaffRole;
  /** The only address that can accept. */
  email: string;
};

export type InvitationDetail = Invitation & {
  /** The signed-in merchant account, or null when nobody is. */
  signedInAs: string | null;
  emailMatches: boolean;
};

export type MyInvitations = {
  email: string | null;
  /** False for someone invited who has not joined, or removed from their only team. */
  hasOrganization: boolean;
  items: Invitation[];
};

/** Joins, and makes it the active organization. `403 MFA_REQUIRED` until two-factor is set up. */
export function acceptInvitation(id: string, init?: RequestInit) {
  return apiPost<{ orgId: string; orgName: string; role: StaffRole }>(
    `/api/invitations/${encodeURIComponent(id)}/accept`,
    undefined,
    init,
  );
}

/** A first organization, for someone signed in who has none. Refused for anyone who has one. */
export function createOwnOrganization(init?: RequestInit) {
  return apiPost<Organization>("/api/org", undefined, init);
}
