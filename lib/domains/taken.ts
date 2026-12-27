import "server-only";

import { eq } from "drizzle-orm";
import { SUPPORT_ADDRESS } from "../account/closure";
import { actionInvocations, db, organizations, type DbHandle, type Site } from "../db";
import { sendPlatformMail } from "../email";
import { domainMoved } from "../email/templates/domain-moved";
import { storefrontUrl } from "../queries";

/**
 * A store whose domain was proved by somebody else (D140): a line in its own
 * activity log, in the transaction that took it, and an email afterwards. Neither
 * names the store that has it now.
 */
export async function recordDomainTaken(handle: DbHandle, site: Site): Promise<void> {
  await handle.insert(actionInvocations).values({
    id: `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
    actionId: "domains.disconnect",
    actorType: "system",
    actorId: "domains:proved-elsewhere",
    orgId: site.orgId,
    riskTier: "high",
    input: { siteId: site.id, reason: "Another store proved, through its DNS, that it controls this domain." },
    result: null,
    diff: [{ entity: "site", entityId: String(site.id), path: "customDomain", before: site.customDomain, after: null }],
    ok: true,
    undoable: false,
  });
}

export async function tellDomainTaken(site: Site): Promise<void> {
  if (!site.orgId || !site.customDomain) return;
  const [org] = await db
    .select({ to: organizations.billingEmail })
    .from(organizations)
    .where(eq(organizations.id, site.orgId))
    .limit(1);
  if (!org?.to) return;
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const sent = await sendPlatformMail({
    to: org.to,
    ...domainMoved({
      storeName: site.name,
      domain: site.customDomain,
      storefrontUrl: storefrontUrl({ ...site, customDomain: null, domainStatus: "none" }),
      domainsUrl: `${base}/dashboard/settings/domains`,
      supportAddress: SUPPORT_ADDRESS,
    }),
  });
  if (!sent.sent) console.error(`[domains] could not tell store ${site.id} its domain moved: ${sent.reason}`);
}
