import "server-only";

import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
import { db, type Site } from "../db";
import { sendMerchantMail } from "../email";
import { resetPasswordEmail } from "../email/templates";
import { storefrontUrl } from "../queries";
import { getSupabaseServerClient } from "../supabase/server";
import { recoveryToken } from "./admin";
import { isShopperUser } from "./shopper";

/**
 * A shopper's password: resetting a forgotten one, changing a known one, and
 * whether it was typed recently (§18.3, D72).
 *
 * **The reset link goes to the storefront, not through Supabase's own verify
 * address** the way a merchant's does. That address only sends people on to
 * hosts on an allowlist, which merchants' own domains are not on, and it works
 * only in the browser that asked. Ours carries the one-time token to a page
 * that shows a form, and **only submitting the form spends it**: mail scanners
 * open links, and would otherwise use it up before the shopper does.
 */

/** Typed within this long, a password still counts as "it is you" for downloads (D40). */
export const PASSWORD_FRESH_MS = 15 * 60 * 1000;

/** Whether this sign-in began with a password, recently. Supabase dates each method in the session. */
export function passwordIsFresh(amr: { method: string; timestamp: number }[] | undefined, now = new Date()): boolean {
  const last = Math.max(...(amr ?? []).filter((e) => e.method === "password").map((e) => e.timestamp * 1000));
  return Number.isFinite(last) && now.getTime() - last <= PASSWORD_FRESH_MS;
}

/** Call only after `getShopperUser()` has checked the session with Supabase: this reads it, and does not. */
export async function shopperTypedPasswordRecently(): Promise<boolean> {
  const supabase = await getSupabaseServerClient();
  const { data } = (await supabase?.auth.mfa.getAuthenticatorAssuranceLevel()) ?? { data: null };
  return passwordIsFresh(data?.currentAuthenticationMethods as { method: string; timestamp: number }[] | undefined);
}

/**
 * Sends the link, from the store that was asked, when the address is a
 * shopper's. **Says nothing about whether it was**: the caller answers the same
 * either way, and runs this after answering so the time taken says nothing too.
 *
 * A merchant's address gets nothing here. It cannot sign in on a storefront, and
 * mailing it a store-branded link would be a strange thing to receive.
 */
export async function sendShopperReset(site: Site, email: string, language: string | null): Promise<void> {
  const [user] = await db.execute<{ email: string }>(sql`
    select email from auth.users
    where lower(email) = ${email.trim().toLowerCase()} and raw_app_meta_data->>'user_kind' = 'customer'
    limit 1`);
  if (!user) return;
  const token = await recoveryToken(user.email);
  if (!token) return;
  const mail = resetPasswordEmail({
    storeName: site.name,
    actionUrl: `${storefrontUrl(site)}${language ? `/${language}` : ""}/account/reset?token=${encodeURIComponent(token)}`,
    toEmail: user.email,
    lang: language ?? site.defaultLanguage,
  });
  const sent = await sendMerchantMail(site.orgId, { to: user.email, ...mail, template: "auth_reset_password", siteId: site.id });
  if (!sent.sent) console.error(`[shopper-auth] reset mail failed for site ${site.id}: ${sent.reason}`);
}

/** A client of its own, so checking a password or a link never touches the visitor's session cookie. */
function plainClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null;
}

export type SetPasswordResult =
  | { ok: true; user: User }
  | { ok: false; reason: "not_configured" | "bad_link" | "wrong_password" }
  /** Supabase would not take this password. A reset link is spent by now, so `token` is a new one. */
  | { ok: false; reason: "refused"; token: string | null };

/**
 * Sets a new password for whoever proves the account is theirs, by an emailed
 * link or the current password. **Every other session ends**: a forgotten
 * password is sometimes a stolen one. This browser is then signed in afresh.
 */
export async function setShopperPassword(
  proof: { token: string } | { email: string; currentPassword: string },
  password: string,
): Promise<SetPasswordResult> {
  const client = plainClient();
  const visitor = await getSupabaseServerClient();
  if (!client || !visitor) return { ok: false, reason: "not_configured" };

  const byLink = "token" in proof;
  const { data, error } = byLink
    ? await client.auth.verifyOtp({ type: "recovery", token_hash: proof.token })
    : await client.auth.signInWithPassword({ email: proof.email, password: proof.currentPassword });
  // A merchant's password is changed on Markii, behind their second factor, never on a storefront.
  if (error || !data.user?.email || !isShopperUser(data.user)) {
    if (data.session) await client.auth.signOut({ scope: "local" });
    return { ok: false, reason: byLink ? "bad_link" : "wrong_password" };
  }
  const { user } = data;

  const { error: refused } = await client.auth.updateUser({ password });
  // Choosing the password it already had is not a mistake worth stopping for.
  if (refused && refused.code !== "same_password") {
    console.warn("[shopper-auth] new password refused", refused.code, refused.message);
    await client.auth.signOut({ scope: "local" });
    return { ok: false, reason: "refused", token: byLink ? await recoveryToken(user.email!) : null };
  }

  const { error: signOut } = await client.auth.signOut({ scope: "global" });
  if (signOut) console.error("[shopper-auth] could not end other sessions after a password change", signOut.message);
  const { error: signIn } = await visitor.auth.signInWithPassword({ email: user.email!, password });
  // The password did change, so this is not a failure to report: they sign in themselves.
  if (signIn) console.error("[shopper-auth] could not sign in after a password change", signIn.message);
  return { ok: true, user };
}
