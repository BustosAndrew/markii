"use client";

import { useState } from "react";
import { decimalMinor, formatMinor, parseDecimalToMinor } from "@markii/renderer/money";
import { computeThresholdFee } from "@/lib/billing/fees";
import { planCatalog } from "@/lib/plans";
import { planPrice } from "./price";

const plans = planCatalog();
const kinds = ["physical", "digital"] as const;
const money = (minor: number) => formatMinor(minor, "USD");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });

export function FeeEstimate({ physicalMinor, digitalMinor }: { physicalMinor: number; digitalMinor: number }) {
  const [plan, setPlan] = useState(plans[0]);
  const [sales, setSales] = useState({
    physical: decimalMinor(physicalMinor, "USD"),
    digital: decimalMinor(digitalMinor, "USD"),
  });
  const lines = kinds.map((kind) => {
    const amount = parseDecimalToMinor(sales[kind], "USD");
    const rate = plan.overageRateBps[kind];
    // All sales fall in this month, with no prior sales in the rolling window.
    const fee = amount !== null && Number.isSafeInteger(amount * rate) ? computeThresholdFee({
      t12NetSalesMinor: amount,
      periodNetSalesMinor: amount,
      thresholdMinor: plan.gmvThresholdMinor,
      overageRateBps: rate,
    }) : null;
    return { kind, fee, rate: percent.format(rate / 10_000) };
  });
  const valid = lines.every((line) => line.fee !== null);

  return (
    <figure className="min-w-0 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-md sm:p-7">
      <figcaption className="text-xl font-semibold tracking-tight">Estimate your first month’s sales fee</figcaption>
      <div role="group" aria-label="Plan for estimate" className="my-5 grid grid-cols-3 rounded-[var(--radius-control)] bg-hover p-1">
        {plans.map((option) => (
          <button
            key={option.planId}
            type="button"
            aria-pressed={option === plan}
            onClick={() => setPlan(option)}
            className="min-h-10 rounded-[var(--radius-control)] text-sm font-medium capitalize hover:text-brand aria-pressed:bg-surface aria-pressed:shadow-sm"
          >
            {option.planId}
          </button>
        ))}
      </div>
      <p className="mb-4 text-sm text-foreground/75">No fee on the first {planPrice(plan.gmvThresholdMinor)} of each kind of sale.</p>
      {lines.map(({ kind, fee, rate }) => (
        <div key={kind} className="mt-4 text-sm">
          <label className="block font-medium">
            {kind === "physical" ? "Physical goods" : "Downloads and memberships"} (USD)
            <input
              type="text"
              inputMode="decimal"
              className="mt-2 block w-full rounded-[var(--radius-control)] border border-border px-3 py-2.5 text-base tabular-nums outline-brand aria-invalid:border-error-text"
              value={sales[kind]}
              aria-invalid={!fee}
              aria-describedby={`${kind}-calculation`}
              onChange={(event) => setSales({ ...sales, [kind]: event.target.value })}
            />
          </label>
          <p id={`${kind}-calculation`} className="mt-2 tabular-nums">
            {fee ? `${rate} on ${money(fee.billableMinor)} above the threshold = ${money(fee.feeMinor)}` :
              <span className="text-error-text">Enter a valid USD amount, such as 1250.00.</span>}
          </p>
        </div>
      ))}
      <p aria-live="polite" className="mt-5 flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-4 font-semibold">
        Markii sales fee
        <span className="text-2xl tabular-nums">
          {valid ? money(lines.reduce((sum, line) => sum + line.fee!.feeMinor, 0)) : "—"}
        </span>
      </p>
      <p className="mt-3 text-sm leading-5 text-foreground/70">
        Comes out of your payouts, sale by sale. Example only. Assumes no sales in the preceding 11 months. Excludes your plan subscription, processing fees and tax.
      </p>
    </figure>
  );
}
