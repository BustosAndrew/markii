import { paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * Closing an account (D70): one mail when the owner closes it, one when its
 * data is gone. Markii's own mail, through `sendPlatformMail`.
 *
 * The first goes to the billing address as well as the owner, so a person who
 * did not expect it learns of it while it can still be undone.
 */
function mail(subject: string, body: string[]): RenderedEmail {
  return {
    subject,
    html: renderHtml({ storeName: "Markii", heading: subject, blocks: body.map((line) => paragraph(line)) }),
    text: renderText([subject, ...body.flatMap((line) => ["", line])]),
  };
}

export function accountClosed(ctx: {
  orgName: string;
  /** Written by `mailMoment`, as is the plan's end. */
  eraseOn: string;
  /** Set when a paid plan is still running. */
  planEndsOn: string | null;
  accountUrl: string;
  supportAddress: string;
}): RenderedEmail {
  return mail("Your Markii account is closed", [
    `${ctx.orgName} was closed. Its stores are offline and take no orders, and renewing memberships are paused.`,
    `Nothing has been deleted yet. On ${ctx.eraseOn} everything in the account will be deleted for good: stores, products, orders, customers and files.`,
    ...(ctx.planEndsOn ? [`Your plan will not renew. It ends on ${ctx.planEndsOn}.`] : []),
    `Changed your mind? The account's owner can reopen it before then: ${ctx.accountUrl}`,
    `If you did not expect this, write to ${ctx.supportAddress} straight away.`,
  ]);
}

export function accountErased(ctx: { orgName: string; supportAddress: string }): RenderedEmail {
  return mail("Your Markii account has been deleted", [
    `Everything in ${ctx.orgName} has been deleted, as planned when the account was closed. It cannot be brought back.`,
    "We keep only our own records of what you were charged. Your Stripe account is yours and is not affected.",
    `Questions: ${ctx.supportAddress}`,
  ]);
}
