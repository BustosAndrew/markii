import { NextResponse } from "next/server";
import { handler, shopperBadRequest, shopperError } from "@/lib/api";
import { setUserKind } from "@/lib/auth/admin";
import { consumeAuthLimit, shopperRateLimited } from "@/lib/auth/rate-limits";
import { signSiteRef } from "@/lib/auth/site-ref";
import { ensureCustomerForShopper, readCredentialBody } from "@/lib/auth/shopper";
import { loadStore } from "@/lib/commerce/cart";
import { refuseExampleSignIn } from "@/lib/example-store";
import { shopperLanguage } from "@/lib/i18n/cart";
import type { ShopperErrorId } from "@/lib/i18n/errors";
import { shopperMessage, shopperWords } from "@/lib/i18n/error-language";
import { storefrontUrl } from "@/lib/queries";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { credentialsSchema } from "@/lib/validation";

/**
 * `POST /api/auth/sign-up` on a storefront host (§18.3) — a **shopper** account.
 *
 * Deliberately a separate route from `/api/auth/sign-up`, not a shared one with
 * a flag. The two differ in what they create (a customer record for one store
 * versus an organization), in which `user_kind` they stamp, and in which host
 * the cookie lands on. A single route taking a "kind" parameter would put the
 * staff/shopper boundary in a request body — the one place an attacker controls.
 *
 * Runs server-side (D30): the cookie is written by the `setAll` adapter in
 * `lib/supabase/server.ts`, which stamps `httpOnly` and **no `domain`**, so the
 * session stays on this storefront host and never reaches the dashboard.
 */
/** Supabase Auth error codes a shopper can act on, and how each is said. */
const SUPABASE_SIGN_UP_REFUSALS: Record<string, ShopperErrorId> = {
  user_already_exists: "signUpEmailTaken",
  email_exists: "signUpEmailTaken",
  weak_password: "passwordTooWeak",
  email_address_invalid: "enterValidCredentials",
  validation_failed: "enterValidCredentials",
  over_email_send_rate_limit: "tooManyAttemptsLater",
  over_request_rate_limit: "tooManyAttemptsLater",
};

export const POST = handler(async (req, { params }) => {
  const { site: slug } = await params;
  const site = await loadStore(slug);
  refuseExampleSignIn(site);

  const { values, isFormPost } = await readCredentialBody(req);
  const language = await shopperLanguage(site);
  // Back to the account page in the language the form was posted from (D55).
  const account = `${storefrontUrl(site)}${language ? `/${language}` : ""}/account`;
  const fail = (message: string) =>
    NextResponse.redirect(`${account}?error=${encodeURIComponent(message)}`, { status: 303 });

  /**
   * Counted before validation, per address and per email domain (G12). A
   * shopper sign-up sends confirmation mail from the **merchant's** sending
   * identity (§24), so a script pointed at this form spends the merchant's
   * reputation — and SES measures bounces across the whole account, so one
   * store's flood can cost every store its receipts.
   */
  const limit = await consumeAuthLimit("signUp", req, values.email);
  if (!limit.allowed) {
    const refusal = shopperRateLimited(limit);
    if (isFormPost) return fail(await shopperMessage(site, refusal));
    throw refusal;
  }

  const parsed = credentialsSchema.safeParse(values);
  if (!parsed.success) {
    /**
     * The password's own two rules by name, so they can be said in the
     * shopper's language (D55); anything else — an address zod rejects — is the
     * general sentence rather than zod's English.
     */
    const issue = parsed.error.issues[0];
    const id: ShopperErrorId =
      issue?.path[0] !== "password"
        ? "enterValidCredentials"
        : issue.code === "too_small"
          ? "passwordTooShort"
          : "passwordTooLong";
    if (isFormPost) return fail(await shopperWords(site, id));
    throw shopperBadRequest(id);
  }
  const { email, password } = parsed.data;

  const supabase = await getSupabaseServerClient();
  if (!supabase) {
    throw shopperError("INTERNAL", 503, "accountsNotConfigured");
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${storefrontUrl(site)}/account`,
      /**
       * Lands in user-writable `user_metadata`, so it is a label rather than a
       * boundary — `setUserKind` below writes the authoritative copy into
       * `app_metadata`, which only the service role can set.
       *
       * `site_ref` is the exception, and it exists because of an ordering
       * problem: Supabase fires the Send Email Hook *inside* this `signUp` call,
       * before the `app_metadata` stamp below has run — so the confirmation
       * email would otherwise route to the staff stream and reach the shopper
       * branded Markii rather than as their merchant. The ref is HMAC-signed,
       * so living in writable metadata does not make it forgeable (§24).
       */
      data: {
        signup_kind: "customer",
        site_ref: signSiteRef(site.id),
        /**
         * The storefront language they signed up in (D55), so their account
         * mail is written in it — confirmation first, which the hook sends
         * inside this very call. Wording only; the hook re-checks it against
         * the store's languages (`shopperMailLanguage`).
         */
        ...(language ? { lang: language } : {}),
      },
    },
  });

  if (error) {
    /**
     * Supabase's refusals by their `code`, so they can be said in the
     * shopper's language (D55). One it does not name is logged with its own
     * text and told as the general "did not complete" — never passed through
     * in English, and never a sentence that claims more than is known.
     */
    const id = SUPABASE_SIGN_UP_REFUSALS[error.code ?? ""];
    if (!id) console.warn("[auth] unrecognised sign-up refusal", error.code, error.message);
    const wordedId: ShopperErrorId = id ?? "signUpIncomplete";
    if (isFormPost) return fail(await shopperWords(site, wordedId));
    throw wordedId === "tooManyAttemptsLater"
      ? shopperError("RATE_LIMITED", 429, wordedId)
      : shopperBadRequest(wordedId);
  }
  if (!data.user) {
    if (isFormPost) return fail(await shopperWords(site, "signUpIncomplete"));
    throw shopperBadRequest("signUpIncomplete");
  }

  /**
   * The authoritative marker (D32). Without it `userKindOf` treats the account
   * as **staff** — absence means staff by design — and a shopper would be
   * refused by the storefront while being structurally valid for the dashboard,
   * where the membership lookup is what actually stops them.
   */
  // The site is stamped alongside the kind so auth mail can find the merchant
  // whose domain it must send from (§24 Send Email Hook).
  await setUserKind(data.user.id, "customer", site.id);

  /**
   * Creates or links the customer record for *this* store. Returns null while
   * the address is unconfirmed, which is what stops a sign-up claiming a
   * stranger's guest order history by typing their email.
   */
  const customer = await ensureCustomerForShopper(site.id, data.user);

  if (isFormPost) {
    // Confirmation pending is not an error, but it is not "you are in" either —
    // the page needs to say which one happened.
    const note =
      data.session === null
        ? "?notice=" + encodeURIComponent(await shopperWords(site, "checkEmailToConfirm"))
        : "";
    return NextResponse.redirect(`${account}${note}`, { status: 303 });
  }

  return NextResponse.json(
    {
      ok: true,
      emailConfirmationRequired: data.session === null,
      /** False until the address is confirmed — say so rather than implying linkage. */
      accountLinked: customer !== null,
    },
    { status: 201 },
  );
});
