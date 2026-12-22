import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { BuilderExample } from "@/components/marketing/builder-example";
import { NextStep } from "@/components/marketing/next-step";
import { CoffeeExample, LampStory, PrintSales } from "@/components/marketing/store-example";
import { WaysToSell } from "@/components/marketing/ways-to-sell";
import { ButtonLink } from "@/components/ui/button";
import { expectedUnitAmountMinor } from "@/lib/billing/price-catalog";
import { planCatalog } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Markii — Build an online store for people and AI agents",
  description: "Build an online store and sell physical goods, downloads and memberships. Shoppers and AI agents can search one catalog for products, prices and availability.",
};

const section = "mx-auto grid max-w-5xl items-center gap-9 px-6 py-14 md:grid-cols-2 md:gap-10 md:py-20 lg:gap-16";
const heading = "text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl";
const link = "mt-5 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover";
const usd = (minor: number) => formatMinor(minor, "USD");

export default function Home() {
  const starter = planCatalog().find((plan) => plan.planId === "starter")!;
  return (
    <>
      <section className="mx-auto grid max-w-5xl items-center gap-5 px-6 pt-8 pb-14 md:grid-cols-2 md:gap-7 md:py-20 lg:gap-12 lg:py-24">
        <div className="max-md:mx-auto max-md:max-w-xl max-md:text-center">
          <h1 className="text-[clamp(2rem,10vw,3.25rem)] leading-[1.06] font-semibold tracking-[-0.04em] text-balance md:text-[clamp(2.625rem,5.6vw,3.75rem)]">
            <span className="block">Build your store.</span>{" "}
            Sell to people and{" "}
            <span className="relative inline-block whitespace-nowrap">
              AI agents.
              <svg aria-hidden="true" viewBox="0 0 285 14" className="absolute inset-x-0 -bottom-[0.21em] w-full fill-brand">
                <path d="M2 10Q120 -8 282 8Q286 9 283 12Q133 3 4 14Q0 14 2 10Z" />
              </svg>
            </span>
          </h1>
          <p className="mt-6 max-w-md text-base leading-7 text-pretty text-foreground/75 max-md:mx-auto sm:text-lg sm:leading-8">
            Sell physical goods, downloads and memberships. Customers can shop your site, or ask an AI agent to find a product and fill a cart they pay for by card.
          </p>
          <div className="mt-6 flex flex-wrap gap-3 max-md:justify-center md:mt-7">
            <ButtonLink href="/sign-up" className="px-5 py-3">Start free <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/overview" variant="secondary" className="px-5 py-3">Take the store tour</ButtonLink>
          </div>
          <p className="mt-3 text-sm text-foreground/70">One month free. No credit card required.</p>
        </div>
        <div className="mx-auto w-full max-w-lg">
          <LampStory />
        </div>
      </section>

      <WaysToSell />

      <section id="builder" className="scroll-mt-24">
        <div className={section}>
          <div className="md:order-last">
            <h2 className={heading}>Design it yourself or let AI build the first draft.</h2>
            <p className="mt-5 leading-7 text-foreground/75">
              Start with a theme, add photos, text and collections as blocks, and arrange them how you like. You can build and publish every page without using AI.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Want a head start? Describe your shop in chat. Markii’s AI can adapt a template or create a layout from scratch using your products and photos. Watch the draft take shape, then ask for changes or edit it yourself.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Either way, preview your store on mobile and desktop, connect your domain and publish when you’re ready.
            </p>
            <p className="mt-4 text-sm leading-6 text-foreground/70">AI site building is in beta with monthly usage limits.</p>
            <Link href="/features#storefront" className={link}>
              Explore the store builder <ArrowRight size={17} />
            </Link>
          </div>
          <BuilderExample variant="shops" />
        </div>
      </section>

      <section className="border-y border-border-nav bg-surface">
        <div className={section}>
          <div>
            <h2 className={heading}>One listing for shoppers and AI agents.</h2>
            <p className="mt-5 leading-7 text-foreground/75">
              Whether someone searches your store for coffee or asks an AI assistant to find a gift, they need to know which options are in stock and what each one costs.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Markii publishes those details on your product page in a format shopping agents can read. Change a price once and both views update. Your readiness report flags missing details that could make a product harder to find.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              With card payments on, an agent can also fill a cart and send your customer a link. They check the order and pay in your store’s currency.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Add products by hand or import them from Shopify, WooCommerce or a CSV. In this example, choose a bag size and switch to AI agent to see the same listing as data.
            </p>
            <Link className={link} href="/features#agents">
              How AI discovery works <ArrowRight size={17} />
            </Link>
          </div>
          <CoffeeExample />
        </div>
      </section>

      <section className={section}>
        <div className="self-start">
          <h2 className={heading}>Run the store from checkout to delivery.</h2>
          <p className="mt-5 leading-7 text-foreground/75">
            Connect your own Stripe account at no extra charge, or open one through Markii Payments. Stripe processes card payments and pays you directly. Its processing fees are separate.
          </p>
          <Link className={link} href="/features#checkout">Explore checkout and payments <ArrowRight size={17} /></Link>
        </div>
        <dl className="divide-y divide-border">
          {[
            ["Before checkout", "Set shipping rates by region, configure tax and offer discount codes. Turn on a reminder email for shoppers who leave a cart behind."],
            ["When an order comes in", "See what’s paid and what still needs shipping. Markii updates inventory and sends receipts. You pack and ship physical orders, then add tracking."],
            ["When customers come back", "Look up past orders, issue refunds and manage membership access. Give teammates access by role and store, with unlimited staff seats on every plan."],
          ].map(([title, body]) => (
            <div key={title} className="py-5 first:pt-0 last:pb-0">
              <dt className="text-xl font-semibold tracking-tight">{title}</dt>
              <dd className="mt-2 leading-7 text-foreground/75">{body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="example-sale" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className={section}>
          <div>
            <h2 className={heading}>What does it cost to sell on Markii?</h2>
            <p className="mt-5 leading-7 text-foreground/75">
              After your free month, Starter costs {usd(starter.monthlyPriceMinor)} a month or {usd(expectedUnitAmountMinor("starter", "year"))} a year ({usd(starter.annualPerMonthMinor)} per month).
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              On Starter, you pay no Markii sales fee on the first {usd(starter.gmvThresholdMinor)} in physical sales and the first {usd(starter.gmvThresholdMinor)} in digital sales over the past 12 months. Memberships count as digital.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Change the quantity in the example to see how the fee works. Only sales above the threshold carry a fee, which comes out of your payout. You can stay on the same plan.
            </p>
            <Link className={link} href="/pricing">Compare plans and fees <ArrowRight size={17} /></Link>
          </div>
          <PrintSales initialQuantity={1} />
        </div>
      </section>
      <NextStep />
    </>
  );
}
