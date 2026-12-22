import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, FileDown, LockKeyhole } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { BuilderExample } from "@/components/marketing/builder-example";
import { NextStep } from "@/components/marketing/next-step";
import { exampleLamp, LampThemes } from "@/components/marketing/store-example";
import { DiscoveryVisual, ImportVisual, lampSale, PaymentVisual, ShippingVisual, VariantsVisual } from "@/components/marketing/store-visuals";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "How to launch and run a store with Markii",
  description: "Follow a studio from importing products to taking orders. Try store themes, see how shopping agents find products and learn how to deliver downloads and memberships.",
};

const [cherry, olive, ink] = exampleLamp.variants;
const price = (minor: number) => formatMinor(minor, exampleLamp.currency);
const tour = [
  {
    title: "Bring your products over",
    visual: <ImportVisual />,
    body: "Milo Studio already sells lamps. The owner can paste a Shopify or WooCommerce store URL, upload a CSV or enter products by hand.",
    detail: "Review the listings before you import them. If the old store doesn’t share stock counts, Markii flags them so you can enter the quantities you have on hand.",
    link: "Import options",
    href: "/features#selling",
  },
  {
    title: "List one lamp in three finishes",
    visual: <VariantsVisual />,
    body: `Add the ${exampleLamp.name} as one product. Price ${cherry.title} and ${olive.title} at ${price(cherry.priceMinor)} each and ${ink.title} at ${price(ink.priceMinor)}.`,
    detail: "Track stock by finish. If Cherry sells out, you can stop orders for that finish and keep selling the other two.",
    link: "Catalog and inventory",
    href: "/features#selling",
  },
  {
    title: "Design the storefront",
    visual: <BuilderExample />,
    body: "Add the lamp photo and product details as blocks and arrange them yourself. Or ask the optional AI builder to adapt a template or create a layout from scratch. Compare Milo’s single-photo layout with a gallery of all three finishes.",
    detail: "Edit either draft by hand. Preview it on mobile and desktop, connect your domain and publish when you’re ready. AI assistance is in beta with monthly usage limits.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Help shoppers find a match",
    visual: <DiscoveryVisual />,
    body: `Someone asks a shopping assistant for a red desk lamp. With agent discovery on, the assistant can use the store’s guide to search the catalog, then read the ${cherry.title} finish’s price and availability from the product page.`,
    detail: "The same listing appears in storefront search. Check the readiness report for missing product information before launch. Each shopping assistant decides which products to recommend. With card payments on, one can also fill a cart and send the shopper a link to check and pay.",
    link: "Shopping agents and search",
    href: "/features#agents",
  },
  {
    title: "Take a card payment",
    visual: <PaymentVisual {...lampSale} />,
    body: `Connect Stripe or open a Stripe account through Markii Payments. Set up taxes and shipping rates. A shopper choosing Cherry sees a ${price(cherry.priceMinor)} item price before any extras.`,
    detail: "The charge goes to your Stripe account. Stripe handles payouts and processing fees. Markii bills your plan separately. Any sales fee comes out of the payout.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Ship the order and review sales",
    visual: <ShippingVisual store="Milo Studio" priceMinor={cherry.priceMinor} />,
    body: "In Orders, check that the lamp is paid for and still needs shipping. Buy the shipping label outside Markii, then record the shipment and tracking number.",
    detail: "Review paid orders, gross sales, refunds and net sales by currency. Export the filtered orders as a CSV for your records.",
    link: "Order management",
    href: "/features#orders",
  },
];

export default function OverviewPage() {
  return (
    <>
      <section className="mx-auto grid max-w-5xl items-center gap-10 px-6 pt-14 pb-16 md:grid-cols-2 md:py-20 lg:gap-16">
        <div>
          <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.04em] text-balance sm:text-5xl lg:text-6xl">
            See how an online store works.
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-pretty text-foreground/75">
            We’ll use a lighting shop called Milo Studio for this tour. The same tools work for a clothing brand, a pottery studio or a record shop. Try a theme, then follow one sale from listing to delivery.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink href="#tour" className="py-3">Follow the sale <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/sign-up" variant="secondary" className="py-3">Start free</ButtonLink>
          </div>
        </div>
        <LampThemes />
      </section>
      <section id="tour" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
          <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            From the first listing to the first shipment
          </h2>
          <ol className="mt-10 divide-y divide-border border-t border-border">
            {tour.map(({ title, body, detail, link, href, visual }, index) => (
              <li key={title} className="grid gap-5 py-10 last:pb-0 md:grid-cols-2 md:gap-x-10 md:py-14 lg:gap-x-16">
                <h3 className="flex gap-3 self-end text-2xl leading-snug font-semibold tracking-tight sm:text-3xl">
                  <span className="text-foreground/60">{index + 1}.</span>
                  {title}
                </h3>
                <div className="mx-auto w-full max-w-lg min-w-0 self-center md:col-start-2 md:row-span-2 md:row-start-1">
                  {visual}
                </div>
                <div className="space-y-3 leading-7 text-foreground/75">
                  <p>{body}</p>
                  <p>{detail}</p>
                  <Link className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover" href={href}>
                    {link} <ArrowRight size={16} />
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <section className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
        <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
          Selling downloads or memberships instead?
        </h2>
        <p className="mt-4 max-w-2xl leading-7 text-foreground/75">
          You can run an entirely digital store or sell files and memberships alongside physical goods. Digital sales have their own fee threshold.
        </p>
        <div className="mt-9 grid gap-8 md:grid-cols-2 md:gap-16">
          <div>
            <h3 className="flex items-center gap-3 text-xl font-semibold tracking-tight"><FileDown size={21} /> Sell a sewing pattern</h3>
            <p className="mt-3 leading-7 text-foreground/75">
              Attach the PDF to a digital product and set how long buyers can download it. Once the order is paid, Markii emails a private link. You can revoke access from the dashboard.
            </p>
          </div>
          <div>
            <h3 className="flex items-center gap-3 text-xl font-semibold tracking-tight"><LockKeyhole size={21} /> Teach photography</h3>
            <p className="mt-3 leading-7 text-foreground/75">
              Put lessons behind a membership and leave a public preview. A paying member signs in to read the full series. If they cancel their subscription, they keep access through the period they paid for.
            </p>
          </div>
        </div>
        <Link href="/features#digital" className="mt-6 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
          Explore digital sales <ArrowRight size={17} />
        </Link>
      </section>
      <NextStep />
    </>
  );
}
