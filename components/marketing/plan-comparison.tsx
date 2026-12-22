"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { ButtonLink } from "@/components/ui/button";
import { expectedUnitAmountMinor, type BillingInterval } from "@/lib/billing/price-catalog";
import { planCatalog } from "@/lib/plans";

const plans = planCatalog();
const names = { starter: "Starter", growth: "Growth", scale: "Scale" };
const fit = {
  starter: "For launching your first shop or selling a small catalog.",
  growth: "For established sellers adding a second brand or selling at higher volumes.",
  scale: "For teams running several stores or managing a large library of digital products.",
};
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });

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
            className="min-h-10 rounded-[var(--radius-control)] px-6 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {option === "year" ? "Yearly" : "Monthly"}
          </button>
        ))}
      </div>
      <div className="mt-8 grid divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-md md:grid-cols-3 md:divide-x md:divide-y-0">
        {plans.map((plan) => {
          const { planId, storeLimit, overageRateBps } = plan;
          const price = yearly ? plan.annualPerMonthMinor : plan.monthlyPriceMinor;
          const annual = expectedUnitAmountMinor(planId, "year");
          return (
            <article key={planId} className="flex flex-col p-6 md:p-5 lg:p-8">
              <h2 className="text-xl font-semibold tracking-tight">{names[planId]}</h2>
              <p className="mt-2 text-sm leading-5 text-foreground/75 md:min-h-20 lg:min-h-15">{fit[planId]}</p>
              <p className="mt-3 text-sm text-foreground/75">
                {storeLimit} {storeLimit === 1 ? "store" : "stores"} · {plan.media.storageGb} GB storage
              </p>
              <div aria-live="polite" aria-atomic="true" className="mt-6">
                <p className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-4xl font-semibold tracking-[-0.04em] lg:text-[2.75rem]">{formatMinor(price, "USD")}</span>
                  <span className="text-sm text-foreground/75">/ month</span>
                </p>
                <p className="mt-2 text-sm text-foreground/75">
                  {yearly ? `${formatMinor(annual, "USD")} billed yearly` : "Billed monthly"}
                </p>
              </div>
              <div className="my-6 flex-1 border-t border-border pt-5 text-sm leading-6">
                <p className="text-foreground/75">12-month sales thresholds</p>
                <p className="text-lg font-semibold tracking-tight">
                  <span>{formatMinor(plan.gmvThresholdMinor, "USD")}</span> each
                </p>
                <p className="text-foreground/75">Physical and digital sales count separately.</p>
                <p className="mt-4 font-medium">Fee above each threshold</p>
                <dl className="mt-1 space-y-1">
                  <div className="flex justify-between gap-2">
                    <dt>Physical goods</dt>
                    <dd className="font-medium">{percent.format(overageRateBps.physical / 10_000)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Digital, incl. memberships</dt>
                    <dd className="font-medium">{percent.format(overageRateBps.digital / 10_000)}</dd>
                  </div>
                </dl>
              </div>
              <ButtonLink href="/sign-up" variant={planId === "growth" ? "primary" : "secondary"} className="py-3">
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
            For high-volume sellers. Agree your own price, sales thresholds, fee rates and number of stores, and choose to pay the sales fee on a monthly invoice instead of from each sale.
          </p>
        </div>
        <ButtonLink href="/contact" variant="secondary" className="shrink-0 py-3">
          Contact us <ArrowRight size={16} />
        </ButtonLink>
      </div>
    </>
  );
}
