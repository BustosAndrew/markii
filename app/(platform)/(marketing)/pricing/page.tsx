import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { NextStep } from "@/components/marketing/next-step";
import { PlanComparison } from "@/components/marketing/plan-comparison";
import { LampSales } from "@/components/marketing/store-example";

export const metadata: Metadata = {
  title: "Pricing — Markii",
  description: "Compare monthly and yearly plans, storefront limits and fees on physical and digital sales. Try Markii for one month without a credit card.",
};

const included = [
  "Unlimited staff seats",
  "Store builder with live preview",
  "Product data AI shopping agents can read",
  "Digital delivery and memberships",
  "API and MCP access",
  "Separate sales meters for physical and digital goods",
];

export default function PricingPage() {
  return (
    <>
      <section className="mx-auto max-w-5xl px-6 pt-14 pb-16 sm:pt-20">
        <div className="mx-auto max-w-2xl text-center">
          <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-6xl">
            Start with a{" "}
            <span className="relative inline-block whitespace-nowrap">
              free month.
              <svg aria-hidden="true" viewBox="0 0 310 14" className="absolute inset-x-0 -bottom-[0.2em] w-full fill-brand">
                <path d="M2 10Q130 -8 307 8Q311 9 308 12Q145 3 4 14Q0 14 2 10Z" />
              </svg>
            </span>
          </h1>
          <p className="mx-auto mt-7 max-w-xl text-lg leading-8 text-pretty text-foreground/75">
            No card required. After the trial, choose a paid plan to keep your store online. Compare store limits, storage and sales fees below.
          </p>
        </div>
        <PlanComparison />
        <p className="mx-auto mt-5 max-w-2xl text-center text-sm leading-6 text-pretty text-foreground/75">
          Prices in USD before tax. Stripe processing fees are separate. Markii charges no extra fee for connecting your own Stripe account.
        </p>
        <div className="mt-3 text-center">
          <Link href="#sales-fee" className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Try the sales fee example <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      <section id="sales-fee" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto grid max-w-5xl items-center gap-8 px-6 py-14 md:grid-cols-2 md:py-20 lg:gap-20">
          <div>
            <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
              When does Markii charge a sales fee?
            </h2>
            <p className="mt-5 leading-7 text-foreground/75">
              Your plan has two separate thresholds for the last 12 months of net sales. Lamps count toward the physical threshold. Downloads and memberships count toward the digital one.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Each month, Markii charges only on the portion of that month’s sales above the relevant threshold. The fee goes on your Markii invoice. You keep your plan.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Compare 10 lamps with 12 to see how crossing Starter’s threshold changes the fee.
            </p>
          </div>
          <LampSales initialQuantity={12} />
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-7 border-b border-border px-6 py-14 sm:py-20 md:grid-cols-[2fr_3fr]">
        <div>
          <h2 className="text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">On every plan</h2>
          <Link href="/features" className="mt-4 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Explore all features <ArrowRight size={16} />
          </Link>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {included.map((item) => (
            <li key={item} className="flex items-start gap-2.5 leading-6 text-foreground/75">
              <Check size={17} aria-hidden="true" className="mt-1 shrink-0 text-brand" />
              {item}
            </li>
          ))}
        </ul>
      </section>
      <NextStep />
    </>
  );
}
