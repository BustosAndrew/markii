import { button, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * A store's own domain now opens another store, because someone proved they
 * control it (D140). To the merchant who had it. **Never says who took it.**
 */
export function domainMoved(ctx: {
  storeName: string;
  domain: string;
  storefrontUrl: string;
  domainsUrl: string;
  supportAddress: string;
}): RenderedEmail {
  // A merchant chooses this name, and it lands in a subject line.
  const store = ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80);
  const subject = `${ctx.domain} no longer opens ${store}`;
  const body = [
    `Someone proved that they control ${ctx.domain} by adding a record to its DNS, and connected it to another Markii store. It has been disconnected from ${store}.`,
    `Your store is still open at ${ctx.storefrontUrl}. Nothing else about it has changed.`,
    `If you still own ${ctx.domain}, check who can change its DNS, then connect it again from your store's domain settings. If you need help, write to ${ctx.supportAddress}.`,
  ];
  return {
    subject,
    html: renderHtml({ storeName: "Markii", heading: subject, blocks: [...body.map(paragraph), button("Open domain settings", ctx.domainsUrl)] }),
    text: renderText([subject, ...body.flatMap((l) => ["", l]), "", `Open domain settings: ${ctx.domainsUrl}`]),
  };
}
