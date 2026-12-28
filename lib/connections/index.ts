import "server-only";

import { and, eq, exists, isNotNull, isNull, or, sql } from "drizzle-orm";
import { siteHalted } from "../billing/standing-guard";
import { storefrontUrl } from "../queries";
import { connectionChecks, db, emailIdentities, organizations, sites } from "../db";
import { wordsOf } from "../cron/runs";
import { sendPlatformMail } from "../email";
import { refreshIdentity } from "../email/identity";
import { isSesConfigured } from "../email/ses";
import { connectionLost } from "../email/templates/connection-lost";
import type { RenderedEmail } from "../email/templates/layout";
import { endpointProblems, listEndpoints } from "../payments/webhook-endpoints";
import { checkBounces } from "./bounces";
import { checkStoreDomain } from "./domains";
import { claimTelling, forgetOldChecks, recordCheck, releaseTelling } from "./state";

/**
 * The connections to other services that fail without an error (§25, D158): what
 * Stripe sends, bounced email, and merchants' own domains. Each can be switched off
 * outside Markii, and then something simply stops happening.
 *
 * What Markii has to fix goes in the daily problem email, every day until it is
 * fixed. What only the merchant can fix is emailed to them once, after two daily
 * checks in a row. **Nothing here takes a store offline or disconnects a domain.**
 */

const RUN_BUDGET_MS = 200_000;
/** Each of these waits on somebody else's server, so a few go at once. */
const AT_ONCE = 5;

export type ConnectionSweep = { storeDomains: number; emailDomains: number; told: number; problems: string[] };

export type SweepOptions = {
  now?: Date;
  budgetMs?: number;
  /** One organization's domains only, and none of Markii's own connections. For the tests, which share a database. */
  onlyOrgId?: string;
  send?: typeof sendPlatformMail;
  checkDomain?: typeof checkStoreDomain;
  refresh?: typeof refreshIdentity;
};

/**
 * Only live mode has endpoints to check: test mode is driven by `stripe listen`, which this list leaves out.
 */
async function checkStripe(): Promise<string[]> {
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  if (!/^(sk|rk)_live_/.test(secret)) return [];
  const listed = await listEndpoints(secret);
  return listed.ok ? endpointProblems(listed.data) : [`Stripe's webhook settings could not be read: ${listed.message}`];
}

export async function sweepConnections(opts: SweepOptions = {}): Promise<ConnectionSweep> {
  const now = opts.now ?? new Date();
  const send = opts.send ?? sendPlatformMail;
  const stopAt = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://markii.shop").replace(/\/+$/, "");
  const result: ConnectionSweep = { storeDomains: 0, emailDomains: 0, told: 0, problems: [] };

  if (!opts.onlyOrgId) {
    for (const [what, check] of [["Stripe's webhooks", checkStripe], ["Bounced email", () => checkBounces(now)]] as const) {
      try {
        result.problems.push(...(await check()));
      } catch (e) {
        result.problems.push(`${what} could not be checked: ${wordsOf(e)}`);
      }
    }
  }

  async function tell(key: string, to: string | null, mail: RenderedEmail): Promise<void> {
    if (!to || !(await claimTelling(key, now))) return;
    const sent = await send({ to, ...mail }).catch((e) => ({ sent: false as const, provider: "resend" as const, reason: wordsOf(e) }));
    if (sent.sent) {
      result.told++;
      return;
    }
    await releaseTelling(key);
    // A deployment with no platform mail at all (self-hosted, local) has nothing to report.
    if (sent.provider !== "none") result.problems.push(`${key}: the merchant could not be told it stopped working: ${sent.reason}`);
  }

  /** A few at a time until the time runs out. One failure is that item's own. */
  async function each<T>(items: T[], nameOf: (item: T) => string, work: (item: T) => Promise<void>): Promise<void> {
    let done = 0;
    while (done < items.length) {
      if (Date.now() >= stopAt) {
        result.problems.push(`Ran out of time after ${done} of ${items.length} domains.`);
        return;
      }
      const some = items.slice(done, done + AT_ONCE);
      await Promise.all(
        some.map((item) => work(item).catch((e) => void result.problems.push(`${nameOf(item)} could not be checked: ${wordsOf(e)}`))),
      );
      done += some.length;
    }
  }

  const open = and(isNull(organizations.closedAt), isNull(organizations.suspendedAt), opts.onlyOrgId ? eq(organizations.id, opts.onlyOrgId) : undefined);

  if (isSesConfigured() || opts.refresh) {
    const identities = await db
      .select({ identity: emailIdentities, to: organizations.billingEmail })
      .from(emailIdentities)
      .innerJoin(organizations, eq(organizations.id, emailIdentities.orgId))
      .where(
        and(
          open,
          or(
            eq(emailIdentities.status, "verified"),
            // One that broke is still asked about, so it comes back by itself once its records do.
            exists(
              db
                .select({ one: sql`1` })
                .from(connectionChecks)
                .where(and(eq(connectionChecks.key, sql`'email:' || ${emailIdentities.domain}`), isNotNull(connectionChecks.failingSince))),
            ),
          ),
        ),
      )
      .orderBy(sql`random()`);
    await each(identities, (i) => i.identity.domain, async ({ identity, to }) => {
      const read = await (opts.refresh ?? refreshIdentity)(identity);
      if (!read.ok) {
        result.problems.push(`${identity.domain}: Amazon SES could not say whether it can still send: ${read.message}`);
        return;
      }
      result.emailDomains++;
      const key = `email:${identity.domain}`;
      if (await recordCheck(key, read.identity.status === "verified", now)) {
        await tell(key, to, connectionLost({ kind: "email", domain: identity.domain, settingsUrl: `${base}/dashboard/settings/email` }));
      }
    });
  }

  const stores = await db
    .select({ site: sites, to: organizations.billingEmail })
    .from(sites)
    .innerJoin(organizations, eq(organizations.id, sites.orgId))
    .where(and(open, eq(sites.status, "live"), eq(sites.domainStatus, "verified"), isNotNull(sites.customDomain)))
    // A different store first each time, so running out of time never leaves out the same ones.
    .orderBy(sql`random()`);
  await each(stores, (s) => s.site.customDomain!, async ({ site, to }) => {
    if ((await siteHalted(site.id)).halted) return;
    const domain = site.customDomain!;
    const found = await (opts.checkDomain ?? checkStoreDomain)(domain, site.slug);
    if (found.state === "unknown") return;
    result.storeDomains++;
    const key = `domain:${domain}`;
    if (!(await recordCheck(key, found.state === "works", now))) return;
    if (found.state === "ours") {
      result.problems.push(`${domain} (store ${site.id}) points to Markii but does not open the store: ${found.why}.`);
      return;
    }
    await tell(
      key,
      to,
      connectionLost({
        kind: "store",
        domain,
        storeName: site.name,
        storefrontUrl: storefrontUrl({ ...site, customDomain: null, domainStatus: "none" }),
        settingsUrl: `${base}/dashboard/settings/domains`,
      }),
    );
  });

  await forgetOldChecks(now);
  return result;
}
