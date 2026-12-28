"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import type { AccountStanding } from "@/lib/api/billing";
import { readClosedNotice, saveClosedNotice } from "@/lib/dismissed-notice";
import { localDateText } from "@/components/ui/local-date";

function BannerShell({
  className,
  onDismiss,
  children,
}: {
  className: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      className={`mb-4 flex items-start justify-between gap-3 rounded-[var(--radius-card)] border px-4 py-3 text-sm leading-6 ${className}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="mt-0.5 shrink-0 rounded-md p-1 opacity-75 transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-current/30"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

const neverChanges = () => () => {};

/**
 * A date in the reader's own time zone. The server cannot know that zone, so it
 * writes the UTC date and says so, and the browser swaps in the local one.
 */
function BannerDate({ value }: { value: string }) {
  return useSyncExternalStore(
    neverChanges,
    () => localDateText(value),
    () => new Date(value).toLocaleDateString("en-US", { timeZone: "UTC", timeZoneName: "short" }),
  );
}

/** The free month stays quiet until its last few days, which is also when the reminder email goes out. */
function trialIsUrgent(daysLeft: number) {
  return daysLeft <= 3;
}

/**
 * What a dismissal covers: this notice at this severity, so a worse one still appears.
 * The date in it tells this occurrence from a later one, which must appear too: a
 * dismissal is remembered, and a card can fail again next year.
 */
function noticeKey(standing: AccountStanding): string {
  switch (standing.state) {
    case "past_due":
      return `past_due:${standing.dunning.step}:${standing.dunning.since}`;
    case "trialing":
      return `trialing:${trialIsUrgent(standing.daysLeft) ? "urgent" : "early"}:${standing.endsAt}`;
    case "expired":
      return `expired:${standing.endedAt}`;
    case "suspended":
    case "closed":
      return `${standing.state}:${standing.since}`;
    default:
      return standing.state;
  }
}

/**
 * The free month, made visible before it bites.
 *
 * A merchant should never discover the trial by finding their storefront dark,
 * which is the single worst outcome this feature can produce. The reminder email
 * is one warning; this is the other, and it is the more reliable of the two —
 * the cron can be unscheduled or its send can bounce, but this renders on every
 * dashboard page load from state derived on the request.
 *
 * **Nothing is shown while subscribed or ungated.** A permanent band of chrome
 * telling a paying merchant they are paying is noise, and noise is what makes
 * people stop reading the banner that matters.
 *
 * `closedNotice` is the one this browser closed before, read from its cookie by the
 * layout. The browser reads the cookie again itself, since a layout Next.js kept from
 * an earlier visit can hold an older answer.
 */
export function TrialBanner({
  standing,
  orgId,
  closedNotice,
}: {
  standing: AccountStanding;
  orgId: string;
  closedNotice: string | null;
}) {
  const notice = noticeKey(standing);
  const saved = useSyncExternalStore(
    neverChanges,
    () => readClosedNotice(orgId),
    () => closedNotice,
  );
  // Also held here, so closing it works for this visit when cookies are blocked.
  const [justClosed, setJustClosed] = useState<string | null>(null);
  const dismissed = saved === notice || justClosed === `${orgId}:${notice}`;
  const visible =
    standing.state !== "subscribed" && standing.state !== "ungated" && !dismissed;

  if (!visible) return null;

  const dismiss = () => {
    saveClosedNotice(orgId, notice);
    setJustClosed(`${orgId}:${notice}`);
  };

  /**
   * Held by Markii (G12). No plan link and no card link — neither lifts it —
   * and no reason, because the API does not send one: the merchant's next
   * step is always the same conversation with support.
   */
  if (standing.state === "suspended") {
    return (
      <BannerShell
        className="border-error-border bg-error-bg text-error-text"
        onDismiss={dismiss}
      >
        <strong className="font-semibold">This account is suspended.</strong> {standing.message}{" "}
        <a href="mailto:support@markii.shop" className="underline underline-offset-2">
          Contact support
        </a>
        .
      </BannerShell>
    );
  }

  if (standing.state === "closed") {
    return (
      <BannerShell
        className="border-error-border bg-error-bg text-error-text"
        onDismiss={dismiss}
      >
        <strong className="font-semibold">This account is closed.</strong> Your stores are offline, and
        everything in the account will be deleted on <BannerDate value={standing.eraseAt} />.{" "}
        <Link href="/dashboard/settings/account" className="underline underline-offset-2">
          Reopen it
        </Link>{" "}
        before then to keep it. Only the owner can.
      </BannerShell>
    );
  }

  if (standing.state === "expired") {
    return (
      <BannerShell
        className="border-error-border bg-error-bg text-error-text"
        onDismiss={dismiss}
      >
        <strong className="font-semibold">Your storefronts are offline.</strong> The free
        month ended on <BannerDate value={standing.endedAt} />, so your stores
        have stopped serving and cannot take orders. Your products, orders and customers
        are untouched.{" "}
        <Link href="/dashboard/billing" className="underline underline-offset-2">
          Choose a plan
        </Link>{" "}
        to bring everything back online.
      </BannerShell>
    );
  }

  /**
   * A failing renewal (D10). **The card, not the plan**: this merchant already
   * bought a plan, and a "choose a plan" link here would sell them the thing
   * they have. Tone follows the rung — quiet while Stripe is still retrying,
   * an error band once something is actually held — and the next date is
   * stated because "soon" is not a date a merchant can put in a calendar.
   */
  if (standing.state === "past_due") {
    const d = standing.dunning;
    const holding = d.holds.growth || d.holds.writes || d.holds.storefront;
    const nextCopy =
      d.nextStep === "restricted_growth"
        ? "new storefronts cannot go live."
        : d.nextStep === "restricted_writes"
          ? "changes to your stores go on hold."
          : d.nextStep === "suspended"
            ? "your storefronts stop serving."
            : null;
    return (
      <BannerShell
        className={
          holding
            ? "border-error-border bg-error-bg text-error-text"
            : "border-warning-border bg-warning-bg text-warning-text"
        }
        onDismiss={dismiss}
      >
        <strong className="font-semibold">A renewal payment is failing.</strong> {standing.message}{" "}
        {nextCopy && d.nextStepAt ? (
          <>
            From <BannerDate value={d.nextStepAt} />, {nextCopy}{" "}
          </>
        ) : null}
        <Link href="/dashboard/billing" className="underline underline-offset-2">
          Update your card
        </Link>{" "}
        and Stripe will retry the invoice; everything is reinstated as soon as it is paid.
      </BannerShell>
    );
  }

  /**
   * Escalates only in the last few days. A month-long banner at full volume is
   * ignored by week two; this stays quiet until it is actually close, which is
   * also when the reminder email goes out.
   */
  const urgent = trialIsUrgent(standing.daysLeft);

  return (
    <BannerShell
      className={
        urgent
          ? "border-warning-border bg-warning-bg text-warning-text"
          : "border-border bg-surface-elevated text-muted"
      }
      onDismiss={dismiss}
    >
      <strong className="font-semibold">
        {standing.daysLeft === 0
          ? "Your free month ends today."
          : standing.daysLeft === 1
            ? "Your free month ends tomorrow."
            : `Your free month ends in ${standing.daysLeft} days.`}
      </strong>{" "}
      {/* Stated plainly: the consequence is a stop, not a downgrade. */}
      When it ends your storefronts stop serving and stop accepting orders until you
      subscribe.{" "}
      <Link href="/dashboard/billing" className="underline underline-offset-2">
        Choose a plan
      </Link>
      .
    </BannerShell>
  );
}
