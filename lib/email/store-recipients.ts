import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { badRequest } from "../api";
import { db, organizations, sites, staff, type DbHandle } from "../db";
import { canGetStoreMail } from "../store-mail";

/**
 * Who gets a store's own emails (D168): new orders, low stock, bank payments that are
 * on their way, and order emails that did not arrive.
 *
 * **Only people on the team can be chosen.** These emails carry customers' names and
 * addresses, and a team member's address is one they have confirmed. An address
 * anyone could type would also let Markii's mail be sent to strangers.
 *
 * Money and deadlines stay with the billing email: disputes, refunds, renewals, tax
 * and Markii's own bills.
 */

async function membersWho(handle: DbHandle, orgId: string, siteId: number, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await handle
    .select({ id: staff.id, email: staff.email, role: staff.role, storeIds: staff.storeIds, status: staff.status })
    .from(staff)
    .where(and(eq(staff.orgId, orgId), inArray(staff.id, ids)));
  return rows.filter((m) => canGetStoreMail(m, siteId));
}

/**
 * The addresses, worked out as each email is sent: someone who has left the team, or
 * can no longer open this store, stops getting them with nothing to clean up. When
 * nobody chosen is left, it is the billing email, so the emails never just stop.
 */
export async function storeRecipients(siteId: number, handle: DbHandle = db): Promise<string[]> {
  const [store] = await handle
    .select({ orgId: sites.orgId, chosen: sites.alertStaffIds, billingEmail: organizations.billingEmail })
    .from(sites)
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(eq(sites.id, siteId))
    .limit(1);
  if (!store?.orgId) return [];
  const members = await membersWho(handle, store.orgId, siteId, store.chosen);
  const emails = [...new Set(members.map((m) => m.email.trim().toLowerCase()).filter(Boolean))];
  return emails.length > 0 ? emails : store.billingEmail ? [store.billingEmail] : [];
}

/** Refuses a choice naming anyone who could not get the emails. */
export async function assertAlertStaff(handle: DbHandle, orgId: string, siteId: number, ids: string[]): Promise<void> {
  const found = new Set((await membersWho(handle, orgId, siteId, ids)).map((m) => m.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw badRequest(
      "Choose people who are on your team, have accepted their invitation and can open this store.",
      { alertStaffIds: missing },
    );
  }
}
