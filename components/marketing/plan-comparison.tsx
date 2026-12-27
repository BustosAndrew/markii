"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { expectedUnitAmountMinor, type BillingInterval } from "@/lib/billing/price-catalog";
import { tokenAmount } from "@/lib/ops-agents/config";
import { planCatalog } from "@/lib/plans";
import { feePercent, planNames, planPrice } from "./price";

const plans = planCatalog();
const fit = {
  starter: "For launching your first shop or selling a small catalog.",
  growth: "For established sellers adding a second brand or selling at higher volumes.",
  scale: "For teams running several stores or managing a large library of digital products.",
};

/** On a phone three tall cards can't be compared, so the plans share one short table. */
function PhonePlans({ yearly }: { yearly: boolean }) {
  const rows: [string, (plan: (typeof plans)[number]) => string][] = [
    [yearly ? "Price per month, billed yearly" : "Price per month", (p) => planPrice(yearly ? p.annualPerMonthMinor : p.monthlyPriceMinor)],
    ...(yearly ? [["Yearly total", (p) => planPrice(expectedUnitAmountMinor(p.planId, "year"))] as [string, (plan: (typeof plans)[number]) => string]] : []),
    ["Stores", (p) => String(p.storeLimit)],
    ["Storage for files you sell", (p) => `${p.media.storageGb} GB`],
    ["Abandoned carts kept for up to", (p) => `${p.abandonedCartMaxDays} days`],
    ["AI agents, Sonnet tokens a month", (p) => tokenAmount(p.aiTokensPerMonth.sonnet)],
    ["No sales fee up to, each year", (p) => planPrice(p.gmvThresholdMinor)],
    ["Fee after that on physical goods", (p) => feePercent(p.overageRateBps.physical)],
    ["Fee after that on downloads and memberships", (p) => feePercent(p.overageRateBps.digital)],
  ];
  return (
    <div className="mt-7 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-md md:hidden">
      <table className="w-full table-fixed text-left">
        <caption className="sr-only">Compare plans</caption>
        <thead>
          <tr>{plans.map(({ planId }) => <th key={planId} scope="col" className="pb-3 text-lg font-semibold tracking-tight">{planNames[planId]}</th>)}</tr>
        </thead>
        {rows.map(([label, value], index) => (
          <tbody key={label} className="border-t border-border">
            <tr><th scope="rowgroup" colSpan={3} className="pt-3 text-sm font-normal text-foreground/75">{label}</th></tr>
            <tr>{plans.map((plan) => <td key={plan.planId} className={index === 0 ? "pb-3 text-2xl font-semibold tracking-tight" : "pb-3 font-medium"}>{value(plan)}</td>)}</tr>
          </tbody>
        ))}
      </table>
      <p className="border-t border-border pt-3 text-sm leading-6 text-foreground/75">Everything you sell counts toward the yearly limit, which starts again on January 1. You only pay the fee on the part above it. Sales in other currencies are converted to US dollars first.</p>
      <ButtonLink href="/sign-up" className="mt-4 w-full py-3">Start free <ArrowRight size={16} /></ButtonLink>
      <p className="mt-2 text-center text-sm text-foreground/75">You choose a plan later.</p>
    </div>
  );
}

export function PlanComparison() {
  const [interval, setInterval] = useState<BillingInterval>("year");
  const yearly = interval === "year";
  return (
    <>
      <div role="group" aria-label="Billing frequency" className="mx-auto mt-7 flex w-fit rounded-[var(--radius-control)] bg-hover p-1">
        {(["month", "year"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={interval === option}
            onClick={() => setInterval(option)}
            className="min-h-10 rounded-[var(--radius-control)] px-6 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground aria-pressed:bg-raised aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {option === "year" ? "Yearly" : "Monthly"}
          </button>
        ))}
      </div>
      <PhonePlans yearly={yearly} />
      <div className="mt-8 grid divide-y divide-border overflow-hidden max-md:hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-md md:grid-cols-3 md:divide-x md:divide-y-0">
        {plans.map((plan) => {
          const { planId, storeLimit, overageRateBps } = plan;
          const price = yearly ? plan.annualPerMonthMinor : plan.monthlyPriceMinor;
          const annual = expectedUnitAmountMinor(planId, "year");
          return (
            <article key={planId} className="flex flex-col p-6 md:p-5 lg:p-8">
              <h2 className="text-xl font-semibold tracking-tight">{planNames[planId]}</h2>
              <p className="mt-2 text-sm leading-5 text-foreground/75 md:min-h-20 lg:min-h-15">{fit[planId]}</p>
              <div aria-live="polite" aria-atomic="true" className="mt-4">
                <p className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-4xl font-semibold tracking-[-0.04em] lg:text-[2.75rem]">{planPrice(price)}</span>
                  <span className="text-sm text-foreground/75">/ month</span>
                </p>
                <p className="mt-2 text-sm text-foreground/75">
                  {yearly ? `${planPrice(annual)} billed yearly` : "Billed monthly"}
                </p>
              </div>
              <div className="my-6 flex-1 border-t border-border pt-5 text-sm leading-6">
                <p className="font-medium">{storeLimit} {storeLimit === 1 ? "store" : "stores"}</p>
                <p className="font-medium">{plan.media.storageGb} GB for the files you sell</p>
                <p className="font-medium">Abandoned carts kept for up to {plan.abandonedCartMaxDays} days</p>
                <p className="font-medium">AI agents: {tokenAmount(plan.aiTokensPerMonth.sonnet)} Sonnet tokens a month</p>
                <p className="mt-5 font-medium">No sales fee on your first {planPrice(plan.gmvThresholdMinor)} each year</p>
                <p className="text-foreground/75">Physical and digital sales together. After that:</p>
                <dl className="mt-2 space-y-3">
                  {([["Physical goods", overageRateBps.physical], ["Downloads and memberships", overageRateBps.digital]] as const).map(([kind, rate]) => (
                    <div key={kind}>
                      <dt className="font-medium">{kind}</dt>
                      <dd className="text-foreground/75">{feePercent(rate)} of sales above it</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <ButtonLink href="/sign-up" variant="secondary" className="py-3">
                Start free <ArrowRight size={16} />
              </ButtonLink>
            </article>
          );
        })}
      </div>
      <div className="mt-5 flex flex-col gap-5 rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-md md:flex-row md:items-center md:justify-between lg:p-8">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Enterprise</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-foreground/75">
            For high-volume sellers. Agree your own price, sales fee and number of stores. You can pay the sales fee on a monthly invoice instead of from each sale.
          </p>
        </div>
        <ButtonLink href="/contact" variant="secondary" className="shrink-0 py-3">
          Contact us <ArrowRight size={16} />
        </ButtonLink>
      </div>
    </>
  );
}
