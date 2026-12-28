import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fill } from "@markii/renderer/i18n";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { cartRemindersStopped, openOptOut } from "@/lib/email/cart-reminders";
import { loadSite } from "@/lib/storefront";

type Props = { params: Promise<{ site: string; token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const data = await loadSite((await params).site);
  if (!data) return {};
  return {
    title: `${data.labels.cartReminders.title} — ${data.site.name}`,
    robots: { index: false, follow: false },
    /** The address says whose reminders these are. Not `no-referrer`, for the reason `/account/reset` gives. */
    referrer: "same-origin",
  };
}

/**
 * `/cart-reminders/{token}` (§24, D150): what "Stop cart reminders" in a reminder
 * opens. One button, because opening a link must never change anything (D133).
 *
 * Shown for a store that is offline too, unlike every other page here.
 */
export default async function CartRemindersPage({ params }: Props) {
  const { site: slug, token } = await params;
  const data = await loadSite(slug);
  if (!data || data.preview) notFound();
  const t = data.labels.cartReminders;
  const store = { store: data.site.name };
  const email = openOptOut(token, data.site.id);
  const stopped = email !== null && (await cartRemindersStopped(data.site.id, email));

  return (
    <ThemeRoot themeId={data.site.themeId ?? "studio"} theme={data.theme} preview={false} lang={data.lang}>
      <StoreTop data={data} minimal />
      <main className="sf-main">
        <h1 className="sf-title">{t.title}</h1>
        <p role={stopped ? "status" : undefined}>{fill(email === null ? t.badLink : stopped ? t.stopped : t.ask, store)}</p>
        {email !== null && !stopped ? (
          /** Relative, so it is this same host even when the store's own address has changed since the email. */
          <form className="sf-form" method="post" action={`../api/cart-reminders/${encodeURIComponent(token)}`}>
            <button type="submit">{t.stop}</button>
          </form>
        ) : null}
      </main>
      <StoreFooter data={data} minimal />
    </ThemeRoot>
  );
}
