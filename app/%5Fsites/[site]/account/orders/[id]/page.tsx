import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { addressLines } from "@/lib/address";
import { currentCustomer, getShopperUser } from "@/lib/auth/shopper";
import { shopperTypedPasswordRecently } from "@/lib/auth/shopper-password";
import { deliveryForOrder } from "@/lib/commerce/delivery";
import { EXAMPLE_SHOPPER, exampleOrder, exampleSignedIn, isExampleStore } from "@/lib/example-store";
import { db } from "@/lib/db";
import { translateOrderLines } from "@/lib/i18n/cart";
import { loadSite, storefrontHalted } from "@/lib/storefront";
import { orderStatus, webLink } from "@/lib/storefront/order-status";
import { shopperDays } from "@/lib/storefront/shopper-dates";
import { shopperOrder } from "@/lib/storefront/shopper-orders";
import { formatPrice } from "@markii/renderer/format";
import { fill } from "@markii/renderer/i18n";

type Props = {
  params: Promise<{ site: string; id: string }>;
  searchParams: Promise<{ error?: string }>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { site: slug, id } = await params;
  const data = await loadSite(slug);
  if (!data) return {};
  return { title: `${fill(data.labels.account.order, { id })} — ${data.site.name}`, robots: { index: false, follow: false } };
}

/**
 * `/account/orders/{number}` (§18.3, D72): one order, for the shopper whose it is, by the
 * number they know it by (D167). An order from before that has its id as its number, so old links work.
 *
 * **Downloads and licence keys wait for a password typed in the last 15
 * minutes** (D40). They are the only things here someone could carry off from a
 * browser left signed in; the rest is a list of what was bought.
 */
export default async function OrderPage({ params, searchParams }: Props) {
  const { site: slug, id } = await params;
  const { error } = await searchParams;
  const data = await loadSite(slug);
  if (!data || storefrontHalted(data) || !/^[1-9]\d{0,8}$/.test(id)) notFound();
  const { site, baseUrl, locale } = data;
  const a = data.labels.account;
  const c = data.labels.cart;

  const example = isExampleStore(site);
  const customer = example ? ((await exampleSignedIn()) ? EXAMPLE_SHOPPER : null) : await currentCustomer(site.id);
  if (!customer) redirect(`${baseUrl}/account?order=${id}${error ? `&error=${encodeURIComponent(error)}` : ""}`);
  const found = example ? exampleOrder(Number(id)) : await shopperOrder(site.id, customer.id, Number(id));
  if (!found) notFound();

  const { order, shipments } = found;
  const lines = await translateOrderLines(site.id, data.lang === data.defaultLanguage ? null : data.lang, found.lines);
  const delivery = example ? { downloads: [], licenceKeys: [], licenceKeysOwed: 0 } : await deliveryForOrder(db, order.id, baseUrl);
  const hasGoods = delivery.downloads.length > 0 || delivery.licenceKeys.length > 0;
  const unlocked = hasGoods && (await shopperTypedPasswordRecently());
  const email = (await getShopperUser())?.email;

  const price = (minor: number) => formatPrice(minor, order.currency, locale);
  const day = await shopperDays(locale);
  const totals: [string, string][] = [
    [c.subtotal, price(order.subtotalMinor)],
    ...(order.discountMinor > 0 ? [[c.discount, `−${price(order.discountMinor)}`] as [string, string]] : []),
    ...(order.shippingMinor > 0 ? [[c.shipping, price(order.shippingMinor)] as [string, string]] : []),
    ...(order.taxMinor > 0 ? [[c.tax, price(order.taxMinor)] as [string, string]] : []),
  ];

  return (
    <ThemeRoot themeId={site.themeId ?? "studio"} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} minimal />
      <main className="sf-main sf-account">
        <p className="sf-crumb">
          <a href={`${baseUrl}/account`}>{a.backToAccount}</a>
        </p>
        <h1 className="sf-title">{fill(a.order, { id: order.number })}</h1>
        <p className="sf-muted">
          {[fill(a.orderPlaced, { date: day(order.createdAt) }), ...orderStatus(order, a)].join(" · ")}
        </p>
        {error ? (
          <p className="sf-gate sf-gate-locked" role="alert">
            {error}
          </p>
        ) : null}

        <ul className="sf-list">
          {lines.map((l) => (
            <li key={l.id}>
              <div>
                <strong>
                  {l.quantity} × {l.title}
                </strong>
                {l.variantTitle ? <p className="sf-muted">{l.variantTitle}</p> : null}
                {l.addOns.map((x, i) => (
                  <p key={i} className="sf-muted">
                    + {x.name}
                  </p>
                ))}
              </div>
              <span>{price(l.subtotalMinor)}</span>
            </li>
          ))}
          {/* An agent's order can have no parts recorded, only what was paid. */}
          {(lines.length > 0 ? totals : []).map(([label, amount]) => (
            <li key={label}>
              <span>{label}</span>
              <span>{amount}</span>
            </li>
          ))}
          <li>
            <strong>{c.total}</strong>
            <strong>{price(order.amountCents)}</strong>
          </li>
          {order.refundedMinor > 0 ? (
            <li>
              <span>{a.refunded}</span>
              <span>−{price(order.refundedMinor)}</span>
            </li>
          ) : null}
        </ul>

        {order.shippingAddress && order.shippingMethod ? (
          <>
            <h2>{c.shippingAddress}</h2>
            <p>
              {addressLines(order.shippingAddress, locale).map((line, i) => (
                <span key={i}>
                  {line}
                  <br />
                </span>
              ))}
              <span className="sf-muted">{order.shippingMethod}</span>
            </p>
          </>
        ) : null}

        {shipments.length > 0 ? (
          <>
            <h2>{a.shipments}</h2>
            <ul className="sf-list">
              {shipments.map((s) => {
                const link = webLink(s.trackingUrl);
                return (
                  <li key={s.id}>
                    <div>
                      <strong>{[s.carrier, day(s.createdAt)].filter(Boolean).join(" · ")}</strong>
                      {s.trackingNumber ? <p className="sf-muted">{fill(a.trackingNumber, { number: s.trackingNumber })}</p> : null}
                    </div>
                    {link ? (
                      <a href={link} rel="noopener noreferrer nofollow" target="_blank">
                        {a.trackPackage}
                      </a>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        {delivery.licenceKeysOwed > 0 ? <p>{a.licenceKeysOwed}</p> : null}

        {hasGoods ? (
          <>
            <h2 id="downloads">{delivery.downloads.length > 0 ? a.downloads : a.licenceKeys}</h2>
            {unlocked ? (
              <ul className="sf-list">
                {delivery.downloads.map((d) => {
                  const left = d.downloadLimit === null ? null : Math.max(0, d.downloadLimit - d.downloadsUsed);
                  const ended = d.expiresAt !== null && new Date(d.expiresAt) <= new Date();
                  const note = ended
                    ? a.downloadEnded
                    : left === 0
                      ? a.noDownloadsLeft
                      : [
                          left === null ? null : fill(a.downloadsLeft, { count: left }),
                          d.expiresAt ? fill(a.availableUntil, { date: day(new Date(d.expiresAt)) }) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ");
                  return (
                    <li key={d.url}>
                      {ended || left === 0 ? <span>{d.fileName}</span> : <a href={d.url}>{d.fileName}</a>}
                      {note ? <span className="sf-muted">{note}</span> : null}
                    </li>
                  );
                })}
                {delivery.licenceKeys.map((k) => (
                  <li key={k.key}>
                    <span className="sf-muted">{lines.find((l) => l.productId === k.productId)?.title ?? a.licenceKeys}</span>
                    <code>{k.key}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <>
                <p>{a.downloadsLocked}</p>
                <form className="sf-form" method="post" action={`${baseUrl}/api/auth/sign-in`}>
                  <input type="hidden" name="email" value={email ?? ""} autoComplete="username" />
                  <input type="hidden" name="order" value={order.number} />
                  <label htmlFor="confirm-password">{a.password}</label>
                  <input id="confirm-password" name="password" type="password" autoComplete="current-password" required />
                  <button type="submit">{a.showDownloads}</button>
                </form>
              </>
            )}
          </>
        ) : null}
      </main>
      <StoreFooter data={data} minimal />
    </ThemeRoot>
  );
}
