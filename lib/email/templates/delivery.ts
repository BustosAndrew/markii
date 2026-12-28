import {
  button,
  esc,
  money,
  paragraph,
  renderHtml,
  renderText,
  type RenderedEmail,
} from "./layout";
import { fillMail, mailStrings, type MailStrings } from "./i18n";

/**
 * Digital delivery mail (§18.8).
 *
 * **The link in this email is the entitlement.** A download grant token is the
 * shopper's only credential — anyone holding the URL can spend a download
 * against the cap. Three consequences shape this template:
 *
 * - The URL is never truncated, shortened, or wrapped in a redirect that hides
 *   it. A shopper who cannot copy the full link cannot get what they paid for.
 * - The limit and expiry are stated plainly, because they are the terms the
 *   shopper is being held to. Discovering a 3-download cap on the fourth attempt
 *   is a support ticket the merchant did not need.
 * - Nothing here is logged by callers. A grant token in an application log is a
 *   credential in an application log.
 */

export type DeliveryItem = {
  name: string;
  /** The full, unshortened grant URL. */
  url: string;
  /** Null means unlimited — say so rather than omitting the line. */
  downloadLimit: number | null;
  /** Already-formatted date, or null for no expiry. Rendered, never computed. */
  expiresOn: string | null;
  sizeLabel?: string | null;
};

/**
 * Licence keys are listed **separately from downloads**, not attached to them.
 *
 * A grant belongs to a file; a key belongs to a product, and a product can have
 * several files or none. Pairing them in the template would mean inventing a
 * join the data does not support — and a key shown under the wrong file is a key
 * the customer tries in the wrong place.
 */
export type DeliveryLicenceKey = { key: string; productName: string };

export type DeliveryMailContext = {
  storeName: string;
  orderNumber: number;
  items: DeliveryItem[];
  licenceKeys: DeliveryLicenceKey[];
  /** Shown so the email doubles as a receipt for a download-only order. */
  totalMinor?: number | null;
  currency?: string | null;
  supportEmail?: string | null;
  /** The storefront language the order was placed in (D55); `expiresOn` arrives formatted for it. */
  lang?: string | null;
};

function termsFor(item: DeliveryItem, t: MailStrings): string {
  const parts: string[] = [];
  parts.push(
    item.downloadLimit === null
      ? t.downloadsUnlimited
      : item.downloadLimit === 1
        ? t.downloadsOne
        : fillMail(t.downloadsMany, { count: item.downloadLimit }),
  );
  if (item.expiresOn) parts.push(fillMail(t.availableUntil, { date: item.expiresOn }));
  if (item.sizeLabel) parts.push(item.sizeLabel);
  return parts.join(" · ");
}

export function digitalDelivery(ctx: DeliveryMailContext): RenderedEmail {
  const t = mailStrings(ctx.lang);
  const one = ctx.items.length === 1;
  /** Keys and no files: every sentence about a download would be wrong. */
  const keysOnly = ctx.items.length === 0;
  const heading = keysOnly ? t.keysHeading : one ? t.deliveryHeadingOne : t.deliveryHeadingMany;
  const blocks: string[] = [
    paragraph(
      fillMail(keysOnly ? t.keysBody : one ? t.deliveryBodyOne : t.deliveryBodyMany, {
        id: ctx.orderNumber,
        count: ctx.items.length,
      }),
    ),
  ];

  for (const item of ctx.items) {
    blocks.push(
      `<div style="margin:0 0 24px;padding:16px;border:1px solid #E5E5EA;border-radius:10px">
        <div style="font-weight:600;margin-bottom:4px">${esc(item.name)}</div>
        <div style="color:#5C5C66;font-size:13px;margin-bottom:12px">${esc(termsFor(item, t))}</div>
        ${button(t.download, item.url)}
      </div>`,
    );
  }

  if (ctx.licenceKeys.length > 0) {
    blocks.push(
      `<div style="margin:0 0 24px;padding:16px;border:1px solid #E5E5EA;border-radius:10px">
        <div style="font-weight:600;margin-bottom:8px">${esc(ctx.licenceKeys.length === 1 ? t.licenceKeyOne : t.licenceKeyMany)}</div>
        ${ctx.licenceKeys
          .map(
            (k) =>
              `<div style="font-size:13px;color:#5C5C66;margin-bottom:4px">${esc(k.productName)}: <code style="color:#16161D;font-size:14px">${esc(k.key)}</code></div>`,
          )
          .join("")}
      </div>`,
    );
  }

  blocks.push(paragraph(keysOnly ? t.keysKeepEmail : t.keepEmail));

  const footer = [
    keysOnly
      ? ctx.supportEmail
        ? fillMail(t.orderQuestionsContact, { email: esc(ctx.supportEmail) })
        : t.orderQuestionsReply
      : ctx.supportEmail
        ? fillMail(t.troubleContact, { email: esc(ctx.supportEmail) })
        : t.troubleReply,
  ];
  if (ctx.totalMinor != null && ctx.currency) {
    footer.unshift(`${fillMail(t.orderLine, { id: ctx.orderNumber })} · ${esc(money(ctx.totalMinor, ctx.currency, ctx.lang))}`);
  }

  return {
    subject: fillMail(keysOnly ? t.keysSubject : one ? t.deliverySubjectOne : t.deliverySubjectMany, { store: ctx.storeName }),
    html: renderHtml({
      storeName: ctx.storeName,
      heading,
      blocks,
      footer,
      lang: ctx.lang,
    }),
    text: renderText([
      heading,
      ``,
      fillMail(t.orderLine, { id: ctx.orderNumber }),
      ``,
      ...ctx.items.flatMap((item) => [
        `${item.name}`,
        `  ${termsFor(item, t)}`,
        `  ${item.url}`,
        ``,
      ]),
      ...(ctx.licenceKeys.length > 0
        ? [
            ctx.licenceKeys.length === 1 ? t.licenceKeyOne : t.licenceKeyMany,
            ...ctx.licenceKeys.map((k) => `  ${k.productName}: ${k.key}`),
            ``,
          ]
        : []),
      keysOnly ? t.keysKeepEmail : t.keepEmailText,
      ``,
      fillMail(t.signoff, { store: ctx.storeName }),
    ]),
  };
}
