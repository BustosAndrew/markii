import { button, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * "You have been invited to join …" (§16).
 *
 * Markii's own mail about a Markii account, so it goes via `sendPlatformMail`
 * from `markii.shop`, never through a merchant's sending identity.
 */
export type TeamInviteContext = {
  orgName: string;
  /** The role in words: "Catalog manager". */
  role: string;
  /** The address invited. Named, because no other account can accept. */
  email: string;
  url: string;
};

export function teamInvite(ctx: TeamInviteContext): RenderedEmail {
  // A merchant chooses this name, and it lands in a subject line.
  const org = ctx.orgName.replace(/\s+/g, " ").trim().slice(0, 80);
  const what = `You have been invited to join ${org} on Markii. Your role will be: ${ctx.role}.`;
  const how =
    `Use this address, ${ctx.email}, to sign in or to create an account. ` +
    "The invitation does not work with any other address.";
  const notYou = "If you were not expecting this, you can ignore it. Nothing happens unless you accept.";

  return {
    subject: `Join ${org} on Markii`,
    html: renderHtml({
      storeName: "Markii",
      heading: `Join ${org}`,
      blocks: [paragraph(what), button("View invitation", ctx.url), paragraph(how), paragraph(notYou)],
    }),
    text: renderText([`Join ${org}`, "", what, "", ctx.url, "", how, "", notYou]),
  };
}
