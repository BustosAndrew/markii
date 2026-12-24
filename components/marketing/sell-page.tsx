import { Suspense, type ComponentProps } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { planCatalog } from "@/lib/plans";
import { NextStep } from "./next-step";
import { feePercent, planNames, planPrice } from "./price";
import type { StoreTypeId } from "./store-types";
import { Tour } from "./tour";
import { TourSwitch, TourView } from "./tour-switch";
import { OtherStoreTypes } from "./ways-to-sell";

type Fact = readonly [name: string, detail: string];

const heading = "text-2xl leading-tight font-semibold tracking-[-0.03em] text-balance sm:text-3xl";

function Facts({ title, facts }: { title: string; facts: readonly Fact[] }) {
  return (
    <section className="grid gap-x-16 gap-y-8 border-border py-14 not-first:border-t sm:py-16 lg:grid-cols-[1fr_2fr]">
      <h2 className={heading}>{title}</h2>
      <dl className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
        {facts.map(([name, detail]) => (
          <div key={name}>
            <dt className="font-semibold">{name}</dt>
            <dd className="mt-1 leading-7 text-foreground/75">{detail}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Downloads and memberships are one fee class, with a limit of their own (D39). */
function SalesFee({ kind }: { kind: "physical" | "digital" }) {
  return (
    <section className="border-y border-border-nav bg-surface">
      <div className="mx-auto max-w-5xl px-6 py-14 sm:py-16">
        <h2 className={heading}>What Markii takes from a sale</h2>
        <p className="mt-3 max-w-2xl leading-7 text-foreground/75">
          {kind === "physical"
            ? "Nothing until you pass your plan’s limit, then a small part of the sales above it. Physical products have their own limit, separate from downloads and memberships."
            : "Nothing until you pass your plan’s limit, then a small part of the sales above it. Downloads and memberships share one limit, separate from physical products."}
        </p>
        <dl className="mt-8 grid divide-y divide-border border-y border-border md:grid-cols-3 md:divide-x md:divide-y-0">
          {planCatalog().map((plan) => (
            <div key={plan.planId} className="py-5 md:px-7 md:first:pl-0 md:last:pr-0">
              <dt className="font-semibold">{planNames[plan.planId]}</dt>
              <dd className="mt-1 leading-7 text-pretty text-foreground/75">
                No sales fee on the first {planPrice(plan.gmvThresholdMinor)} in 12 months, then {feePercent(plan.overageRateBps[kind])} of sales above it.
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 leading-7 text-foreground/75">Your plan’s price and Stripe’s card fees are separate.</p>
        <Link href="/pricing#sales-fee" className="mt-3 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
          Estimate your fee <ArrowRight size={16} />
        </Link>
      </div>
    </section>
  );
}

/**
 * One kind of store, told through an example shop: opening it from scratch, or
 * moving it from another platform, behind the same toggle as the overview.
 * `limits` is what Markii does not do for this kind of seller; a page without it
 * would be selling a surprise. The moving tour must say what an import leaves behind.
 */
export function SellPage({ type, first, moving, more, limits, closing }: {
  type: StoreTypeId;
  first: ComponentProps<typeof Tour>;
  moving: ComponentProps<typeof Tour>;
  more: { title: string; facts: readonly Fact[] };
  limits: { title: string; facts: readonly Fact[] };
  closing: string;
}) {
  const half = (path: "first" | "moving") => (
    <div key={path}>
      <Tour {...(path === "moving" ? moving : first)} />
      <div className="mx-auto max-w-5xl px-6">
        <Facts {...more} />
        <Facts {...limits} />
      </div>
      <SalesFee kind={type === "physical" ? "physical" : "digital"} />
      <OtherStoreTypes current={type} moving={path === "moving"} />
    </div>
  );
  return (
    <>
      <Suspense fallback={<TourView path="first">{half("first")}</TourView>}>
        <TourSwitch first={half("first")} moving={half("moving")} />
      </Suspense>
      <div className="border-t border-border-nav"><NextStep title={closing} /></div>
    </>
  );
}
