import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { checkRedeemable } from "@/lib/commerce/delivery";
import { isRemoved } from "@/lib/commerce/removed-files";
import { siteHalted } from "@/lib/billing/standing-guard";
import { db, digitalAssets, downloadEvents, downloadGrants, orders, sites } from "@/lib/db";
import { shopperErrorText, type ErrorVars, type ShopperErrorId } from "@/lib/i18n/errors";
import { LANGUAGE_HEADER } from "@/lib/i18n/header";
import { isLanguageCode } from "@markii/renderer/languages";
import { DOWNLOAD_RATE_LIMIT, rateLimitHeaders } from "@/lib/rate-limit";
import { consumeRateLimit } from "@/lib/rate-limit-store";
import { PRIVATE_BUCKET, isStorageConfigured, signedDownloadUrl } from "@/lib/storage";
import { redemptionRefusalText } from "@/lib/storefront/downloads";
import { downloadLimitKey, retryWindowWording } from "@/lib/storefront/fair-use";

/**
 * `POST /_sites/:site/api/download/:token` (§18.8) — redeem a download grant.
 *
 * **Only a `POST` uses a download** (D133). Mail scanners and link previews open
 * every address in an email, so while opening the link was enough, they used up
 * downloads the buyer had paid for. The link opens a page
 * (`/download/{token}`) whose button posts here. An agent posts here itself: the
 * address is `fileRequest` beside each link.
 *
 * **This route never serves bytes.** It authorises, meters, and then redirects to a
 * five-minute signed link to the file store. G5 makes that structural rather
 * than a preference: proxying a 2 GB course would pay for the transfer twice
 * and blow the function timeout, and the bandwidth line is the one D2
 * identified as most likely to break the model for a digital-goods beachhead.
 *
 * The token is the shopper's only credential — guests have no account, and the
 * emailed link *is* their access. So it is a random 256-bit value, and an
 * unknown one gets a flat 404 rather than a message distinguishing "no such
 * grant" from "not yours", which would make the space enumerable.
 */
export const POST = handler(async (req, { params }) => {
  const { site: slug, token } = (await params) as { site: string; token: string };

  const [store] = await db.select().from(sites).where(eq(sites.slug, slug)).limit(1);
  if (!store) throw notFound("Store");

  /**
   * The language every refusal below is worded in (D55). The link is opened
   * from a receipt, usually with no `/{code}/` in it, so after the path's own
   * language comes **the one the order was placed in** — the receipt's — and
   * then the store's. `code`, status and `details` never change with it.
   */
  const [placed] = await db
    .select({ language: orders.language })
    .from(downloadGrants)
    .leftJoin(orders, eq(orders.id, downloadGrants.orderId))
    .where(eq(downloadGrants.token, token))
    .limit(1);
  const offered = (code: string | null | undefined): code is string =>
    isLanguageCode(code) && (code === store.defaultLanguage || (store.languages ?? []).includes(code));
  const requested = req.headers.get(LANGUAGE_HEADER);
  const lang = offered(requested)
    ? requested
    : offered(placed?.language)
      ? placed.language
      : store.defaultLanguage;
  const say = (id: ShopperErrorId, vars: ErrorVars = {}) => shopperErrorText(id, vars, lang);

  /**
   * A refused press of the button goes back to the page, which words the reason
   * itself. `problem` names the two it cannot work out from the link. Relative, so
   * it keeps the host and the language the shopper is on.
   */
  const fromPage = (req.headers.get("content-type") ?? "").includes("form-urlencoded");
  const backToPage = (problem?: "daily_limit" | "not_prepared") =>
    new Response(null, {
      status: 303,
      headers: {
        location: `../../download/${encodeURIComponent(token)}${problem ? `?problem=${problem}` : ""}`,
        "cache-control": "no-store, private",
      },
    });

  /**
   * **A halted store serves no downloads**, by the same rule that stops it
   * taking orders and renewing memberships.
   *
   * This one costs a buyer something they already paid for, which is why it says
   * so plainly and promises the file back rather than implying it is gone: the
   * grant, its remaining count and its expiry are all untouched, and redemption
   * resumes the moment the store does. It is a **409, not a 404** — the link is
   * valid and the shopper should keep it.
   */
  const halt = await siteHalted(store.id);
  if (halt.halted) {
    if (fromPage) return backToPage();
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: say("downloadsPaused"),
          details: { resolution: say("downloadsPausedResolution") },
        },
      },
      { status: 409 },
    );
  }

  if (!isStorageConfigured(PRIVATE_BUCKET)) {
    if (fromPage) return backToPage();
    return NextResponse.json(
      {
        error: {
          code: "CONFIGURATION_REQUIRED",
          message: say("downloadsUnavailable"),
          details: { resolution: say("downloadsUnavailableResolution") },
        },
      },
      { status: 503 },
    );
  }

  /**
   * Download fair use (G12 × G5): redemptions of one link per day.
   *
   * The bandwidth control a merchant's own download limit cannot be. A link
   * with no limit, once shared, would let anyone pull the file without end on
   * Markii's egress bill. Keyed on the grant **id** — the token is a credential
   * and the counter table holds none — so the grant is looked up first.
   *
   * Checked **before** the transaction, so a throttled attempt never touches
   * `downloadCount`: the buyer loses a day's wait, never one of their downloads.
   */
  const [grantRef] = await db
    .select({ id: downloadGrants.id })
    .from(downloadGrants)
    .where(eq(downloadGrants.token, token))
    .limit(1);
  if (!grantRef) throw notFoundIn();

  const fairUse = await consumeRateLimit(downloadLimitKey(grantRef.id), DOWNLOAD_RATE_LIMIT);
  if (!fairUse.allowed) {
    if (fromPage) return backToPage("daily_limit");
    return NextResponse.json(
      {
        error: {
          code: "RATE_LIMITED",
          message: say("downloadDailyLimit", { limit: DOWNLOAD_RATE_LIMIT.limit }),
          details: {
            retryAfterSeconds: fairUse.retryAfterSeconds,
            resolution: (() => {
              const w = retryWindowWording(fairUse.retryAfterSeconds);
              return say(w.id, w.vars);
            })(),
          },
        },
      },
      {
        status: 429,
        headers: {
          "cache-control": "no-store, private",
          ...rateLimitHeaders(fairUse, DOWNLOAD_RATE_LIMIT),
        },
      },
    );
  }

  /**
   * Counter increment and limit check happen in one transaction under a row
   * lock. Two clicks on the same link half a second apart would otherwise both
   * read `downloadCount = 4` against a limit of 5 and both be allowed — the
   * read-then-write race, on the one number the merchant is relying on to stop
   * a file being shared.
   */
  const outcome = await db.transaction(async (tx) => {
    const [grant] = await tx
      .select()
      .from(downloadGrants)
      .where(eq(downloadGrants.token, token))
      .limit(1)
      .for("update");
    if (!grant) return { kind: "not_found" as const };

    const [asset] = await tx
      .select()
      .from(digitalAssets)
      .where(eq(digitalAssets.id, grant.assetId))
      .limit(1);
    if (!asset) return { kind: "asset_gone" as const };

    // A grant belongs to the store that sold it. Without this, a token from one
    // storefront would redeem through another's URL.
    if (asset.orgId !== store.orgId) return { kind: "not_found" as const };

    const refusal = checkRedeemable(grant);
    if (refusal) return { kind: "refused" as const, refusal, grant };
    // The file was deleted after the sale. The buyer is owed something the
    // store can no longer produce, and saying so is better than a broken link.
    if (isRemoved(asset)) return { kind: "asset_gone" as const };

    const [updated] = await tx
      .update(downloadGrants)
      .set({
        downloadCount: grant.downloadCount + 1,
        lastDownloadedAt: new Date(),
      })
      .where(eq(downloadGrants.id, grant.id))
      .returning();

    /**
     * The G5 egress meter, written with the authorisation rather than after the
     * transfer — the transfer happens between the shopper and the store and is
     * never observable from here. It counts bytes *authorised*, which
     * over-counts an abandoned download. The over-count falls on Markii's own
     * cost accounting, never on a merchant's bill, which is why it is the
     * acceptable side to err on.
     */
    await tx.insert(downloadEvents).values({
      grantId: grant.id,
      orgId: asset.orgId,
      bytes: asset.sizeBytes,
      ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: req.headers.get("user-agent"),
    });

    return { kind: "ok" as const, asset, grant: updated };
  });

  if (outcome.kind !== "ok" && fromPage) return backToPage();
  if (outcome.kind === "not_found") throw notFoundIn();

  if (outcome.kind === "asset_gone") {
    return NextResponse.json(
      {
        error: {
          code: "GONE",
          message: say("fileGone"),
          details: { resolution: say("fileGoneResolution") },
        },
      },
      { status: 410 },
    );
  }

  if (outcome.kind === "refused") {
    return NextResponse.json(
      {
        error: {
          code: outcome.refusal.code.toUpperCase(),
          message: await redemptionRefusalText(outcome.refusal, lang),
          details: {
            downloadCount: outcome.grant.downloadCount,
            downloadLimit: outcome.grant.downloadLimit,
            expiresAt: outcome.grant.expiresAt?.toISOString() ?? null,
          },
        },
      },
      { status: outcome.refusal.code === "revoked" ? 403 : 410 },
    );
  }

  const signed = await signedDownloadUrl({ path: outcome.asset.storagePath });

  if (!signed.ok) {
    /**
     * The counter was already incremented in the committed transaction above.
     * Giving the attempt back is the right call — a shopper must not lose one of
     * five downloads to our storage failing — and it is done as its own
     * statement rather than by rolling back, because the metering event is a
     * true record of what happened and should not vanish with it.
     */
    await db
      .update(downloadGrants)
      .set({ downloadCount: outcome.grant.downloadCount - 1 })
      .where(eq(downloadGrants.id, outcome.grant.id));

    if (fromPage) return backToPage("not_prepared");
    return NextResponse.json(
      {
        error: {
          code: "UPSTREAM_UNAVAILABLE",
          message: say("downloadNotPrepared"),
          details: { reason: signed.message },
        },
      },
      { status: 502 },
    );
  }

  /** A 404 worded like every other refusal here — same code, same status. */
  function notFoundIn() {
    const e = notFound("Download");
    e.message = say("downloadNotFound");
    return e;
  }

  return NextResponse.redirect(signed.url, {
    // 303, so whatever follows it asks for the file with a GET.
    status: 303,
    headers: {
      // A signed URL expires in minutes; a cached redirect would outlive it and
      // serve a dead link, or worse, let a shared cache hand it to someone else.
      "cache-control": "no-store, private",
    },
  });
});
