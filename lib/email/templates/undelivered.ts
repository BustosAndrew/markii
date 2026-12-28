import { button, paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";

export type UndeliveredMail = {
  storeName: string;
  orders: { orderNumber: number; url: string }[];
  ordersUrl: string;
};

const SHOWN = 30;

/** To the merchant: order emails that came back (D147). Markii's own mail, in English. */
export function undelivered(ctx: UndeliveredMail): RenderedEmail {
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const n = ctx.orders.length;
  const heading = n === 1 ? "Your order emails are not reaching a customer" : `Your order emails are not reaching ${n} customers`;
  const more = n > SHOWN ? [`and ${n - SHOWN} more`] : [];
  const intro =
    `Emails about ${n === 1 ? "this order" : "these orders"} from ${store} did not arrive, so the customer may be missing their receipt or ` +
    `what they bought. ${n === 1 ? "The order itself is" : "The orders themselves are"} fine.`;
  const next =
    "Usually the address was typed wrong. Open the order to see which email came back. If you can reach the customer another way, " +
    "correct the address on the order, then send the emails again from there.";
  const [label, url] = n === 1 ? ["Open the order", ctx.orders[0].url] : ["Open your orders", ctx.ordersUrl];
  const shown = ctx.orders.slice(0, SHOWN);
  return {
    subject: `${heading}: ${store}`,
    html: renderHtml({
      storeName: "Markii",
      heading,
      blocks: [paragraph(intro), paragraphLines([...shown.map((o) => `Order #${o.orderNumber}`), ...more]), paragraph(next), button(label, url)],
    }),
    text: renderText([
      heading,
      "",
      intro,
      "",
      ...shown.map((o) => `- Order #${o.orderNumber}: ${o.url}`),
      ...more.map((m) => `- ${m}`),
      "",
      next,
      "",
      `${label}: ${url}`,
    ]),
  };
}
