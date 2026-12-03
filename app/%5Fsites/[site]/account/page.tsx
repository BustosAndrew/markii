import type { Metadata } from "next";
import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { currentCustomer } from "@/lib/auth/shopper";
import { membershipStatus } from "@/lib/commerce/memberships";
import { customerMemberships, db, membershipTiers } from "@/lib/db";
import { loadSite, storefrontHalted } from "@/lib/storefront";
import { fill } from "@markii/renderer/i18n";

type Props = {
  params: Promise<{ site: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
};

export async function generateMetadata({
  params,
}: {
  params: Props["params"];
}): Promise<Metadata> {
  const { site: siteSlug } = await params;
  const data = await loadSite(siteSlug);
  if (!data) return {};
  return {
    title: `${data.labels.account.title} — ${data.site.name}`,
    robots: { index: false, follow: false },
  };
}

/**
 * `/account` on a storefront host (§18.3, §18.9) — sign in, see memberships,
 * cancel renewal.
 *
 * **No JavaScript — plain `<form method="post">`.** Cart / variant / checkout
 * are the only sanctioned storefront islands.
 *
 * **`status` and `renews` are shown apart.** Access and billing are different
 * questions — a cancelled membership stays active until `accessEndsAt`.
 */
export default async function AccountPage({ params, searchParams }: Props) {
  const { site: siteSlug } = await params;
  const { error, notice } = await searchParams;
  const data = await loadSite(siteSlug);
  if (!data) notFound();
  const { site, baseUrl } = data;
  if (storefrontHalted(data)) notFound();

  const customer = await currentCustomer(site.id);

  const rows = customer
    ? await db
        .select({
          id: customerMemberships.id,
          tierId: customerMemberships.tierId,
          name: membershipTiers.name,
          startsAt: customerMemberships.startsAt,
          endsAt: customerMemberships.endsAt,
          revokedAt: customerMemberships.revokedAt,
          stripeSubscriptionId: customerMemberships.stripeSubscriptionId,
          renewalCanceledAt: customerMemberships.renewalCanceledAt,
        })
        .from(customerMemberships)
        .innerJoin(membershipTiers, eq(membershipTiers.id, customerMemberships.tierId))
        .where(
          and(
            eq(customerMemberships.customerId, customer.id),
            eq(membershipTiers.siteId, site.id),
          ),
        )
        .orderBy(desc(customerMemberships.startsAt))
    : [];

  const now = new Date();
  const a = data.labels.account;
  const statusLabel = { active: a.statusActive, expired: a.statusExpired, revoked: a.statusRevoked, scheduled: a.statusScheduled };

  return (
    <ThemeRoot themeId={site.themeId ?? "studio"} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} minimal />
      <main className="sf-main">
        <h1 className="sf-title">{data.labels.account.yourAccount}</h1>

        {error ? (
          <p className="sf-gate sf-gate-locked" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="sf-gate">{notice}</p> : null}

        {customer ? (
          <>
            <p className="sf-muted">{fill(data.labels.account.signedInAs, { email: customer.email })}</p>

            <h2>{data.labels.account.memberships}</h2>
            {rows.length === 0 ? (
              <p>{data.labels.account.noMemberships}</p>
            ) : (
              <ul className="sf-list">
                {rows.map((m) => {
                  const status = membershipStatus(m, now);
                  const renews =
                    Boolean(m.stripeSubscriptionId) && m.renewalCanceledAt === null;
                  const accessEnds = m.endsAt
                    ? m.endsAt.toISOString().slice(0, 10)
                    : null;
                  return (
                    <li key={m.id}>
                      <div>
                        <strong>{m.name}</strong>
                        <p className="sf-muted">
                          {fill(a.access, { status: statusLabel[status] })}
                          {" · "}
                          {accessEnds
                            ? fill(status === "expired" ? a.endedOn : a.accessThrough, { date: accessEnds })
                            : a.noExpiry}
                        </p>
                        <p className="sf-muted">
                          {fill(a.billing, {
                            state: renews ? a.renewsAutomatically : m.stripeSubscriptionId ? a.willNotRenew : a.oneOff,
                          })}
                        </p>
                        {renews ? (
                          <form
                            className="sf-form"
                            method="post"
                            action={`${baseUrl}/api/account/memberships/${m.id}/renewal`}
                          >
                            <button type="submit">
                              {accessEnds ? fill(a.cancelRenewalKeep, { date: accessEnds }) : a.cancelRenewal}
                            </button>
                          </form>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <form className="sf-form" method="post" action={`${baseUrl}/api/auth/sign-out`}>
              <button type="submit">{data.labels.account.signOut}</button>
            </form>
          </>
        ) : (
          <>
            <p>{data.labels.account.signInPrompt}</p>

            <h2>{data.labels.account.signIn}</h2>
            <form className="sf-form" method="post" action={`${baseUrl}/api/auth/sign-in`}>
              <label htmlFor="signin-email">{data.labels.account.email}</label>
              <input id="signin-email" name="email" type="email" autoComplete="email" required />
              <label htmlFor="signin-password">{data.labels.account.password}</label>
              <input
                id="signin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
              <button type="submit">{data.labels.account.signIn}</button>
            </form>

            <h2>{data.labels.account.createAnAccount}</h2>
            <form className="sf-form" method="post" action={`${baseUrl}/api/auth/sign-up`}>
              <label htmlFor="signup-email">{data.labels.account.email}</label>
              <input id="signup-email" name="email" type="email" autoComplete="email" required />
              <label htmlFor="signup-password">{data.labels.account.password}</label>
              <input
                id="signup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
              />
              <button type="submit">{data.labels.account.createAccount}</button>
            </form>
          </>
        )}
      </main>
      <StoreFooter data={data} minimal />
    </ThemeRoot>
  );
}
