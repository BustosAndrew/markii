import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { NextStep } from "@/components/marketing/next-step";
import { StoreExample } from "@/components/marketing/store-example";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Product overview — Markii",
  description: "See how to design a storefront, publish a catalog that AI agents can read, take payments and manage orders with Markii.",
};

const tour = [
  {
    title: "Give each option its own price and stock",
    body: "Import a catalog or add products yourself. If the cherry lamp sells out, you can keep selling the olive one. Set each variant to stop at zero or keep taking orders.",
    detail: "Offer extras like gift wrap in the cart. If an add-on is required, shoppers see it on the product page and pay for it with every unit.",
    link: "Products and checkout",
    href: "/features#selling",
  },
  {
    title: "Show AI agents what’s for sale",
    body: "A shopper sees photos, finishes and prices. An AI shopping agent can read the same product’s options, prices and availability as structured data on the page.",
    detail: "Agent discovery is on by default and publishes guides to your store. The readiness report flags issues like missing descriptions and unavailable products. It doesn’t guarantee a recommendation.",
    link: "AI and developer tools",
    href: "/features#agents",
  },
  {
    title: "Take payment directly",
    body: "Connect your Stripe account to accept cards, or set up Markii Payments if you don’t have one. You can also enable USDC payments through x402 for compatible agents buying eligible products priced in USD.",
    detail: "Markii never holds your money. Stripe charges its usual processing fees. Markii charges your subscription, plus a fee only on sales above your plan’s thresholds.",
    link: "View pricing",
    href: "/pricing",
  },
  {
    title: "Follow each order after checkout",
    body: "See what sold, what was paid and what still needs shipping. Record tracking details and send updates. You arrange shipping and buy labels outside Markii.",
    detail: "Selling digital goods instead? Attach a file or supply license keys. After payment, the buyer can receive a private download link or an assigned key.",
    link: "Explore all features",
    href: "/features",
  },
];

export default function OverviewPage() {
  return (
    <>
      <section className="mx-auto grid max-w-5xl items-center gap-10 px-6 pt-14 pb-16 md:grid-cols-2 md:py-20 lg:gap-16">
        <div>
          <p className="mb-4 text-sm font-medium text-foreground/70">Product overview</p>
          <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.04em] text-balance sm:text-5xl lg:text-6xl">
            Build a store that feels like yours.
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-pretty text-foreground/75">
            Start with a theme. Arrange blocks, add your products and preview the result on different screens. You decide when to publish.
          </p>
          <p className="mt-4 leading-7 text-foreground/75">
            Want a hand? The brand agent can edit your draft while you watch the preview. It’s in beta and has usage limits.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink href="/sign-up" className="py-3">Start free <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/pricing" variant="secondary" className="py-3">See pricing</ButtonLink>
          </div>
        </div>
        <StoreExample themes />
      </section>
      <section className="border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
          <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            Follow a product from listing to delivery.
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
