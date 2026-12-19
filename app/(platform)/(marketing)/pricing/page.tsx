import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { Lamp } from "@/components/marketing/lamp";
import { NextStep } from "@/components/marketing/next-step";
import { PlanComparison } from "@/components/marketing/plan-comparison";
import { exampleLamp } from "@/components/marketing/store-example";
import { computeThresholdFee } from "@/lib/billing/fees";
import { planCatalog } from "@/lib/plans";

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

function FeeExample() {
  const starter = planCatalog().find((plan) => plan.planId === "starter")!;
  const lamp = exampleLamp.variants[0];
  const money = (minor: number) => formatMinor(minor, exampleLamp.currency);
  // First month of sales: the period and the trailing 12 months are identical.
  const quantity = 12;
  const sales = lamp.priceMinor * quantity;
  const { billableMinor, feeMinor } = computeThresholdFee({
    periodNetSalesMinor: sales,
    t12NetSalesMinor: sales,
    thresholdMinor: starter.gmvThresholdMinor,
    overageRateBps: starter.overageRateBps.physical,
  });

  return (
    <figure className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-md sm:p-7">
      <figcaption className="text-sm font-medium text-foreground/75">Example · First month on Starter</figcaption>
      <div className="my-5 flex items-center gap-4">
        <div aria-hidden="true" className="w-24 shrink-0 overflow-hidden rounded-[var(--radius-control)]">
          <Lamp finish={lamp.title} thumbnail />
        </div>
        <div>
          <p className="font-semibold tracking-tight">{exampleLamp.name}</p>
          <p className="text-sm text-foreground/75">{quantity} sold at {money(lamp.priceMinor)} each</p>
        </div>
      </div>
      <dl className="space-y-3 text-sm tabular-nums">
        {([
          ["Physical sales", sales],
          ["Physical threshold", starter.gmvThresholdMinor],
          ["Sales above threshold", billableMinor],
        ] as const).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-foreground/75">{label}</dt>
            <dd>{money(value)}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-border pt-4 font-semibold">
          <dt>Markii sales fee ({starter.overageRateBps.physical / 100}%)</dt>
          <dd className="text-xl tracking-tight">{money(feeMinor)}</dd>
        </div>
      </dl>
    </figure>
  );
}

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
            No credit card required. Choose a plan based on how many stores you run and how much you sell.
          </p>
        </div>
        <PlanComparison />
        <p className="mx-auto mt-5 max-w-2xl text-center text-sm leading-6 text-pretty text-foreground/75">
          Prices in USD, before applicable taxes. Physical and digital net sales each have their own threshold, measured over the last 12 months.
        </p>
      </section>

      <section className="border-y border-border-nav bg-surface">
        <div className="mx-auto grid max-w-5xl items-center gap-8 px-6 py-14 md:grid-cols-2 md:py-20 lg:gap-20">
          <div>
            <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
              What happens when you cross a threshold?
            </h2>
            <p className="mt-5 leading-7 text-foreground/75">
              Markii charges a fee only on the part of that month’s sales above the threshold. You keep your plan, and there’s no fee on earlier sales.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Sell lamps and downloadable plans to build them? The lamps count toward physical sales. The plans count toward digital sales, along with memberships.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              This fee appears on your Markii invoice, alongside your subscription. It’s the same whether you use your own Stripe account or Markii Payments. Stripe charges its usual processing fees separately, and Markii adds nothing to them.
            </p>
          </div>
          <FeeExample />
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
