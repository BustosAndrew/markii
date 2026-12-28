import { button, paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";

export type ReceiptsMissing = {
  storeName: string;
  orders: { orderNumber: number; receipt: boolean; downloads: boolean; keys: boolean; url: string }[];
  /** The store used up the emails it may send in a day. */
  overDailyLimit: boolean;
  ordersUrl: string;
};

const SHOWN = 30;

/** To the merchant: customers who paid and have had no email (D85). Markii's own mail, in English. */
export function receiptsMissing(ctx: ReceiptsMissing): RenderedEmail {
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const n = ctx.orders.length;
  const heading = n === 1 ? "A customer has not had their order email" : `${n} customers have not had their order emails`;
  const what = (o: ReceiptsMissing["orders"][number]) =>
    `Order #${o.orderNumber}: ${[o.receipt && "receipt", o.downloads && "download links", o.keys && "licence keys"].filter(Boolean).join(" and ")}`;
  const more = n > SHOWN ? [`and ${n - SHOWN} more`] : [];
  const intro = `We could not send these emails for ${store}. The orders themselves are fine.`;
  const why = ctx.overDailyLimit ? ["Your store has reached the number of emails it can send in a day."] : [];
  const next = [
    "We keep trying for three days. If a customer asks before then, you can write to them yourself: their address is on the order.",
  ];
  const [label, url] = n === 1 ? ["Open the order", ctx.orders[0].url] : ["Open your orders", ctx.ordersUrl];
  return {
    subject: `${heading}: ${store}`,
    html: renderHtml({
      storeName: "Markii",
      heading,
      blocks: [
        paragraph(intro),
        paragraphLines([...ctx.orders.slice(0, SHOWN).map(what), ...more]),
        ...[...why, ...next].map(paragraph),
        button(label, url),
      ],
    }),
    text: renderText([
      heading,
      "",
      intro,
      "",
      ...ctx.orders.slice(0, SHOWN).map((o) => `- ${what(o)}: ${o.url}`),
      ...more.map((m) => `- ${m}`),
      "",
      ...why,
      ...next,
      "",
      `${label}: ${url}`,
    ]),
  };
}
