import { ChevronDown } from "lucide-react";
import type { UsageResponse } from "@/lib/api/billing";
import { ComingSoon } from "@/components/ui/coming-soon";
import { LocalDateRange, LocalDateTime } from "@/components/ui/local-date";
import { formatMinor } from "@markii/renderer/money";
import { cn } from "@/lib/utils";

function money(amount: number | null, currency: string) {
  if (amount === null) {
    return "Not yet measured";
  }

  return formatMinor(amount, currency);
}

export function ThresholdMeter({
  usage,
  planned = false,
  error,
}: {
  usage: UsageResponse | null;
  planned?: boolean;
  error?: string | null;
}) {
  if (planned) {
    return (
      <ComingSoon
        title="Threshold meter unavailable"
        description="Billing usage could not be loaded for this org yet."
      />
    );
  }

  if (error) {
    return (
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-base font-medium text-foreground">Threshold meter</h2>
        <p className="mt-2 text-sm leading-6 text-muted">{error}</p>
      </section>
    );
  }

  if (!usage) {
    return (
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-base font-medium text-foreground">Threshold meter</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Configuration required before metering can be displayed.
        </p>
      </section>
    );
  }

  const CLASS_LABELS: Record<"physical" | "digital", string> = {
    physical: "Physical goods",
    digital: "Digital goods & memberships",
  };

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">Sales fees</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            Everything you have sold this year, against your plan’s yearly threshold.
          </p>
        </div>
        {/*
          `state` is null before a first production sale. That is the absence of
          a measurement, not a measurement of zero — rendering it as a green
          "Below threshold" would tell a merchant their sales are under the
          threshold when nothing has been measured at all.
        */}
        <span
          className={cn(
            "rounded-full px-2.5 py-1 text-xs font-medium",
            usage.state === "above"
              ? "bg-error-bg text-error-text"
              : usage.state === "approaching"
                ? "bg-warning-bg text-warning-text"
                : usage.state === "below"
                  ? "bg-success-bg text-success-text"
                  : "bg-surface-elevated text-muted",
          )}
        >
          {usage.state === "above"
            ? "Above threshold"
            : usage.state === "approaching"
              ? "Approaching threshold"
              : usage.state === "below"
                ? "Below threshold"
                : "Not yet measured"}
        </span>
      </div>

      <div className="mt-6">
        <div>
          <div className="flex items-end justify-between gap-3 text-sm">
            <div>
              <p className="text-muted">Net sales this year</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
                {money(usage.yearNetSalesMinor, usage.currency)}
              </p>
              {/*
                This is what decides whether the fee applies. `yearAsOf` is null when this request summed it live;
                a timestamp means the nightly rollup, at most a day old.
                Period figures below are always live and do not get this line.
              */}
              {usage.yearNetSalesMinor !== null ? (
                <p className="mt-1 text-xs text-muted">
                  {usage.yearAsOf ? (
                    <>
                      As of <LocalDateTime value={usage.yearAsOf} />
                    </>
                  ) : (
                    "Live figure"
                  )}
                </p>
              ) : null}
            </div>
            <div className="text-right">
              <p className="text-muted">Yearly threshold</p>
              <p className="mt-1 font-medium text-foreground">
                {money(usage.thresholdMinor, usage.currency)}
              </p>
            </div>
          </div>

          {/* One bar: physical and digital count toward the same threshold (D120). */}
          <div className="mt-4 h-3 rounded-full bg-hover">
            <div
              className={cn(
                "h-3 rounded-full",
                usage.state === "above" ? "bg-brand" : usage.state === "approaching" ? "bg-warning" : "bg-chart-1",
              )}
              style={{
                width: `${Math.min(100, Math.max(0, ((usage.yearNetSalesMinor ?? 0) / Math.max(usage.thresholdMinor, 1)) * 100))}%`,
              }}
            />
          </div>
          <p className="mt-2 text-xs leading-5 text-muted">Counts from January 1 to December 31 (UTC), in US dollars.</p>
          {usage.byClass.length > 0 ? (
            <dl className="mt-3 space-y-1.5 text-sm">
              {usage.byClass.map((m) => (
                <div key={m.productClass} className="flex items-baseline justify-between gap-2">
                  <dt className="text-muted">{CLASS_LABELS[m.productClass]}</dt>
                  <dd className="tabular-nums text-foreground">
                    {money(m.yearNetSalesMinor, usage.currency)}
                    <span className="text-muted"> · {m.overageRateBps / 100}% above the threshold</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          {/*
            Sales metered before the split belong to neither kind. Saying so is
            the only honest option: guessing one would give real money the wrong
            rate, and hiding them would make the two amounts disagree with the
            total above without explanation.
          */}
          {usage.unclassifiedRecordCount > 0 ? (
            <p className="mt-3 text-xs text-muted">
              {usage.unclassifiedRecordCount} earlier sale
              {usage.unclassifiedRecordCount === 1 ? " is" : "s are"} counted in the total above
              but in neither kind, because {usage.unclassifiedRecordCount === 1 ? "it was" : "they were"} recorded
              before physical and digital sales were told apart.
            </p>
          ) : null}

          <div className="mt-6 border-t border-border pt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Current period</h3>
              <p className="text-sm text-muted">
                <LocalDateRange
                  start={usage.period.start}
                  end={usage.period.end}
                  withTime
                />
              </p>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
              <Metric
                label="This period net sales"
                value={money(usage.periodNetSalesMinor, usage.currency)}
              />
              {usage.feeCollection === "per_sale" ? (
                <Metric
                  label="Fee taken from sales this period"
                  value={money(usage.feeTakenThisPeriodMinor, usage.currency)}
                />
              ) : (
                <Metric
                  label="Fee accrued this period"
                  value={money(usage.feeAccruedMinor, usage.currency)}
                />
              )}
              <Metric
                label="Sales above the threshold this period"
                value={money(usage.billableThisPeriodMinor, usage.currency)}
              />
              <Metric
                label="Projected period fee"
                value={money(usage.projectedPeriodFeeMinor, usage.currency)}
                note={usage.projectedPeriodFeeMinor !== null ? "Projected, not owed" : undefined}
              />
            </div>
          </div>
        </div>

        <div className="mt-6">

          {/*
            Every figure above looks like a bill. Whether anything is actually
            being charged is stated on the same card, never inferred from the
            numbers being present.
          */}
          <p
            className={cn(
              "text-sm leading-6",
              usage.billingStatus.charging
                ? "text-muted"
                : "rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-warning-text",
            )}
          >
            {usage.billingStatus.reason}
          </p>

          {/*
            Nobody publishes a rate for some currencies, and none is invented.
            Saying how many sales are missing stops the total reading as complete.
          */}
          {usage.unconvertedRecordCount > 0 ? (
            <p className="mt-3 text-sm leading-6 text-muted">
              {usage.unconvertedRecordCount} sale
              {usage.unconvertedRecordCount === 1 ? " is" : "s are"} in a currency with no published
              exchange rate, so {usage.unconvertedRecordCount === 1 ? "it is" : "they are"} not counted above and{" "}
              {usage.unconvertedRecordCount === 1 ? "carries" : "carry"} no Markii fee.
            </p>
          ) : null}
          {usage.upgradeSuggestion ? (
            <div className="mt-4 rounded-[var(--radius-control)] border border-brand/20 bg-error-bg/30 p-4">
              <p className="text-sm font-medium text-foreground">
                Upgrade suggestion: <span className="capitalize">{usage.upgradeSuggestion.planId}</span>
              </p>
              <p className="mt-1 text-sm leading-6 text-muted">
                The suggested plan changes monthly price by{" "}
                {money(usage.upgradeSuggestion.monthlyDeltaMinor, usage.currency)} and could save{" "}
                {money(
                  usage.upgradeSuggestion.projectedAnnualSavingMinor,
                  usage.currency,
                )}{" "}
                over a year, going by your last 12 months of sales.
              </p>
            </div>
          ) : null}
          <details className="group mt-6 border-t border-border pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
              How sales fees are calculated
              <ChevronDown aria-hidden className="size-4 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <div className="mt-3 max-w-3xl space-y-2 text-sm leading-6 text-muted">
              <p>Physical and digital sales count together from January 1 to December 31 (UTC), then start again from zero.</p>
              <p>In US dollars. A sale in another currency is converted at the exchange rate on the day.</p>
              {usage.processorFeesNote ? <p>{usage.processorFeesNote}</p> : null}
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-sm leading-5 text-muted">{label}</p>
      <p className="mt-1.5 text-base font-medium tabular-nums text-foreground">{value}</p>
      {note ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </div>
  );
}
