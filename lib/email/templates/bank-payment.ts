import { button, esc, lineTable, money, paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";
import { fillMail, mailStrings } from "./i18n";

/** Bank payments that take days to arrive (D169, `lib/commerce/pending-payments.ts`). */

export type BankPaymentContext = {
  storeName: string;
  items: { title: string; note?: string | null; quantity: number; amountMinor: number }[];
  totalMinor: number;
  currency: string;
  supportEmail: string | null;
  lang?: string | null;
};

/** To the shopper, from the store: nothing has failed, and there is nothing to do. */
export function paymentOnItsWay(ctx: BankPaymentContext): RenderedEmail {
  const t = mailStrings(ctx.lang);
  return shopperMail(ctx, { subject: t.payWaitSubject, heading: t.payWaitHeading, body: t.payWaitBody, next: t.payWaitNext });
}

/** To the shopper, from the store: the bank said no, days after they thought they had paid. */
export function paymentNotCompleted(ctx: BankPaymentContext & { cartUrl: string }): RenderedEmail {
  const t = mailStrings(ctx.lang);
  return shopperMail(
    ctx,
    { subject: t.payFailSubject, heading: t.payFailHeading, body: t.payFailBody, next: t.payFailNext },
    { label: t.cartReturn, url: ctx.cartUrl },
  );
}

function shopperMail(
  ctx: BankPaymentContext,
  words: { subject: string; heading: string; body: string; next: string },
  link?: { label: string; url: string },
): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const amount = (minor: number) => money(minor, ctx.currency, ctx.lang);
  const body = fillMail(words.body, { amount: amount(ctx.totalMinor) });
  return {
    subject: fillMail(words.subject, { store: ctx.storeName }),
    html: renderHtml({
      storeName: ctx.storeName,
      heading: words.heading,
      lang: ctx.lang,
      blocks: [
        paragraph(body),
        lineTable(ctx.items.map((i) => ({ title: i.title, note: i.note, quantity: i.quantity, amount: amount(i.amountMinor) })), t.qty),
        paragraph(words.next),
        ...(link ? [button(link.label, link.url)] : []),
      ],
      footer: ctx.supportEmail ? [fillMail(t.cartQuestions, { email: esc(ctx.supportEmail) })] : [],
    }),
    text: renderText([
      words.heading,
      "",
      body,
      "",
      ...ctx.items.map((i) => `- ${i.title}${i.note ? ` (${i.note})` : ""} x ${i.quantity}  ${amount(i.amountMinor)}`),
      "",
      words.next,
      ...(link ? ["", link.url] : []),
      ...(ctx.supportEmail ? ["", fillMail(t.cartQuestions, { email: ctx.supportEmail })] : []),
      "",
      fillMail(t.signoff, { store: ctx.storeName }),
    ]),
  };
}

/** To the merchant, from Markii: in English, like the rest of its own mail. */
export function bankPaymentNotice(ctx: {
  what: "waiting" | "failed";
  storeName: string;
  totalMinor: number;
  currency: string;
  customerEmail: string | null;
  items: string[];
  url: string;
}): RenderedEmail {
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const amount = money(ctx.totalMinor, ctx.currency);
  const who = ctx.customerEmail ?? "A customer";
  const waiting = ctx.what === "waiting";
  const heading = waiting ? "A bank payment is on its way" : "A bank payment did not go through";
  const lines = waiting
    ? [
        `${who} paid ${amount} by bank on ${store}. Their bank can take a few days to send it.`,
        "Don't send anything yet. The order is made when the money arrives, and we will email you then. Until that happens the stock is kept for this customer.",
      ]
    : [
        `The ${amount} bank payment from ${ctx.customerEmail ?? "a customer"} on ${store} was not completed by their bank, so no order was made.`,
        "The stock kept for it is for sale again. We told the customer if they left an email address.",
      ];
  const reply = ctx.customerEmail ? "Reply to this email to write to the customer." : null;
  const cta = waiting ? "See payments on their way" : "Open your orders";
  return {
    subject: `${heading}: ${amount} on ${store}`,
    html: renderHtml({
      storeName: "Markii",
      heading,
      blocks: [paragraph(lines[0]), paragraphLines(ctx.items), paragraph(lines[1]), ...(reply ? [paragraph(reply)] : []), button(cta, ctx.url)],
    }),
    text: renderText([heading, "", lines[0], "", ...ctx.items.map((i) => `- ${i}`), "", lines[1], ...(reply ? ["", reply] : []), "", `${cta}: ${ctx.url}`]),
  };
}
