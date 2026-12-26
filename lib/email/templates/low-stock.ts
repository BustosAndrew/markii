import { button, paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * "Running low" (§24, D81) — to the merchant, not a shopper, so it goes via
 * `sendPlatformMail` and in English like the rest of Markii.
 */
export type LowStockItem = {
  /** With its option: "Mug (Blue)". */
  name: string;
  left: number;
  /** The merchant lets it sell past zero, so it is out of stock and still for sale. */
  oversells: boolean;
};
export type LowStockContext = {
  storeName: string;
  soldOut: LowStockItem[];
  low: LowStockItem[];
  /** The store's products in the dashboard. */
  url: string;
  /** Where this mail is changed or switched off. */
  settingsUrl: string;
};

/** Of each kind. An email of hundreds is not read; the catalogue has the rest. */
const SHOWN = 30;

function listed(items: LowStockItem[], line: (i: LowStockItem) => string): string[] {
  const more = items.length - SHOWN;
  return [...items.slice(0, SHOWN).map(line), ...(more > 0 ? [`and ${more} more`] : [])];
}

export function lowStock(ctx: LowStockContext): RenderedEmail {
  // A merchant chooses these names, and they land in a subject line.
  const oneLine = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
  const store = oneLine(ctx.storeName, 80);
  const { soldOut, low } = ctx;
  const all = [...soldOut, ...low];
  const what = oneLine(all[0]?.name ?? "", 60) + (all.length > 1 ? ` and ${all.length - 1} more` : "");
  const heading = soldOut.length === 0 ? "Running low" : low.length === 0 ? "Out of stock" : "Out of stock or running low";

  const out = listed(soldOut, (i) => (i.oversells ? `${i.name}: still for sale, because you allow overselling` : i.name));
  const few = listed(low, (i) => `${i.name}: ${i.left} left`);
  const off = `You can change when these emails are sent, or turn them off, in the settings for ${store}: ${ctx.settingsUrl}`;

  return {
    subject: `${heading} on ${store}: ${what}`,
    html: renderHtml({
      storeName: "Markii",
      heading: `${heading} on ${store}`,
      blocks: [
        ...(out.length ? [paragraph("Out of stock:"), paragraphLines(out)] : []),
        ...(few.length ? [paragraph("Running low:"), paragraphLines(few)] : []),
        button("View products", ctx.url),
        paragraph(off),
      ],
    }),
    text: renderText([
      `${heading} on ${store}`,
      ...(out.length ? ["", "Out of stock:", ...out.map((l) => `- ${l}`)] : []),
      ...(few.length ? ["", "Running low:", ...few.map((l) => `- ${l}`)] : []),
      "",
      `View products: ${ctx.url}`,
      "",
      off,
    ]),
  };
}
