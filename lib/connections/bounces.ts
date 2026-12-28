import "server-only";

import { eq } from "drizzle-orm";
import { connectionChecks, db } from "../db";
import { normalizeDomain } from "../domains/normalize";
import { sendViaSes, sesConfig } from "../email/ses";
import { BOUNCES } from "./state";

/**
 * Whether bounced mail is still reported to Markii (D158, §24).
 *
 * The reports pass through an AWS configuration set, a topic and a subscription
 * that Markii's key may not read, so the only way to know they work is to use
 * them: each day one email goes to Amazon's own always-bounces address, and the
 * next day's check asks whether its bounce came back. Amazon does not count mail
 * to that address against the sender.
 */
export const BOUNCE_PROBE = "bounce+markii-check@simulator.amazonses.com";

/** A bounce takes seconds. This only keeps a check run twice in a row from judging too soon. */
const TOO_SOON_MS = 60 * 60 * 1000;

/** Called by the bounce webhook. True when the report was about our own test, which belongs to no merchant. */
export async function noteProbeReturned(addresses: string[], now: Date = new Date()): Promise<boolean> {
  if (!addresses.some((a) => a.toLowerCase() === BOUNCE_PROBE)) return false;
  await db
    .insert(connectionChecks)
    .values({ key: BOUNCES, checkedAt: now, seenAt: now })
    .onConflictDoUpdate({ target: connectionChecks.key, set: { seenAt: now } });
  return true;
}

export async function checkBounces(now: Date, send: typeof sendViaSes = sendViaSes): Promise<string[]> {
  const config = sesConfig();
  const root = normalizeDomain(process.env.ROOT_DOMAIN ?? "");
  // No merchant mail here at all (self-hosted, local), so nothing to check.
  if (!config || !root || root.endsWith("localhost")) return [];
  if (!config.configurationSet) return ["SES_CONFIGURATION_SET is not set, so no bounced email is reported and bad addresses are mailed again."];

  const [last] = await db.select().from(connectionChecks).where(eq(connectionChecks.key, BOUNCES)).limit(1);
  if (last && now.getTime() - last.checkedAt.getTime() < TOO_SOON_MS) return [];

  const problems: string[] = [];
  if (last && (!last.seenAt || last.seenAt < last.checkedAt)) {
    problems.push(
      `The test email sent on ${last.checkedAt.toISOString().slice(0, 10)} bounced and Markii was never told. Until this is fixed, addresses ` +
        "that bounce are mailed again, which can get all sending stopped. Check the SNS subscription and the configuration set in AWS.",
    );
  }
  const sent = await send(
    {
      to: BOUNCE_PROBE,
      subject: "Markii daily bounce check",
      text: "This address always bounces. Markii sends to it once a day to check that bounces are reported.",
    },
    { address: `bounce-check@${root}`, name: "Markii" },
  );
  if (sent.sent) {
    await db
      .insert(connectionChecks)
      .values({ key: BOUNCES, checkedAt: now })
      .onConflictDoUpdate({ target: connectionChecks.key, set: { checkedAt: now } });
  } else {
    problems.push(`The daily bounce test could not be sent: ${sent.reason}`);
  }
  return problems;
}
