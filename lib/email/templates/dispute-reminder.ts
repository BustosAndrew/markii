import { deadlineWords } from "../../payments/dispute-state";
import { button, money, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

export type DisputeReminder = {
  /** Soonest first. */
  disputes: {
    amountMinor: number;
    currency: string;
    /** Null for a membership payment, which has no order. */
    orderNumber: number | null;
    storeName: string | null;
    replyBy: Date;
    /** Null when Stripe did not say. */
    draftSaved: boolean | null;
    livemode: boolean;
    url: string;
  }[];
  listUrl: string;
};

/** To the merchant: a dispute's deadline is close and no reply was sent (§20, D166). Part of Chargeback Assist. */
export function disputeReminder({ disputes, listUrl }: DisputeReminder): RenderedEmail {
  const [first] = disputes;
  const by = deadlineWords(first.replyBy).split(",")[0];
  const one = disputes.length === 1;
  const heading = one
    ? `Reply by ${by}: ${money(first.amountMinor, first.currency)} dispute`
    : `${disputes.length} disputes need a reply, the first by ${by}`;
  const lines = disputes.map((d) => {
    const store = d.storeName?.replace(/\s+/g, " ").trim().slice(0, 80);
    const about = `${money(d.amountMinor, d.currency)} for ${d.orderNumber ? `order #${d.orderNumber}` : "a membership"}${store ? ` on ${store}` : ""}`;
    const draft =
      d.draftSaved === null ? "" : d.draftSaved ? " You saved a draft, but it has not been sent." : " Nothing has been written yet.";
    return `${about}: reply by ${deadlineWords(d.replyBy)}.${draft}${d.livemode ? "" : " This is a test payment."}`;
  });
  const after = ["If you do not reply in time, you lose the dispute and the money.", "You can only reply once, so send everything together."];
  const [label, url] = one ? ["Reply to the dispute", first.url] : ["See your disputes", listUrl];
  return {
    subject: heading,
    html: renderHtml({ storeName: "Markii", heading, blocks: [...[...lines, ...after].map(paragraph), button(label, url)] }),
    text: renderText([heading, "", ...lines, "", ...after, "", `${label}: ${url}`]),
  };
}
