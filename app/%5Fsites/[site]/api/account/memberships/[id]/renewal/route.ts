import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { badRequest, handler, shopperBadRequest, shopperNotFound, shopperUnauthorized } from "@/lib/api";
import { currentCustomerId } from "@/lib/auth/shopper";
import { loadStore } from "@/lib/commerce/cart";
import { cancelMembershipRenewal, endMembershipSubscription } from "@/lib/commerce/membership-billing";
import { customerMemberships, customers, db, membershipTiers } from "@/lib/db";
import { shopperLanguage } from "@/lib/i18n/cart";
import { shopperDate, shopperWords } from "@/lib/i18n/error-language";
import { getIntegration } from "@/lib/integrations";
import { accountToStop } from "@/lib/payments/accounts";
import { storefrontUrl } from "@/lib/queries";

/**
 * `DELETE /_sites/{slug}/api/account/memberships/{id}/renewal` (§18.9) — the
 * member stops their own subscription.
 *
 * **POST** accepts the same action for plain HTML forms (no JS on `/account`).
 * Form posts redirect with 303; JSON clients keep using DELETE.
 */

async function cancelRenewal(slug: string, id: string) {
  const site = await loadStore(slug);

  const membershipId = Number.parseInt(id, 10);
  if (!Number.isInteger(membershipId) || membershipId <= 0) {
    throw badRequest("membership id must be a number");
  }

  const customerId = await currentCustomerId(site.id);
  if (customerId === null) throw shopperUnauthorized("signInManageMembership");

  const [membership] = await db
    .select({
      id: customerMemberships.id,
      tierName: membershipTiers.name,
      endsAt: customerMemberships.endsAt,
      subscriptionId: customerMemberships.stripeSubscriptionId,
      stripeAccountId: customerMemberships.stripeAccountId,
      renewalCanceledAt: customerMemberships.renewalCanceledAt,
      renewalFailedAt: customerMemberships.renewalFailedAt,
    })
    .from(customerMemberships)
    .innerJoin(customers, eq(customers.id, customerMemberships.customerId))
    .innerJoin(membershipTiers, eq(membershipTiers.id, customerMemberships.tierId))
    .where(
      and(
        eq(customerMemberships.id, membershipId),
        eq(customerMemberships.customerId, customerId),
        eq(customers.siteId, site.id),
      ),
    )
    .limit(1);

  if (!membership) throw shopperNotFound("membershipNotFound");

  if (!membership.subscriptionId) {
    throw shopperBadRequest("membershipOneOff", { tier: membership.tierName });
  }

  if (membership.renewalCanceledAt) {
    return {
      canceled: true as const,
      alreadyCanceled: true as const,
      accessEndsAt: membership.endsAt?.toISOString() ?? null,
      message: await shopperWords(site, "renewalAlreadyStopped"),
      tierName: membership.tierName,
    };
  }

  const accountId = accountToStop(await getIntegration(site.orgId, "stripe"), membership.stripeAccountId);
  if (!accountId) {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "renewalUnavailable"),
          details: {
            resolution: "Contact the store owner — their payment connection is unavailable.",
          },
        },
      },
      { status: 409 },
    );
  }

  /**
   * With a payment owed, stopping at the end of Stripe's period is not stopping:
   * that period is the unpaid one, and Stripe would go on trying the card for it
   * (D74). Ending it now costs them nothing, since what they paid for is on our
   * own row.
   */
  const unpaid = membership.renewalFailedAt !== null;
  const stopped = unpaid
    ? await endMembershipSubscription(accountId, membership.subscriptionId)
    : await cancelMembershipRenewal(accountId, membership.subscriptionId);
  if (!stopped.ok) {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: await shopperWords(site, "renewalRefused"),
          details: { reason: stopped.message },
        },
      },
      { status: 409 },
    );
  }

  const now = new Date();
  await db
    .update(customerMemberships)
    .set({ renewalCanceledAt: now, updatedAt: now })
    .where(eq(customerMemberships.id, membership.id));

  const periodEnd = "currentPeriodEnd" in stopped ? (stopped.currentPeriodEnd as Date | null) : null;
  const paidUntil = periodEnd ?? membership.endsAt;
  const accessEndsAt = paidUntil && paidUntil > now ? paidUntil : null;

  return {
    canceled: true as const,
    alreadyCanceled: false as const,
    accessEndsAt: accessEndsAt?.toISOString() ?? null,
    message: accessEndsAt
      ? await shopperWords(site, "renewalStoppedUntil", {
          tier: membership.tierName,
          date: await shopperDate(site, accessEndsAt),
        })
      : await shopperWords(site, "renewalStopped", { tier: membership.tierName }),
    tierName: membership.tierName,
  };
}

export const DELETE = handler(async (_req, { params }) => {
  const { site: slug, id } = await params;
  const result = await cancelRenewal(slug, id);
  if (result instanceof NextResponse) return result;
  return NextResponse.json(result);
});

/** Form-friendly cancel for the SSR account page (no client island). */
export const POST = handler(async (req, { params }) => {
  const { site: slug, id } = await params;
  const accept = req.headers.get("accept") ?? "";
  const isForm =
    (req.headers.get("content-type") ?? "").includes(
      "application/x-www-form-urlencoded",
    ) || !accept.includes("application/json");

  const result = await cancelRenewal(slug, id);

  /**
   * Back to the account page the form was on — the store's own address, in the
   * language it was posted from (D55). This resolved `/account` against the
   * request URL, which dropped the language and, on a path-addressed store,
   * the store itself.
   */
  const account = async () => {
    const site = await loadStore(slug);
    const language = await shopperLanguage(site);
    return { site, url: `${storefrontUrl(site)}${language ? `/${language}` : ""}/account` };
  };

  if (result instanceof NextResponse) {
    if (!isForm) return result;
    const body = await result.json().catch(() => null);
    const { site, url } = await account();
    const message =
      typeof body?.error?.message === "string"
        ? body.error.message
        : await shopperWords(site, "couldNotCancelRenewal");
    return NextResponse.redirect(`${url}?error=${encodeURIComponent(message)}`, 303);
  }

  if (isForm) {
    const { url } = await account();
    return NextResponse.redirect(`${url}?notice=${encodeURIComponent(result.message)}`, 303);
  }
  return NextResponse.json(result);
});
