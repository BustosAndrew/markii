import { roleHasPermission } from "./auth/permissions";

/** Who can get one store's own emails (D168). Pure, so the setting and the server decide it the same way. */

/** Each email goes to all of them, out of a sending allowance every store shares. */
export const MAX_ALERT_STAFF = 5;

type Member = {
  role: Parameters<typeof roleHasPermission>[0];
  storeIds: number[] | "all";
  status: "active" | "invited" | "disabled";
};

/** On the team, and able to open this store's orders, which is what the emails are about. */
export const canGetStoreMail = (m: Member, siteId: number) =>
  m.status === "active" && roleHasPermission(m.role, "commerce.read") && (m.storeIds === "all" || m.storeIds.includes(siteId));
