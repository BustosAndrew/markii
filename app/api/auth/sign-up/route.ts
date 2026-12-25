import { NextResponse } from "next/server";
import { ApiError, appUrl, badRequest, handler } from "@/lib/api";
import { setUserKind } from "@/lib/auth/admin";
import { ensureFirstOrgUnlessInvited } from "@/lib/auth/provisioning";
import { enforceAuthLimit, readJsonBody } from "@/lib/auth/rate-limits";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { signUpSchema } from "@/lib/validation";

/**
 * `POST /api/auth/sign-up` — creates the user *and* their first org (§16).
 *
 * Runs server-side (D30): the browser posts credentials to Markii's own origin
 * and the server sets the httpOnly cookie. No `createBrowserClient` exists.
 *
 * **Rate limited per address and per email domain** (G12), before validation:
 * sign-up takes no card (D45), so a free month costs an abuser nothing but an
 * address, and the domain is what a disposable-mail service has in common
 * across all of them.
 */
export const POST = handler(async (req) => {
  const body = await readJsonBody(req);
  await enforceAuthLimit("signUp", req, body.email);
  const { email, password, name } = signUpSchema.parse(body);

  const supabase = await getSupabaseServerClient();
  if (!supabase) {
    throw new ApiError("INTERNAL", 503, "Authentication is not configured");
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${appUrl()}/api/auth/callback?next=/mfa`,
      /**
       * Marks the identity as staff (D32). Note this goes through `data`, which
       * lands in **`user_metadata`** — user-writable, so it is a label rather
       * than a boundary. `stampStaffKind` below rewrites it into `app_metadata`,
       * which only the service role can set, and that is the copy
       * `isStaffUser()` reads.
       */
      data: { signup_kind: "staff", ...(name ? { name } : {}) },
    },
  });

  if (error) {
    // Supabase returns 422 for weak passwords and similar; surface it as a
    // validation error rather than a 500 so the form can render it inline.
    throw badRequest(error.message);
  }
  if (!data.user) throw badRequest("Sign-up did not return a user");

  // The authoritative marker: `app_metadata`, service-role only (D32). The
  // `data` field above lands in user-writable `user_metadata` and is a label,
  // not a boundary.
  await setUserKind(data.user.id, "staff");

  // Idempotent: Supabase intentionally returns a plausible user for an existing
  // address so sign-up cannot enumerate accounts, so this must not mint a
  // second org on a repeat submission.
  await ensureFirstOrgUnlessInvited(data.user.id, email, name);

  // No session means email confirmation is on and the user must click through.
  // Say so plainly rather than implying they are signed in.
  return NextResponse.json(
    { ok: true, emailConfirmationRequired: data.session === null },
    { status: 201 },
  );
});
