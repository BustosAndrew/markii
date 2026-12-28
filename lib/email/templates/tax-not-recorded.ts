import { button, paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";

export type TaxNotRecorded = {
  items: { kind: "sale" | "refund"; orderNumber: number; url: string }[];
  /** Stripe's own words, or ours when Stripe was never asked. */
  reason: string;
  /** Something on the merchant's side stops it, and they can put it right. */
  yours: boolean;
  integrationsUrl: string;
};

const SHOWN = 30;

/** To the merchant: tax they collected that is not on the report they file from (D121). Markii's own mail, in English. */
export function taxNotRecorded(ctx: TaxNotRecorded): RenderedEmail {
  const n = ctx.items.length;
  const refundsToo = ctx.items.some((i) => i.kind === "refund");
  const what = ctx.items.every((i) => i.kind === "refund") ? "refund" : refundsToo ? "sale or refund" : "sale";
  const many = { refund: "refunds", sale: "sales", "sale or refund": "sales and refunds" }[what];
  const heading = n === 1 ? `A ${what} is missing from your Stripe Tax report` : `${n} ${many} are missing from your Stripe Tax report`;
  const line = (i: TaxNotRecorded["items"][number]) => (i.kind === "refund" ? `Refund on order #${i.orderNumber}` : `Order #${i.orderNumber}`);
  const more = n > SHOWN ? [`and ${n - SHOWN} more`] : [];
  const intro =
    "Your customers were charged the right tax. We could not add these to the Stripe Tax report you file from, so for now it is " +
    (what === "sale" ? "short." : what === "refund" ? "too high." : "wrong.");
  const said = `The reason: ${ctx.reason}`;
  const next = [
    ctx.yours
      ? "This needs you: check that Stripe is connected in Markii and that Stripe Tax is switched on in your Stripe account."
      : "You do not need to do anything yet.",
    "We try again every day. Stripe takes a sale for up to 90 days; if one is still missing when you file, add its tax to your return yourself.",
  ];
  const [label, url] = ctx.yours ? ["Check your Stripe connection", ctx.integrationsUrl] : ["Open the order", ctx.items[0].url];
  return {
    subject: heading,
    html: renderHtml({
      storeName: "Markii",
      heading,
      blocks: [
        paragraph(intro),
        paragraphLines([...ctx.items.slice(0, SHOWN).map(line), ...more]),
        ...[said, ...next].map(paragraph),
        button(label, url),
      ],
    }),
    text: renderText([
      heading,
      "",
      intro,
      "",
      ...ctx.items.slice(0, SHOWN).map((i) => `- ${line(i)}: ${i.url}`),
      ...more.map((m) => `- ${m}`),
      "",
      said,
      ...next,
      "",
      `${label}: ${url}`,
    ]),
  };
}
