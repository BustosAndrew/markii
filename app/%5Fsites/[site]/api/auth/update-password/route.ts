import { NextResponse } from "next/server";
import { handler, shopperBadRequest, shopperError, shopperUnauthorized } from "@/lib/api";
import { consumeAuthLimit, shopperRateLimited } from "@/lib/auth/rate-limits";
import { ensureCustomerForShopper, getShopperUser, readCredentialBody } from "@/lib/auth/shopper";
import { setShopperPassword } from "@/lib/auth/shopper-password";
import { loadStore } from "@/lib/commerce/cart";
import { refuseExampleSignIn } from "@/lib/example-store";
import { shopperLanguage } from "@/lib/i18n/cart";
import type { ShopperErrorId } from "@/lib/i18n/errors";
import { shopperMessage, shopperWords } from "@/lib/i18n/error-language";
import { storefrontUrl } from "@/lib/queries";
import { passwordSchema } from "@/lib/validation";

/**
 * `POST /api/auth/update-password` on a storefront host (§18.3, D72).
 *
 * `{ token, password }` from the emailed link, or `{ currentPassword, password }`
 * from a signed-in shopper. **A session alone is not enough** for the second: a
 * browser left open would let whoever finds it keep the account.
 */
export const POST = handler(async (req, { params }) => {
  const { site: slug } = await params;
  const site = await loadStore(slug);
  refuseExampleSignIn(site);
  const { values, isFormPost } = await readCredentialBody(req);
  const language = await shopperLanguage(site);
  const account = `${storefrontUrl(site)}${language ? `/${language}` : ""}/account`;
  const token = typeof values.token === "string" && values.token ? values.token : null;

  /** Back to the form it came from, with a link that still works when there was one. */
  const back = (message: string, link = token) =>
    NextResponse.redirect(
      `${account}${token ? "/reset" : ""}?${link ? `token=${encodeURIComponent(link)}&` : ""}error=${encodeURIComponent(message)}`,
      { status: 303 },
    );

  const user = token ? null : await getShopperUser();
  // Counted before anything is checked. By link there is no address to count, only the caller's.
  const limit = await consumeAuthLimit("signIn", req, user?.email);
  if (!limit.allowed) {
    const refusal = shopperRateLimited(limit);
    if (isFormPost) return back(await shopperMessage(site, refusal));
    throw refusal;
  }
  if (!token && !user?.email) {
    if (isFormPost) return NextResponse.redirect(account, { status: 303 });
    throw shopperUnauthorized("signInFirst");
  }

  // Our own rules first: a link is spent by trying it, and a short password is not worth one.
  const parsed = passwordSchema.safeParse(values.password);
  if (!parsed.success) {
    const id: ShopperErrorId = String(values.password ?? "").length < 8 ? "passwordTooShort" : "passwordTooLong";
    if (isFormPost) return back(await shopperWords(site, id));
    throw shopperBadRequest(id);
  }

  const result = await setShopperPassword(
    token ? { token } : { email: user!.email!, currentPassword: String(values.currentPassword ?? "") },
    parsed.data,
  );
  if (!result.ok) {
    if (result.reason === "not_configured") throw shopperError("INTERNAL", 503, "accountsNotConfigured");
    const id: ShopperErrorId =
      result.reason === "bad_link" ? "resetLinkInvalid" : result.reason === "wrong_password" ? "currentPasswordWrong" : "passwordTooWeak";
    if (isFormPost) return back(await shopperWords(site, id), "token" in result ? result.token : null);
    if (result.reason === "refused") throw shopperBadRequest(id, {}, result.token ? { token: result.token } : undefined);
    throw shopperBadRequest(id);
  }

  // Opening the link proved the address, which is what ties them to their record here.
  await ensureCustomerForShopper(site.id, result.user);
  if (isFormPost) {
    return NextResponse.redirect(`${account}?notice=${encodeURIComponent(await shopperWords(site, "passwordChanged"))}`, { status: 303 });
  }
  return NextResponse.json({ ok: true });
});
