import { paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * An account has a new owner (D107). Markii's own mail, through
 * `sendPlatformMail`, to both people and the billing address, so an owner who
 * did not do it learns of it at once.
 */
export function ownershipMoved(ctx: {
  orgName: string;
  previousOwner: string;
  newOwner: string;
  teamUrl: string;
  supportAddress: string;
}): RenderedEmail {
  // A merchant chooses this name, and it lands in a subject line.
  const org = ctx.orgName.replace(/\s+/g, " ").trim().slice(0, 80);
  const subject = `${org} has a new owner on Markii`;
  const body = [
    `${ctx.newOwner} is now the owner of ${org}. ${ctx.previousOwner} was the owner before, and is now an administrator.`,
    "The owner is the only person who can close the account or hand it on. The stores, the plan, the billing email and the payment accounts have not changed.",
    `The team is listed here: ${ctx.teamUrl}`,
    `If you did not expect this, write to ${ctx.supportAddress} straight away.`,
  ];
  return {
    subject,
    html: renderHtml({ storeName: "Markii", heading: subject, blocks: body.map((line) => paragraph(line)) }),
    text: renderText([subject, ...body.flatMap((line) => ["", line])]),
  };
}
