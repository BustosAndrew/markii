import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AssistantChat } from "@/components/marketing/assistant-chat";
import { BuilderExample } from "@/components/marketing/builder-example";
import { DeliveryStory } from "@/components/marketing/delivery-story";
import { NextStep } from "@/components/marketing/next-step";
import { feePercent, planNames, planPrice } from "@/components/marketing/price";
import { CoffeePhoto, exampleCoffee, LampStory } from "@/components/marketing/store-example";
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
const plans = planCatalog();
const rates = plans.flatMap(({ overageRateBps }) => [overageRateBps.physical, overageRateBps.digital]);
const gift = exampleCoffee.variants[1];

export default function Home() {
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
              Start with a theme, add your photos and move things around until it looks right. Prefer a head start? Describe your shop and edit the draft AI makes.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Nothing goes live until you publish.
            </p>
            <p className="mt-4 text-sm leading-6 text-foreground/70">AI site building is in beta with monthly usage limits.</p>
            <Link href="/features#storefront" className={link}>
              See the store builder <ArrowRight size={17} />
            </Link>
          </div>
          <BuilderExample />
        </div>
      </section>

      <section id="ai-shopping" className="scroll-mt-24 bg-[#e4e8f2]">
        <div className="mx-auto grid max-w-5xl items-center gap-10 px-6 py-16 md:grid-cols-2 md:py-24 lg:gap-16">
          <div>
            <h2 className="text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance lg:text-5xl">
              Let customers shop by asking AI.
            </h2>
            <p className="mt-6 max-w-md text-lg leading-8 text-pretty text-foreground/80">
              Some people would rather ask an assistant than search. It can find your product, check that it’s in stock and fill a cart. Your customer looks it over and pays by card.
            </p>
            <p className="mt-4 max-w-md leading-7 text-foreground/80">
              Add your products as usual. There’s nothing technical to set up.
            </p>
            <p className="mt-4 max-w-md text-sm leading-6 text-foreground/75">
              Each assistant decides what to recommend, so a sale isn’t guaranteed.
            </p>
            <Link className={link} href="/features#agents">
              More about AI shopping <ArrowRight size={17} />
            </Link>
          </div>
          <AssistantChat
            ask="I need a coffee gift under $50."
            reply="Here’s one from Ridge Roasters:"
            name={exampleCoffee.name}
            option={gift.title}
            priceMinor={gift.priceMinor}
            photo={<CoffeePhoto />}
          />
        </div>
      </section>

      <section id="delivery" className="mx-auto max-w-5xl scroll-mt-24 px-6 py-14 md:py-20">
        <h2 className={heading}>From paid order to front door.</h2>
        <p className="mt-4 mb-8 max-w-2xl leading-7 text-foreground/75">
          You make it and ship it your way. Markii handles the emails, the stock count and the records.
        </p>
        <DeliveryStory />
        <Link className={link} href="/features#orders">See how orders look <ArrowRight size={17} /></Link>
      </section>

      <section id="plans" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14 md:py-20">
          <h2 className={heading}>Free for a month, then from {planPrice(plans[0].annualPerMonthMinor)} a month.</h2>
          <dl className="mt-9 grid divide-y divide-border border-y border-border md:grid-cols-3 md:divide-x md:divide-y-0">
            {plans.map((plan) => (
              <div key={plan.planId} className="py-6 md:px-7 md:first:pl-0 md:last:pr-0">
                <dt className="text-lg font-semibold tracking-tight">{planNames[plan.planId]}</dt>
                <dd className="mt-2">
                  <span className="text-4xl font-semibold tracking-[-0.04em]">{planPrice(plan.annualPerMonthMinor)}</span>
                  <span className="text-foreground/75"> / month</span>
                  <span className="mt-1 block text-sm text-foreground/75">
                    {planPrice(expectedUnitAmountMinor(plan.planId, "year"))} billed yearly, or {planPrice(plan.monthlyPriceMinor)} month to month
                  </span>
                  <span className="mt-4 block leading-7">
                    {plan.storeLimit} {plan.storeLimit === 1 ? "store" : "stores"}. No sales fee until you pass {planPrice(plan.gmvThresholdMinor)} in 12 months.
                  </span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 max-w-3xl leading-7 text-foreground/75">
            Physical and digital sales each get their own limit. Past it, Markii takes {feePercent(Math.min(...rates))} to {feePercent(Math.max(...rates))} of the sales above the limit, depending on your plan and what you sell. Stripe’s card fees are separate.
          </p>
          <Link className={link} href="/pricing">Compare plans and fees <ArrowRight size={17} /></Link>
        </div>
      </section>
      <NextStep title="What would you put in your store?" />
    </>
  );
}
