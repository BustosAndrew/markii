import { mailMoment } from "../dates";
import { paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";

/** An error where shoppers pay (D151). Markii's own mail, to Markii, as it happens. */
export function salesStopped(ctx: { place: string; message: string; store: string | null; at: Date }): RenderedEmail {
  const heading = "A shopper may not be able to buy";
  const intro = "The cart or checkout just failed with an error nobody planned for.";
  const facts = [
    `Where: ${ctx.place}`,
    `Error: ${ctx.message}`,
    ...(ctx.store ? [`Store: ${ctx.store}`] : []),
    `When: ${mailMoment(ctx.at)}`,
  ];
  const next = "The server log for that time has the full error. If it keeps happening you will hear about it again in about six hours, and the daily report counts how often.";
  return {
    subject: "Markii: the cart or checkout is failing",
    html: renderHtml({ storeName: "Markii", heading, blocks: [paragraph(intro), paragraphLines(facts), paragraph(next)] }),
    text: renderText([heading, "", intro, "", ...facts, "", next]),
  };
}
