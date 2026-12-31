"use client";

import { useState, type ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";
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

function Included({ children, more }: { children: ReactNode; more?: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <Check size={17} aria-hidden="true" className="mt-1 shrink-0 text-brand" />
      <div className="min-w-0">
        <p className="font-medium text-pretty">{children}</p>
        {more}
      </div>
    </li>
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
              <ul className="my-6 flex-1 space-y-2.5 border-t border-border pt-5 text-sm leading-6">
                <Included>{storeLimit} {storeLimit === 1 ? "store" : "stores"}</Included>
                <Included>{plan.media.storageGb} GB for the files you sell</Included>
                <Included>Abandoned carts kept for up to {plan.abandonedCartMaxDays} days</Included>
                <Included>AI agents: {tokenAmount(plan.aiTokensPerMonth.sonnet)} Sonnet tokens a month</Included>
                <Included
                  more={
                    <>
                      <p className="mt-1 text-foreground/75">Fee on total sales above that:</p>
                      {/* A dot, not a tick: a fee is not something the plan gives you. */}
                      <dl className="mt-1.5 space-y-1.5">
                        {([["Physical goods", overageRateBps.physical], ["Downloads and memberships", overageRateBps.digital]] as const).map(([kind, rate]) => (
                          <div key={kind} className="relative flex justify-between gap-3 pl-4 before:absolute before:top-2.5 before:left-0 before:size-1.5 before:rounded-full before:bg-foreground/40">
                            <dt className="text-foreground/75">{kind}</dt>
                            <dd className="font-medium tabular-nums">{feePercent(rate)}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  }
                >
                  No sales fee on your first {planPrice(plan.gmvThresholdMinor)} each year
                </Included>
              </ul>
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
