import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { fill } from "@markii/renderer/i18n";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { checkRedeemable } from "@/lib/commerce/delivery";
import { isRemoved } from "@/lib/commerce/removed-files";
import { shopperErrorText, type ErrorVars, type ShopperErrorId } from "@/lib/i18n/errors";
import { DOWNLOAD_RATE_LIMIT, decide, windowStartFor } from "@/lib/rate-limit";
import { PRIVATE_BUCKET, isStorageConfigured } from "@/lib/storage";
import { loadSite, storefrontHalted } from "@/lib/storefront";
import { findDownload, redemptionRefusalText } from "@/lib/storefront/downloads";
import { retryWindowWording } from "@/lib/storefront/fair-use";

type Props = {
  params: Promise<{ site: string; token: string }>;
  searchParams: Promise<{ problem?: string }>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const data = await loadSite((await params).site);
  if (!data) return {};
  return {
    title: `${data.labels.account.downloads} — ${data.site.name}`,
    robots: { index: false, follow: false },
    /** The address is the credential. Not `no-referrer`, for the reason `/account/reset` gives. */
    referrer: "same-origin",
  };
}

/**
 * `/download/{token}` (§18.8, D133): what a receipt's download link opens. It names
 * the file and has one button.
 *
 * **Showing this page never uses a download.** Mail scanners and link previews open
 * links before people do, so only pressing the button counts, and that is a `POST`.
 */
export default async function DownloadPage({ params, searchParams }: Props) {
  const { site: slug, token } = await params;
  const data = await loadSite(slug);
  if (!data || data.preview) notFound();
  const a = data.labels.account;
  const say = (id: ShopperErrorId, vars: ErrorVars = {}) => shopperErrorText(id, vars, data.lang);

  /** Before the link is looked at, so an offline store does not say which links exist. */
  if (storefrontHalted(data)) return show(a.downloads, [say("downloadsPaused"), say("downloadsPausedResolution")]);

  const found = await findDownload(data.site.orgId ?? "", token);
  if (!found) notFound();
  /** The link in a receipt rarely says a language, so the page opens in the one they ordered in. */
  const { language, grant, asset } = found;
  if (data.lang === data.defaultLanguage && language && language !== data.lang && data.languages.includes(language)) {
    redirect(`${data.rootUrl}/${language}/download/${encodeURIComponent(token)}`);
  }

  if (!asset) return show(a.downloads, [say("fileGone"), say("fileGoneResolution")]);
  if (!isStorageConfigured(PRIVATE_BUCKET)) {
    return show(asset.fileName, [say("downloadsUnavailable"), say("downloadsUnavailableResolution")]);
  }
  const refusal = checkRedeemable(grant);
  if (refusal) return show(asset.fileName, [redemptionRefusalText(refusal, data.lang)]);
  if (isRemoved(asset)) return show(asset.fileName, [say("fileGone"), say("fileGoneResolution")]);

  const { problem } = await searchParams;
  if (problem === "daily_limit") {
    const now = new Date();
    const wait = retryWindowWording(decide(0, windowStartFor(now, DOWNLOAD_RATE_LIMIT.windowMs), DOWNLOAD_RATE_LIMIT).retryAfterSeconds);
    return show(asset.fileName, [say("downloadDailyLimit", { limit: DOWNLOAD_RATE_LIMIT.limit }), say(wait.id, wait.vars)], true);
  }
  return show(asset.fileName, problem === "not_prepared" ? [say("downloadNotPrepared")] : [], true);

  function show(title: string, problems: string[], button = false) {
    const day = (d: Date) => new Intl.DateTimeFormat(data!.locale, { dateStyle: "long", timeZone: "UTC" }).format(d);
    const facts = button
      ? [
          grant.downloadLimit === null ? null : fill(a.downloadsLeft, { count: grant.downloadLimit - grant.downloadCount }),
          grant.expiresAt ? fill(a.availableUntil, { date: day(grant.expiresAt) }) : null,
        ].filter(Boolean)
      : [];
    return (
      <ThemeRoot themeId={data!.site.themeId ?? "studio"} theme={data!.theme} preview={false} lang={data!.lang}>
        <StoreTop data={data!} minimal />
        <main className="sf-main">
          <h1 className="sf-title">{title}</h1>
          {problems.length > 0 ? (
            <p className="sf-gate sf-gate-locked" role="alert">
              {problems.join(" ")}
            </p>
          ) : null}
          {facts.length > 0 ? <p className="sf-muted">{facts.join(" · ")}</p> : null}
          {button ? (
            /** Relative, so it is this same host even when the store's own address has changed since the receipt. */
            <form className="sf-form" method="post" action={`../api/download/${encodeURIComponent(token)}`}>
              <button type="submit">{a.downloadFile}</button>
            </form>
          ) : null}
        </main>
        <StoreFooter data={data!} minimal />
      </ThemeRoot>
    );
  }
}
