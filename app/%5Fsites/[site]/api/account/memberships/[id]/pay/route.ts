import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { currentCustomerId } from "@/lib/auth/shopper";
import { invoicePaymentPage } from "@/lib/commerce/membership-billing";
import { loadStore } from "@/lib/commerce/cart";
import { customerMemberships, db } from "@/lib/db";
import { shopperLanguage } from "@/lib/i18n/cart";
import { shopperWords } from "@/lib/i18n/error-language";
import { paymentAccount } from "@/lib/payments/accounts";
import { storefrontUrl } from "@/lib/queries";

/**
 * `GET /_sites/{slug}/api/account/memberships/{id}/pay` (§18.9, D73) — sends a
 * signed-in member to Stripe's page for the renewal payment that failed.
 *
 * A plain link from `/account`, so every refusal goes back there rather than
 * answering JSON to a browser. It charges nothing and changes nothing here: the
 * payment arrives as `invoice.paid`, like any renewal.
 */
export const GET = handler(async (_req, { params }) => {
  const { site: slug, id } = await params;
  const site = await loadStore(slug);
  const language = await shopperLanguage(site);
  const account = `${storefrontUrl(site)}${language ? `/${language}` : ""}/account`;
  const back = async (word?: "nothingToPay" | "payPageUnavailable") =>
    NextResponse.redirect(word ? `${account}?error=${encodeURIComponent(await shopperWords(site, word))}` : account, 303);

  const customerId = await currentCustomerId(site.id);
  if (customerId === null) return back();
  if (!/^[1-9]\d{0,8}$/.test(id)) return back("nothingToPay");

  const [membership] = await db
    .select({ invoiceId: customerMemberships.renewalFailedInvoiceId, stripeAccountId: customerMemberships.stripeAccountId })
    .from(customerMemberships)
    .where(
      and(
        eq(customerMemberships.id, Number(id)),
        eq(customerMemberships.customerId, customerId),
        isNull(customerMemberships.renewalCanceledAt),
        isNull(customerMemberships.revokedAt),
      ),
    )
    .limit(1);
  if (!membership?.invoiceId) return back("nothingToPay");

  const accountId = await paymentAccount(site.orgId, membership.stripeAccountId);
  if (!accountId) return back("payPageUnavailable");
  const page = await invoicePaymentPage(accountId, membership.invoiceId);
  if (!page.ok) return back("payPageUnavailable");
  return page.url ? NextResponse.redirect(page.url, 303) : back("nothingToPay");
});
