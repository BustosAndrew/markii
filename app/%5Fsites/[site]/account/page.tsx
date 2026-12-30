import type { Metadata } from "next";
import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { ExampleSignIn } from "@/components/storefront/example-sign-in";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { currentCustomer } from "@/lib/auth/shopper";
import { accessEndsAt, membershipColumns, membershipStatus } from "@/lib/commerce/memberships";
import { customerMemberships, db, membershipTiers } from "@/lib/db";
import { EXAMPLE_SHOPPER, exampleOrders, exampleSignedIn, isExampleStore } from "@/lib/example-store";
import { loadSite, storefrontHalted } from "@/lib/storefront";
import { orderStatus } from "@/lib/storefront/order-status";
import { shopperDays } from "@/lib/storefront/shopper-dates";
import { shopperOrders } from "@/lib/storefront/shopper-orders";
import { formatPrice } from "@markii/renderer/format";
import { fill } from "@markii/renderer/i18n";

type Props = {
  params: Promise<{ site: string }>;
  searchParams: Promise<{ error?: string; notice?: string; page?: string; order?: string; step?: string }>;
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
 * `/account` on a storefront host (§18.3, §18.9) — sign in, see orders and
 * memberships, cancel renewal, change password.
 *
 * **No JavaScript — plain `<form method="post">`.** Cart / variant / checkout
 * are the only sanctioned storefront islands.
 *
 * **`status` and `renews` are shown apart.** Access and billing are different
 * questions — a cancelled membership stays active until `accessEndsAt`.
 */
export default async function AccountPage({ params, searchParams }: Props) {
  const { site: siteSlug } = await params;
  const { error, notice, page: rawPage, order: returnOrder, step } = await searchParams;
  const data = await loadSite(siteSlug);
  if (!data) notFound();
  const { site, baseUrl } = data;
  if (storefrontHalted(data)) notFound();

  const example = isExampleStore(site);
  const customer = example ? ((await exampleSignedIn()) ? EXAMPLE_SHOPPER : null) : await currentCustomer(site.id);

  const rows = customer && !example
    ? await db
        .select({
          id: customerMemberships.id,
          tierId: customerMemberships.tierId,
          name: membershipTiers.name,
          ...membershipColumns,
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

  const page = /^[1-9]\d{0,3}$/.test(rawPage ?? "") ? Number(rawPage) : 1;
  const bought = example ? { orders: exampleOrders().map((o) => o.order), more: false } : customer ? await shopperOrders(site.id, customer.id, page) : { orders: [], more: false };

  const now = new Date();
  const a = data.labels.account;
  const day = await shopperDays(data.locale);
  const statusLabel = { active: a.statusActive, expired: a.statusExpired, revoked: a.statusRevoked, scheduled: a.statusScheduled };

  return (
    <ThemeRoot themeId={site.themeId ?? "studio"} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} minimal />
      <main className="sf-main sf-account">
        <h1 className="sf-title">{data.labels.account.yourAccount}</h1>

        {error ? (
          <p className="sf-gate sf-gate-locked" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="sf-gate">{notice}</p> : null}

        {example && customer ? (
          <p className="sf-gate">
            {step === "ready" ? "The account is ready. " : ""}This is an example account, with a few orders already in it.
          </p>
        ) : null}

        {customer ? (
          <>
            <div className="sf-account-top">
              <p className="sf-muted">{fill(data.labels.account.signedInAs, { email: customer.email })}</p>
              <form method="post" action={example ? `${baseUrl}/api/example-account` : `${baseUrl}/api/auth/sign-out`}>
                <button type="submit" {...(example ? { name: "do", value: "sign-out" } : {})}>
                  {a.signOut}
                </button>
              </form>
            </div>

            <div className="sf-split sf-split-wide">
              <section>
                <h2>{a.orders}</h2>
                {bought.orders.length === 0 ? (
                  <p>{a.noOrders}</p>
                ) : (
                  <ul className="sf-list">
                    {bought.orders.map((o) => (
                      <li key={o.id}>
                        <div>
                          <a href={`${baseUrl}/account/orders/${o.number}`}>{fill(a.order, { id: o.number })}</a>
                          <p className="sf-muted">
                            {[
                              day(o.createdAt),
                              ...orderStatus(o, a),
                            ].join(" · ")}
                          </p>
                        </div>
                        <span>{formatPrice(o.amountCents, o.currency, data.locale)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {page > 1 || bought.more ? (
                  <p>
                    {page > 1 ? <a href={`${baseUrl}/account?page=${page - 1}`}>{a.newerOrders}</a> : null}
                    {page > 1 && bought.more ? " · " : null}
                    {bought.more ? <a href={`${baseUrl}/account?page=${page + 1}`}>{a.olderOrders}</a> : null}
                  </p>
                ) : null}
              </section>

              <div>
                <section className="sf-panel">
                  <h2>{data.labels.account.memberships}</h2>
                  {rows.length === 0 ? (
                    <p>{data.labels.account.noMemberships}</p>
                  ) : (
                    <ul className="sf-list">
                      {rows.map((m) => {
                        const status = membershipStatus(m, now);
                        const renews =
                          Boolean(m.stripeSubscriptionId) && m.renewalCanceledAt === null;
                        /** Cancelling ends any grace, so it promises only what is paid for. */
                        const paidUntil = m.endsAt && m.endsAt > now ? day(m.endsAt) : null;
                        /** Days of grace are named only once a payment is owed: until then the paid date is the one that matters. */
                        const accessEndDate = accessEndsAt(m);
                        const accessEnds =
                          (m.renewalFailedAt ? null : paidUntil) ?? (accessEndDate ? day(accessEndDate) : null);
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
                              {renews && m.renewalFailedAt ? (
                                <p className="sf-gate sf-gate-locked">
                                  {a.renewalFailed}{" "}
                                  <a href={`${baseUrl}/api/account/memberships/${m.id}/pay`}>{a.payNow}</a>
                                </p>
                              ) : null}
                              {renews ? (
                                <form
                                  className="sf-form"
                                  method="post"
                                  action={`${baseUrl}/api/account/memberships/${m.id}/renewal`}
                                >
                                  <button type="submit">
                                    {paidUntil ? fill(a.cancelRenewalKeep, { date: paidUntil }) : a.cancelRenewal}
                                  </button>
                                </form>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {example ? null : (
                  <section className="sf-panel">
                    <h2>{a.changePassword}</h2>
                    <form className="sf-form" method="post" action={`${baseUrl}/api/auth/update-password`}>
                      <label htmlFor="current-password">{a.currentPassword}</label>
                      <input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required />
                      <label htmlFor="new-password">{a.newPassword}</label>
                      <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
                      <button type="submit">{a.savePassword}</button>
                    </form>
                  </section>
                )}
              </div>
            </div>
          </>
        ) : example ? (
          <ExampleSignIn storeName={site.name} accountHref={`${baseUrl}/account`} confirming={step === "confirm"} labels={a} />
        ) : (
          <>
            <p>{data.labels.account.signInPrompt}</p>

            <div className="sf-split">
              <section className="sf-panel">
                <h2>{data.labels.account.signIn}</h2>
                <form className="sf-form" method="post" action={`${baseUrl}/api/auth/sign-in`}>
                  {/* They were opening one of their orders: the route takes them back to it. */}
                  {returnOrder ? <input type="hidden" name="order" value={returnOrder} /> : null}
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
                <p>
                  <a href={`${baseUrl}/account/reset`}>{a.forgotPassword}</a>
                </p>
              </section>

              <section className="sf-panel">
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
              </section>
            </div>
          </>
        )}
      </main>
      <StoreFooter data={data} minimal />
    </ThemeRoot>
  );
}
