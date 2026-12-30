import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { isExampleStore } from "@/lib/example-store";
import { loadSite, storefrontHalted } from "@/lib/storefront";

type Props = {
  params: Promise<{ site: string }>;
  searchParams: Promise<{ token?: string; error?: string; notice?: string }>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const data = await loadSite((await params).site);
  if (!data) return {};
  return {
    title: `${data.labels.account.resetTitle} — ${data.site.name}`,
    robots: { index: false, follow: false },
    /**
     * The address can hold a link that opens the account, so no other site is
     * told it. Not `no-referrer`: that also blanks `Origin` on the form, and
     * `proxy.ts` refuses a form that cannot say where it came from.
     */
    referrer: "same-origin",
  };
}

/**
 * `/account/reset` (§18.3, D72): ask for a link, or, having opened one, choose a
 * new password. Plain forms, no JavaScript, like `/account`.
 *
 * **Showing this page never checks or spends the link.** Mail scanners open
 * links before people do.
 */
export default async function ResetPasswordPage({ params, searchParams }: Props) {
  const data = await loadSite((await params).site);
  if (!data || storefrontHalted(data)) notFound();
  const { token, error, notice } = await searchParams;
  const { site, baseUrl } = data;
  if (isExampleStore(site)) redirect(`${baseUrl}/account`);
  const a = data.labels.account;

  return (
    <ThemeRoot themeId={site.themeId ?? "studio"} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} minimal />
      <main className="sf-main">
        <h1 className="sf-title">{token ? a.chooseNewPassword : a.resetTitle}</h1>
        {error ? (
          <p className="sf-gate sf-gate-locked" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="sf-gate">{notice}</p> : null}

        {token ? (
          <form className="sf-form" method="post" action={`${baseUrl}/api/auth/update-password`}>
            <input type="hidden" name="token" value={token} />
            <label htmlFor="new-password">{a.newPassword}</label>
            <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
            <button type="submit">{a.savePassword}</button>
          </form>
        ) : (
          <>
            <p>{a.resetIntro}</p>
            <form className="sf-form" method="post" action={`${baseUrl}/api/auth/reset-password`}>
              <label htmlFor="reset-email">{a.email}</label>
              <input id="reset-email" name="email" type="email" autoComplete="email" required />
              <button type="submit">{a.resetSend}</button>
            </form>
          </>
        )}
        <p>
          <a href={`${baseUrl}/account`}>{a.backToAccount}</a>
        </p>
      </main>
      <StoreFooter data={data} minimal />
    </ThemeRoot>
  );
}
