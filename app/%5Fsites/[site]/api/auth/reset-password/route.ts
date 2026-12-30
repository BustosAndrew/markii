import { after, NextResponse } from "next/server";
import { handler, shopperBadRequest } from "@/lib/api";
import { consumeAuthLimit, shopperRateLimited } from "@/lib/auth/rate-limits";
import { readCredentialBody } from "@/lib/auth/shopper";
import { sendShopperReset } from "@/lib/auth/shopper-password";
import { loadStore } from "@/lib/commerce/cart";
import { refuseExampleSignIn } from "@/lib/example-store";
import { shopperLanguage } from "@/lib/i18n/cart";
import { shopperMessage, shopperWords } from "@/lib/i18n/error-language";
import { storefrontUrl } from "@/lib/queries";
import { emailOnlySchema } from "@/lib/validation";

/**
 * `POST /api/auth/reset-password` on a storefront host (§18.3, D72): mails a
 * shopper a link to choose a new password.
 *
 * **The same answer for every address**, known or not, or this form says who
 * shops here. Counted like the merchants' own (G12): each one is mail sent on
 * the store's name.
 */
export const POST = handler(async (req, { params }) => {
  const { site: slug } = await params;
  const site = await loadStore(slug);
  refuseExampleSignIn(site);
  const { values, isFormPost } = await readCredentialBody(req);
  const language = await shopperLanguage(site);
  const back = (kind: "error" | "notice", message: string) =>
    NextResponse.redirect(
      `${storefrontUrl(site)}${language ? `/${language}` : ""}/account/reset?${kind}=${encodeURIComponent(message)}`,
      { status: 303 },
    );

  const limit = await consumeAuthLimit("passwordReset", req, values.email);
  if (!limit.allowed) {
    const refusal = shopperRateLimited(limit);
    if (isFormPost) return back("error", await shopperMessage(site, refusal));
    throw refusal;
  }

  const parsed = emailOnlySchema.safeParse(values);
  if (!parsed.success) {
    if (isFormPost) return back("error", await shopperWords(site, "enterValidEmail"));
    throw shopperBadRequest("enterValidEmail");
  }

  after(() =>
    sendShopperReset(site, parsed.data.email, language).catch((e) => console.error("[shopper-auth] reset failed", e)),
  );
  return isFormPost ? back("notice", await shopperWords(site, "resetLinkSent")) : NextResponse.json({ ok: true });
});
