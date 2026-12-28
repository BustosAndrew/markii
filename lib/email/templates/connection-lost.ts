import { button, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * A merchant's own domain stopped working, and only they can fix it (D158). To the
 * merchant, once per break, so it goes via `sendPlatformMail`.
 */
export type ConnectionLostContext =
  | { kind: "store"; domain: string; storeName: string; storefrontUrl: string; settingsUrl: string }
  | { kind: "email"; domain: string; settingsUrl: string };

export function connectionLost(ctx: ConnectionLostContext): RenderedEmail {
  // A merchant chooses this name, and it lands in a subject line.
  const store = ctx.kind === "store" ? ctx.storeName.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const subject = ctx.kind === "store" ? `${ctx.domain} no longer opens ${store}` : `We can no longer send your email from ${ctx.domain}`;
  const body =
    ctx.kind === "store"
      ? [
          `We checked ${ctx.domain} on two days and it did not lead to your store. The domain may have expired, or its DNS records may have been changed or removed.`,
          `Your store is still open at ${ctx.storefrontUrl}. Links in emails to your customers use ${ctx.domain}, so they will not open until this is fixed.`,
          "Check that the domain is renewed and that its records match the ones in your domain settings. If you no longer use it, disconnect it there and those links will use your store's Markii address.",
        ]
      : [
          `The DNS records that prove your email comes from ${ctx.domain} are missing or have changed. We checked on two days.`,
          "Your customers still get their emails. Until this is fixed, they come from your store's Markii address, under your store's name.",
          `Check that ${ctx.domain} is renewed and that its records match the ones in your email settings. We check every day and will send from it again once they do.`,
        ];
  const label = ctx.kind === "store" ? "Open domain settings" : "Open email settings";
  return {
    subject,
    html: renderHtml({ storeName: "Markii", heading: subject, blocks: [...body.map(paragraph), button(label, ctx.settingsUrl)] }),
    text: renderText([subject, ...body.flatMap((l) => ["", l]), "", `${label}: ${ctx.settingsUrl}`]),
  };
}
