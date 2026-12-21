import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { NextStep } from "@/components/marketing/next-step";
import { LampSales, StoreExample } from "@/components/marketing/store-example";
import { ButtonLink } from "@/components/ui/button";
import { expectedUnitAmountMinor } from "@/lib/billing/price-catalog";
import { planPricing } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Markii — Build an online store and sell directly to customers",
  description: "Sell physical goods, downloads and memberships from your own online store. Take card payments through Stripe and manage orders in Markii.",
};

export default function Home() {
  const starter = planPricing("starter");
  return (
    <>
      <section className="mx-auto grid max-w-5xl items-center gap-8 px-6 pt-12 pb-16 md:grid-cols-2 md:gap-7 md:py-20 lg:gap-14 lg:py-24">
        <div className="max-md:mx-auto max-md:max-w-xl max-md:text-center">
          <h1 className="text-[clamp(2.25rem,9vw,2.65rem)] leading-[1.04] font-semibold tracking-[-0.04em] text-balance md:text-[clamp(2.65rem,6.15vw,4.25rem)]">
            Build your own{" "}
            <span className="relative inline-block whitespace-nowrap">
              online store.
              <svg aria-hidden="true" viewBox="0 0 285 14" className="absolute inset-x-0 -bottom-[0.21em] w-full fill-brand">
                <path d="M2 10Q120 -8 282 8Q286 9 283 12Q133 3 4 14Q0 14 2 10Z" />
              </svg>
            </span>
          </h1>
          <p className="mt-7 max-w-md text-base leading-7 text-pretty text-foreground/75 max-md:mx-auto sm:text-lg sm:leading-8">
            Sell physical goods, downloads and memberships. With Markii, you can design your site, accept cards through Stripe and manage orders in one dashboard.
          </p>
          <div className="mt-7 flex flex-wrap gap-3 max-md:justify-center">
            <ButtonLink href="/sign-up" className="px-5 py-3">Start free <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="#example-sale" variant="secondary" className="px-5 py-3">See an example sale</ButtonLink>
          </div>
          <p className="mt-3 text-sm text-foreground/70">One month free. No credit card required.</p>
        </div>
        <div className="mx-auto w-full max-w-lg">
          <StoreExample />
          <p className="mt-3 text-center text-sm leading-6 text-foreground/70">
            Pick a finish. Switch to AI agent to see how shopping tools read its price and availability.
          </p>
        </div>
      </section>

      <section id="example-sale" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto grid max-w-5xl items-center gap-8 px-6 py-14 md:grid-cols-2 md:gap-10 md:py-20 lg:gap-16">
          <div>
            <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
              What happens when a shopper buys a lamp?
            </h2>
            <p className="mt-5 leading-7 text-foreground/75">
              Say a shopper picks Cherry and pays by card. Stripe processes the payment on your account. Markii records the order and updates stock for that finish.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              You ship the lamp. In Markii, add the tracking number and choose whether to send a shipping email.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Change the number of lamps sold to see how the fee works. Markii charges a sales fee only on the amount above your plan’s threshold.
            </p>
            <Link href="/overview" className="mt-5 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
              Take the store tour <ArrowRight size={17} />
            </Link>
          </div>
          <LampSales initialQuantity={1} />
        </div>
      </section>

      <section id="capabilities" className="mx-auto grid max-w-5xl scroll-mt-24 gap-9 px-6 py-16 md:grid-cols-2 md:py-20">
        <div>
          <h2 className="max-w-sm text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            What else can you sell?
          </h2>
          <p className="mt-4 max-w-sm leading-7 text-foreground/75">
            The same store can sell a finished product, a file to download or access to your work.
          </p>
          <Link href="/features" className="mt-5 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Explore store features <ArrowRight size={17} />
          </Link>
        </div>
        <dl className="divide-y divide-border">
          {[
            ["A downloadable design", "Sell a PDF of the lamp plans. After payment, the buyer gets a private download link. You set the expiry and download limit."],
            ["A workshop membership", "Publish lessons on members-only pages. Offer one-time access or a subscription that renews monthly or yearly."],
          ].map(([title, body]) => (
            <div key={title} className="py-5 first:pt-0 last:pb-0">
              <dt className="text-lg font-semibold tracking-tight">{title}</dt>
              <dd className="mt-1 leading-7 text-foreground/75">{body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="border-y border-border-nav bg-surface">
        <div className="mx-auto grid max-w-5xl gap-8 px-6 py-14 md:grid-cols-2 md:py-20">
          <div>
            <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
              Use your own Stripe account.
            </h2>
            <p className="mt-4 max-w-sm leading-7 text-foreground/75">
              Connect Stripe or set up a new Stripe account through Markii Payments. Stripe charges processing fees. Markii adds no surcharge for using your own account.
            </p>
          </div>
          <div>
            <h3 className="text-xl font-semibold tracking-tight">
              Starter costs {formatMinor(starter.monthlyPriceMinor, "USD")} a month
            </h3>
            <p className="mt-3 leading-7 text-foreground/75">
              Or pay {formatMinor(expectedUnitAmountMinor("starter", "year"), "USD")} a year, equivalent to {formatMinor(starter.annualPerMonthMinor, "USD")} a month. Physical and digital sales have separate 12-month thresholds. Memberships count as digital sales.
            </p>
            <Link className="mt-5 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover" href="/pricing">
              Compare plans and fees <ArrowRight size={17} />
            </Link>
          </div>
        </div>
      </section>
      <NextStep />
    </>
  );
}
