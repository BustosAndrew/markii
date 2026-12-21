import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { NextStep } from "@/components/marketing/next-step";
import { exampleLamp, StoreExample } from "@/components/marketing/store-example";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Product overview — Markii",
  description: "Follow an example lamp from listing to checkout, shipping and sales reporting. Try storefront themes and see how payments work in Markii.",
};

const [cherry, olive, ink] = exampleLamp.variants;
const price = (minor: number) => formatMinor(minor, exampleLamp.currency);
const tour = [
  {
    title: "List one lamp in three finishes",
    body: `Add the ${exampleLamp.name} as one product. Price ${cherry.title} and ${olive.title} at ${price(cherry.priceMinor)} each and ${ink.title} at ${price(ink.priceMinor)}.`,
    detail: "Track stock by finish. If Cherry sells out, you can stop orders for that finish and keep selling the other two.",
    link: "Catalog and inventory",
    href: "/features#selling",
  },
  {
    title: "Publish your product page",
    body: "Arrange photos, product details and the purchase button in the editor. Preview the page on mobile and desktop before you publish.",
    detail: "Markii also puts each finish’s price and availability into a format AI shopping tools can read. You maintain one listing for both audiences.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Take a card payment",
    body: `Connect Stripe or open a Stripe account through Markii Payments. Set up taxes and shipping rates. A shopper choosing Cherry sees a ${price(cherry.priceMinor)} item price before any extras.`,
    detail: "The charge goes to your Stripe account. Stripe handles payouts and processing fees. Markii bills your plan and any applicable sales fee separately.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Ship the order and review sales",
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
          <p className="mb-4 text-sm font-medium text-foreground/70">Product overview</p>
          <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.04em] text-balance sm:text-5xl lg:text-6xl">
            From product page to paid order.
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-pretty text-foreground/75">
            Try a theme on this example lamp store. Then follow a sale to see what your customer sees, what Markii handles and what you do after checkout.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink href="#tour" className="py-3">Follow the sale <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/sign-up" variant="secondary" className="py-3">Start free</ButtonLink>
          </div>
        </div>
        <StoreExample themes />
      </section>
      <section id="tour" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
          <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            Selling the Milo table lamp
          </h2>
          <ol className="mt-10 divide-y divide-border border-t border-border">
            {tour.map(({ title, body, detail, link, href }, index) => (
              <li key={title} className="grid gap-4 pt-8 pb-10 last:pb-0 md:grid-cols-[2fr_3fr] md:gap-14">
                <h3 className="flex gap-4 text-xl leading-snug font-semibold tracking-tight sm:text-2xl">
                  <span className="text-foreground/60">{index + 1}.</span>
                  {title}
                </h3>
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
      <NextStep />
    </>
  );
}
