import { fillMail, mailStrings } from "./i18n";
import { button, esc, money, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * A membership renewal that did not go through (§18.9, D73). Two mails from the
 * store to its member, in the member's language, and one from Markii to the
 * merchant, in English like the rest of Markii.
 */

type MemberMail = {
  storeName: string;
  tier: string;
  /** A written date, or null when access has already run out. */
  accessUntil: string | null;
  lang?: string | null;
};

export function renewalFailedMail(
  ctx: MemberMail & { amountMinor: number; currency: string; payUrl: string },
): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const vars = { store: ctx.storeName, tier: ctx.tier };
  return memberMail(ctx, {
    subject: fillMail(t.renewalFailedSubject, vars),
    heading: t.renewalFailedHeading,
    body: [
      fillMail(t.renewalFailedBody, { ...vars, amount: money(ctx.amountMinor, ctx.currency, ctx.lang) }),
      ctx.accessUntil ? fillMail(t.memberAccessUntil, { date: ctx.accessUntil }) : t.memberAccessPaused,
      t.renewalFailedNext,
    ],
    cta: t.renewalFailedCta,
    url: ctx.payUrl,
  });
}

/**
 * A week before a member who started free is first charged (D116). The card networks
 * ask for the amount, the date, and a way to cancel online, so none of them may be
 * left out.
 */
export function firstChargeMail(
  ctx: Omit<MemberMail, "accessUntil"> & {
    amountMinor: number;
    currency: string;
    /** A written date. */
    date: string;
    interval: "month" | "year";
    accountUrl: string;
  },
): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const vars = { store: ctx.storeName, tier: ctx.tier, date: ctx.date };
  return memberMail(ctx, {
    subject: fillMail(t.firstChargeSubject, vars),
    heading: t.firstChargeHeading,
    body: [
      fillMail(t.firstChargeBody, { ...vars, amount: money(ctx.amountMinor, ctx.currency, ctx.lang) }),
      ctx.interval === "year" ? t.firstChargeYearly : t.firstChargeMonthly,
      fillMail(t.firstChargeCancel, vars),
    ],
    cta: t.firstChargeCta,
    url: ctx.accountUrl,
  });
}

export function membershipEndedMail(ctx: MemberMail & { storeUrl: string }): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const vars = { store: ctx.storeName, tier: ctx.tier };
  return memberMail(ctx, {
    subject: fillMail(t.memberEndedSubject, vars),
    heading: t.memberEndedHeading,
    body: [
      fillMail(t.memberEndedBody, vars),
      ctx.accessUntil ? fillMail(t.memberAccessUntil, { date: ctx.accessUntil }) : t.memberAccessOver,
      t.memberEndedNext,
    ],
    cta: t.memberEndedCta,
    url: ctx.storeUrl,
  });
}

function memberMail(
  ctx: Omit<MemberMail, "accessUntil">,
  mail: { subject: string; heading: string; body: string[]; cta: string; url: string },
): RenderedEmail {
  const signoff = mailStrings(ctx.lang).signoff;
  return {
    // Merchant-chosen names land in a header.
    subject: mail.subject.replace(/\s+/g, " ").trim().slice(0, 200),
    html: renderHtml({
      storeName: ctx.storeName,
      heading: mail.heading,
      lang: ctx.lang,
      blocks: [...mail.body.map(paragraph), button(mail.cta, mail.url)],
      footer: [fillMail(signoff, { store: esc(ctx.storeName) })],
    }),
    text: renderText([
      mail.heading,
      "",
      ...mail.body.flatMap((line) => [line, ""]),
      `${mail.cta}: ${mail.url}`,
      "",
      fillMail(signoff, { store: ctx.storeName }),
    ]),
  };
}

export type RenewalProblem = {
  storeName: string;
  tier: string;
  memberEmail: string;
  /** Whether the member's own mail was accepted for sending. Never claimed otherwise. */
  memberTold: boolean;
  accessUntil: string | null;
  /** The customer in the dashboard. */
  url: string;
} & (
  | { kind: "failed"; amountMinor: number; currency: string; retryAt: Date | null }
  | { kind: "ended" }
  /** They started free, and could not be told what they are about to be charged (D116). */
  | { kind: "not_reminded"; memberTold: false; amountMinor: number; currency: string; chargeAt: Date }
);

const longDate = (d: Date) => new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(d);

export function renewalProblemNotice(ctx: RenewalProblem): RenderedEmail {
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const access = ctx.accessUntil ? `They still have access until ${ctx.accessUntil}.` : "They have no access at the moment.";
  const told = ctx.memberTold
    ? ctx.kind === "failed"
      ? "We emailed them a link to pay."
      : "We emailed them to say so."
    : "We could not email them about it, so you may want to write to them yourself.";

  const { heading, lines } =
    ctx.kind === "failed"
      ? {
          heading: "A membership payment failed",
          lines: [
            `${ctx.memberEmail}'s renewal of ${ctx.tier} on ${store} did not go through. The payment was ${money(ctx.amountMinor, ctx.currency)}.`,
            access,
            told,
            ctx.retryAt
              ? `Stripe will try their card again on ${longDate(ctx.retryAt)}.`
              : "Whether Stripe tries their card again depends on the retry settings in your Stripe account.",
          ],
        }
      : ctx.kind === "not_reminded"
        ? {
            heading: "A member could not be told about their first payment",
            lines: [
              `${ctx.memberEmail} started ${ctx.tier} on ${store} free. Their card will be charged ${money(ctx.amountMinor, ctx.currency)} on ${longDate(ctx.chargeAt)}.`,
              "We could not email them a reminder. Visa and Mastercard ask stores to send one before the first payment, with a way to cancel, so please write to them yourself.",
            ],
          }
        : {
          heading: "A membership ended because it was not paid",
          lines: [
            `Stripe stopped ${ctx.memberEmail}'s ${ctx.tier} membership on ${store} after the renewal could not be paid. It will not renew.`,
            access,
            told,
          ],
        };
  lines.push("Reply to this email to write to the member.");

  return {
    subject: `${heading}: ${store}`,
    html: renderHtml({ storeName: "Markii", heading, blocks: [...lines.map(paragraph), button("View customer", ctx.url)] }),
    text: renderText([heading, "", ...lines, "", `View customer: ${ctx.url}`]),
  };
}
