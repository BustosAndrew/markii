import "server-only";

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { cartReminderOptOuts, db } from "../db";
import { normalizeEmail } from "./suppression";

/**
 * A shopper stopping one store's cart reminders (D150).
 *
 * The link in a reminder says whose it is, **sealed**: the address cannot be read
 * from it, in a log or a forwarded email, and nobody can make one for somebody
 * else. Sealed rather than stored, because the cart it came from is deleted weeks
 * later and the link has to go on working.
 *
 * Keyed on the service-role key, like `signSiteRef` and for its reasons. Changing
 * that key ends the links already sent.
 */

const IV = 12;
const TAG = 16;

function key(): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return secret ? Buffer.from(hkdfSync("sha256", secret, "", "cart-reminder-opt-out", 32)) : null;
}

/** Null when this deployment has no key, and then no reminder may go out: it could not be stopped. */
export function sealOptOut(siteId: number, email: string): string | null {
  const k = key();
  if (!k) return null;
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const sealed = Buffer.concat([cipher.update(`${siteId}:${normalizeEmail(email)}`, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
}

/** The address a link was made for, or null: malformed, altered, or another store's. */
export function openOptOut(token: string, siteId: number): string | null {
  const k = key();
  const bytes = Buffer.from(token, "base64url");
  if (!k || bytes.length <= IV + TAG) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", k, bytes.subarray(0, IV), { authTagLength: TAG });
    decipher.setAuthTag(bytes.subarray(IV, IV + TAG));
    const plain = Buffer.concat([decipher.update(bytes.subarray(IV + TAG)), decipher.final()]).toString("utf8");
    const colon = plain.indexOf(":");
    return Number(plain.slice(0, colon)) === siteId ? plain.slice(colon + 1) : null;
  } catch {
    return null;
  }
}

/** Safe to ask for twice. */
export async function stopCartReminders(siteId: number, email: string): Promise<void> {
  await db.insert(cartReminderOptOuts).values({ siteId, email }).onConflictDoNothing();
}

export async function cartRemindersStopped(siteId: number, email: string): Promise<boolean> {
  const [row] = await db
    .select({ email: cartReminderOptOuts.email })
    .from(cartReminderOptOuts)
    .where(and(eq(cartReminderOptOuts.siteId, siteId), eq(cartReminderOptOuts.email, email)))
    .limit(1);
  return row !== undefined;
}
