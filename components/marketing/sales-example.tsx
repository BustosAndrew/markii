"use client";

import { useState, type ReactNode } from "react";
import { formatMinor } from "@markii/renderer/money";
import { computeThresholdFee } from "@/lib/billing/fees";
import { planCatalog } from "@/lib/plans";
import { Lamp, type LampFinish } from "./lamp";

const starter = planCatalog().find((plan) => plan.planId === "starter")!;
const rate = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 })
  .format(starter.overageRateBps.physical / 10_000);

export function SalesExample({
  name, option, priceMinor, currency, initialQuantity, photo, quantityLabel,
}: {
  name: string;
  option: string;
  priceMinor: number;
  currency: string;
  initialQuantity: number;
  photo?: ReactNode;
  quantityLabel: string;
}) {
  const [quantity, setQuantity] = useState(initialQuantity);
  const money = (minor: number) => formatMinor(minor, currency);
  const sales = quantity * priceMinor;
  // No other sales in the trailing year, so this month is the full meter.
  const { billableMinor, feeMinor } = computeThresholdFee({
    t12NetSalesMinor: sales,
    periodNetSalesMinor: sales,
    thresholdMinor: starter.gmvThresholdMinor,
    overageRateBps: starter.overageRateBps.physical,
  });

  return (
    <figure className="min-w-0 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-md sm:p-7">
      <figcaption className="text-sm font-medium text-foreground/75">
        Example sales · Starter plan
      </figcaption>
      <div className="my-5 flex items-center gap-4">
        <div className="w-20 shrink-0 overflow-hidden rounded-[var(--radius-control)] sm:w-24">
          {photo ?? <Lamp finish={option as LampFinish} thumbnail />}
        </div>
        <div>
          <p className="font-semibold tracking-tight">{name}</p>
          <p className="text-sm text-foreground/75">{option} · {money(priceMinor)} each</p>
        </div>
      </div>
      <fieldset className="min-w-0">
        <legend className="text-sm font-medium">{quantityLabel}</legend>
        <div className="mt-2 grid grid-cols-4 rounded-[var(--radius-control)] bg-hover p-1">
          {[1, 10, 12, 25].map((count) => (
            <button
              type="button"
              key={count}
              aria-pressed={quantity === count}
              onClick={() => setQuantity(count)}
              className="min-h-10 rounded-[var(--radius-control)] font-medium text-foreground/75 transition-colors hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
            >
              {count}
            </button>
          ))}
        </div>
      </fieldset>
      <dl aria-live="polite" aria-atomic="true" className="mt-5 space-y-3 text-sm tabular-nums">
        <div className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
          <dt>Product sales</dt>
          <dd className="text-2xl tracking-tight">{money(sales)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-foreground/75">12-month physical sales threshold</dt>
          <dd>{money(starter.gmvThresholdMinor)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-foreground/75">Sales above the threshold</dt>
          <dd>{money(billableMinor)}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-dashed border-border pt-3 font-semibold">
          <dt>Markii sales fee ({rate} on {money(billableMinor)})</dt>
          <dd className="text-xl tracking-tight">{money(feeMinor)}</dd>
        </div>
      </dl>
      <p className="mt-4 text-sm leading-5 text-foreground/70">
        Illustrative sales, not profit. Assumes no other sales in the past 12 months, discounts or refunds.
        Excludes the plan subscription, processing fees, tax, shipping and product costs.
      </p>
    </figure>
  );
}
