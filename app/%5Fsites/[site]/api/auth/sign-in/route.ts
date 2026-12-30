import { NextResponse } from "next/server";
import { handler, shopperError, shopperUnauthorized } from "@/lib/api";
import { consumeAuthLimit, shopperRateLimited } from "@/lib/auth/rate-limits";
import {
  ensureCustomerForShopper,
  isShopperUser,
  readCredentialBody,
} from "@/lib/auth/shopper";
import { loadStore } from "@/lib/commerce/cart";
import { refuseExampleSignIn } from "@/lib/example-store";
import { shopperLanguage } from "@/lib/i18n/cart";
import { shopperMessage, shopperWords } from "@/lib/i18n/error-language";
import { storefrontUrl } from "@/lib/queries";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { credentialsSchema } from "@/lib/validation";

/**
 * `POST /api/auth/sign-in` on a storefront host (§18.3) — shopper sign-in.
 *
 * **A staff account cannot sign in here, and that is intentional.** One auth
 * user has exactly one `user_kind`, so a merchant cannot also be a shopper on
 * their own store with the same address — they use a different one to test-buy.
 * The alternative, letting a session be either kind depending on which host it
 * was created on, would make the storefront/dashboard boundary depend on request
 * routing rather than on a stamped claim.
 */
export const POST = handler(async (req, { params }) => {
  const { site: slug } = await params;
  const site = await loadStore(slug);
  refuseExampleSignIn(site);

  const { values, isFormPost } = await readCredentialBody(req);
  const language = await shopperLanguage(site);
  // Back to the account page in the language the form was posted from (D55).
  const account = `${storefrontUrl(site)}${language ? `/${language}` : ""}/account`;
  /**
   * An order's page asks for the password again before showing its downloads
   * (D72), by posting here. A number and never a path: a path taken from a form
   * would be somewhere to send people from a page they trust.
   */
  const returnTo = /^\d{1,9}$/.test(values.order ?? "") ? `${account}/orders/${values.order}` : account;

  /**
   * A plain form post gets a redirect, not JSON — there is no JavaScript on the
   * account page to interpret a response body. Failures come back as a query
   * parameter the page renders, which keeps the whole flow inside server-
   * rendered HTML.
   */
  const fail = (message: string) =>
    NextResponse.redirect(`${returnTo}?error=${encodeURIComponent(message)}`, { status: 303 });

  /**
   * Counted before validation and keyed on the caller's address and the
   * submitted email (G12) — the same limiter as the dashboard's sign-in, since
   * a shopper's password is worth the same to a credential-stuffing run as a
   * merchant's, and Supabase sees only Vercel's address either way.
   */
  const limit = await consumeAuthLimit("signIn", req, values.email);
  if (!limit.allowed) {
    const refusal = shopperRateLimited(limit);
    if (isFormPost) return fail(await shopperMessage(site, refusal));
    throw refusal;
  }

  const parsed = credentialsSchema.safeParse(values);
  if (!parsed.success) {
    if (isFormPost) return fail(await shopperWords(site, "enterValidCredentials"));
    throw shopperUnauthorized("invalidCredentials");
  }
  const { email, password } = parsed.data;

  const supabase = await getSupabaseServerClient();
  if (!supabase) {
    throw shopperError("INTERNAL", 503, "accountsNotConfigured");
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    // One message for a wrong password and an unknown address alike — telling
    // them apart turns this form into an account-enumeration oracle, which on a
    // storefront also leaks who shops here.
    if (isFormPost) return fail(await shopperWords(site, "invalidCredentialsForm"));
    throw shopperUnauthorized("invalidCredentials");
  }

  if (!isShopperUser(data.user)) {
    /**
     * A staff session must not be left behind on a storefront host. Sign the
     * user back out before refusing, or the cookie the adapter just wrote would
     * sit on the shop's origin — exactly where merchant custom code runs.
     */
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.error("[shopper-auth] failed to clear a staff session", e);
    }
    if (isFormPost) return fail(await shopperWords(site, "invalidCredentialsForm"));
    throw shopperUnauthorized("invalidCredentials");
  }

  const customer = await ensureCustomerForShopper(site.id, data.user);

  if (isFormPost) return NextResponse.redirect(returnTo, { status: 303 });

  return NextResponse.json({
    ok: true,
    /**
     * False when the address is not confirmed yet: the shopper is signed in but
     * holds no customer record here, so memberships and order history will read
     * as empty. Saying so beats rendering an account page that looks wiped.
     */
    accountLinked: customer !== null,
  });
});
