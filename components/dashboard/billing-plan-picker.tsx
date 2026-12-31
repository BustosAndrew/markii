"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  cancelSubscription,
  updateSubscription,
  type BillingInterval,
  type PlanCatalogItem,
  type PlanId,
  type PlanChangePreview,
  type SubscriptionResponse,
} from "@/lib/api/billing";
import { ChevronDown } from "lucide-react";
import { currencyExponent, formatMinor } from "@markii/renderer/money";
import { publicErrorMessage, sanitizePublicCopy } from "@/lib/api/public-copy";
import { AGENT_MODEL_KEYS, AGENT_MODELS, tokenAmount, tokensByModel } from "@/lib/ops-agents/config";
import { ENTERPRISE_AI_SONNET_TOKENS, enterpriseCartMaxDays } from "@/lib/plans";
import { SubscriptionPayForm } from "@/components/dashboard/subscription-pay-form";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LocalDate, localDateText } from "@/components/ui/local-date";

const PLAN_ORDER = ["starter", "growth", "scale"] as const;
/** Enterprise terms carry no yearly price (D59). */
const intervalFor = (planId: PlanId, chosen: BillingInterval) =>
  planId === "enterprise" ? "month" : chosen;
const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

const planName = (id: PlanId) => id.charAt(0).toUpperCase() + id.slice(1);

function planAmount(minor: number, currency: string): string {
  const formatted = formatMinor(minor, currency);
  const exponent = currencyExponent(currency);
  if (exponent === 0 || minor % 10 ** exponent !== 0) return formatted;
  return formatted.replace(`.${"0".repeat(exponent)}`, "");
}

function grantsPlan(status: string | undefined) {
  return status === "active" || status === "trialing" || status === "past_due";
}

export function BillingPlanPicker({
  plans,
  currency,
  pricingNote,
  subscription,
}: {
  plans: PlanCatalogItem[];
  currency: string;
  pricingNote: string;
  subscription: SubscriptionResponse;
}) {
  const router = useRouter();
  const [interval, setInterval] = useState<BillingInterval>("month");
  const [busyPlan, setBusyPlan] = useState<PlanId | null>(null);
  const [preview, setPreview] = useState<{
    planId: PlanId;
    preview: PlanChangePreview;
  } | null>(null);
  const [pay, setPay] = useState<{
    planId: PlanId;
    clientSecret: string;
    publishableKey: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);

  const current =
    subscription.subscription?.entitlesPlan === true
      ? subscription.subscription.planId
      : null;
  const unpaid =
    subscription.subscription != null &&
    subscription.subscription.entitlesPlan !== true;
  const unpaidPlanId = unpaid ? subscription.subscription?.planId ?? null : null;
  /**
   * An unpaid subscription is still cancellable — it is in fact the state most
   * in need of a way out. Gating the button on `entitlesPlan` left a merchant
   * with an `incomplete` subscription no button on this page could clear.
   */
  const showCancel =
    subscription.subscription != null &&
    (unpaid || !subscription.subscription.cancelAtPeriodEnd);

  async function requestPreview(planId: PlanId) {
    setBusyPlan(planId);
    setError(null);
    setMessage(null);
    setPay(null);
    try {
      const outcome = await updateSubscription({ planId, interval: intervalFor(planId, interval) });
      if (!outcome.ok || !outcome.result?.preview) {
        setError(
          sanitizePublicCopy(outcome.result?.note ?? "") ||
            "Could not load a proration preview.",
        );
        return;
      }
      setPreview({ planId, preview: outcome.result.preview });
    } catch (err) {
      setError(publicErrorMessage(err, "Plan change failed."));
    } finally {
      setBusyPlan(null);
    }
  }

  async function confirmChange() {
    if (!preview) return;
    const planId = preview.planId;
    setBusyPlan(planId);
    setError(null);
    try {
      const outcome = await updateSubscription({
        planId,
        interval: intervalFor(planId, interval),
        confirm: true,
      });
      if (!outcome.ok || !outcome.result) {
        setError(
          sanitizePublicCopy(outcome.result?.note ?? "") ||
            "Could not apply the plan change.",
        );
        return;
      }
      const secret = outcome.result.clientSecret;
      const publishableKey = outcome.result.publishableKey;
      if (secret && publishableKey?.startsWith("pk_")) {
        setPay({ planId, clientSecret: secret, publishableKey });
        setPreview(null);
        setMessage(null);
        return;
      }
      if (grantsPlan(outcome.result.status)) {
        setMessage(
          sanitizePublicCopy(outcome.result.note ?? "") || "Plan change applied.",
        );
        setPreview(null);
        router.refresh();
        return;
      }
      setPreview(null);
      setError(
        sanitizePublicCopy(outcome.result.note ?? "") ||
          "The subscription was created but is not paid. A card form did not open, so the first invoice cannot be confirmed here.",
      );
    } catch (err) {
      setError(publicErrorMessage(err, "Plan change failed."));
    } finally {
      setBusyPlan(null);
    }
  }

  async function onCancel() {
    setCancelBusy(true);
    setError(null);
    try {
      const outcome = await cancelSubscription();
      if (!outcome.ok) {
        setError("Cancellation could not be scheduled.");
        return;
      }
      if (outcome.result?.discarded) {
        setMessage(
          "Discarded the unpaid subscription. Nothing was charged for it — you can subscribe again.",
        );
      } else {
        const ends = outcome.result?.endsAt
          ? localDateText(outcome.result.endsAt)
          : "the end of the billing period";
        setMessage(`Cancellation scheduled. You keep access until ${ends}.`);
      }
      setCancelOpen(false);
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "Cancellation could not be scheduled."));
    } finally {
      setCancelBusy(false);
    }
  }

  const terms = subscription.enterpriseTerms;
  const cards = [
    ...PLAN_ORDER.flatMap((planId) => plans.filter((plan) => plan.planId === planId)).map(
      (plan) => ({
        ...plan,
        planId: plan.planId as PlanId,
        priceMinor: interval === "year" ? plan.annualPerMonthMinor : plan.monthlyPriceMinor,
      }),
    ),
    ...(terms
      ? [{ ...terms, planId: "enterprise" as const, staffSeatLimit: null, priceMinor: terms.monthlyPriceMinor, abandonedCartMaxDays: enterpriseCartMaxDays(terms), aiTokensPerMonth: tokensByModel(ENTERPRISE_AI_SONNET_TOKENS) }]
      : []),
  ];

  const focused = preview?.planId ?? pay?.planId ?? null;

  /** Markii gives them the plan (D178): there is nothing to buy, change or cancel, so none of it is offered. */
  if (subscription.planGivenAt) {
    const e = subscription.entitlements;
    const limits = [
      ["Stores", String(e.storeLimit)],
      ["Team seats", e.staffSeatLimit === null ? "Unlimited" : String(e.staffSeatLimit)],
      ["Storage", `${e.media.storageGb.toLocaleString("en-US")} GB`],
      ["Sales fee", "None"],
    ];
    return (
      <section className="rounded-[var(--radius-card)] border border-border bg-surface px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">{planName(subscription.planId)}</h2>
          <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-medium text-brand">No charge</span>
        </div>
        <p className="mt-1 text-sm leading-6 text-muted">
          {subscription.subscriptionState.message}{" "}
          <Link href="/contact" className="font-medium text-brand hover:text-brand-hover">
            Contact us
          </Link>{" "}
          to change it.
        </p>
        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-5 text-sm sm:grid-cols-4">
          {limits.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted">{label}</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    );
  }

  return (
    <section className="@container space-y-6">
      <div className="rounded-[var(--radius-card)] border border-border bg-surface px-5 py-4 sm:px-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Current subscription</h2>
            <p className="mt-1 text-sm leading-6 text-muted" aria-live="polite">
              {subscription.subscriptionState.message}
              {subscription.subscription?.cancelAtPeriodEnd &&
              subscription.subscription.currentPeriodEnd ? (
                <>
                  {" "}
                  Access continues until <LocalDate value={subscription.subscription.currentPeriodEnd} short />.
                </>
              ) : null}
            </p>
          </div>
          {showCancel ? (
            <Button type="button" variant="secondary" className="shrink-0 self-start sm:self-center" onClick={() => setCancelOpen(true)}>
              {unpaid ? "Discard unpaid subscription" : "Cancel at period end"}
            </Button>
          ) : null}
        </div>
        {unpaid ? (
          <p className="mt-3 rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-sm leading-6 text-warning-text">
            This subscription is not paid, so it does not grant a plan. Use{" "}
            <strong>Resume payment</strong> on that plan to reopen its invoice — the
            card form appears on the plan card itself, and no second subscription
            is created. Picking a different plan replaces it. If you would rather
            start over, discard it above; nothing has been charged.
          </p>
        ) : null}
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 basis-80">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              {focused ? (pay ? "Complete payment" : "Review your plan") : current ? "Change your plan" : "Choose a plan"}
            </h2>
            {!focused ? (
              <p className="mt-1 text-sm leading-6 text-muted">{pricingNote}</p>
            ) : null}
          </div>
          {!focused ? (
            <div role="group" aria-label="Billing interval" className="inline-flex rounded-[var(--radius-control)] border border-border bg-surface-elevated p-1 text-sm">
              {(["month", "year"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={interval === value}
                  disabled={busyPlan !== null}
                  className={`cursor-pointer rounded-[calc(var(--radius-control)-2px)] px-4 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-default disabled:opacity-60 ${
                    interval === value
                      ? "bg-surface font-medium text-foreground shadow-[var(--shadow-sm)]"
                      : "text-muted hover:text-foreground"
                  }`}
                  onClick={() => {
                    setInterval(value);
                    setPreview(null);
                    setPay(null);
                  }}
                >
                  {value === "month" ? "Monthly" : "Yearly"}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
          <div className={focused ? "grid" : "grid @3xl:grid-cols-3"}>
            {cards.map((plan) => {
              const { planId } = plan;
              const isCurrent = current === planId;
              /**
               * This used to disable the button as "Payment pending", which is the
               * one plan the merchant most wanted to act on — the invoice is open
               * and payable, and the only other exit was to wait 23 hours for Stripe
               * to expire it.
               */
              const isUnpaidPlan = unpaidPlanId === planId;
              const showingPreview = preview?.planId === planId;
              const showingPay = pay?.planId === planId;
              const expanded = showingPay || showingPreview;
              const enterprise = planId === "enterprise";
              const yearly = interval === "year" && !enterprise;

              if (focused !== null && !expanded) return null;

              const action = (
                <Button
                  type="button"
                  className="w-full"
                  variant={isCurrent ? "secondary" : "primary"}
                  disabled={isCurrent || busyPlan !== null || pay !== null}
                  onClick={() => void requestPreview(planId)}
                  aria-label={
                    isUnpaidPlan && busyPlan !== planId && !isCurrent
                      ? `Resume payment for ${planName(planId)}`
                      : undefined
                  }
                >
                  {busyPlan === planId
                    ? "Loading preview…"
                    : isCurrent
                      ? "Current plan"
                      : isUnpaidPlan
                        ? "Resume payment"
                        : current
                          ? `Switch to ${planName(planId)}`
                          : `Choose ${planName(planId)}`}
                </Button>
              );

              return (
                <article
                  key={planId}
                  aria-label={`${planName(planId)} plan`}
                  className={
                    expanded
                      ? "p-5 sm:p-8"
                      : enterprise
                        ? "grid gap-6 border-t border-border p-5 sm:p-6 @3xl:col-span-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
                        : "grid gap-6 border-t border-border p-5 first:border-t-0 sm:p-6 @xl:grid-cols-2 @xl:grid-rows-[auto_1fr] @xl:gap-x-8 @xl:gap-y-5 @3xl:grid-cols-1 @3xl:grid-rows-subgrid @3xl:row-span-4 @3xl:gap-6 @3xl:border-t-0 @3xl:border-l @3xl:first:border-l-0"
                  }
                >
                  <div className="min-w-0">
                    <div className="flex min-h-6 items-center justify-between gap-2">
                      <h3 className="text-lg font-semibold text-foreground">{planName(planId)}</h3>
                      {isCurrent ? (
                        <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-medium text-brand">
                          Current
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-4 text-4xl font-semibold tracking-tight tabular-nums text-foreground">
                      {planAmount(plan.priceMinor, currency)}
                      <span className="ml-1 text-sm font-normal tracking-normal text-muted">/ month</span>
                    </p>
                    <p className="mt-2 text-sm leading-6 text-muted">
                      {enterprise
                        ? "The terms agreed with Markii for your account, billed monthly."
                        : yearly
                          ? `${planAmount(plan.priceMinor * 12, currency)} billed yearly`
                          : "Billed monthly"}
                    </p>
                    {enterprise && !expanded ? <div className="mt-5 max-w-xs">{action}</div> : null}
                  </div>

                  {expanded ? (
                    <div>
                        {showingPay && pay ? (
                          <div className="mt-6 max-w-lg space-y-3 border-t border-border pt-6">
                            <p className="text-sm leading-6 text-foreground">
                              Enter a card to pay the first invoice. Card details go to Stripe
                              only.
                            </p>
                            <SubscriptionPayForm
                              clientSecret={pay.clientSecret}
                              publishableKey={pay.publishableKey}
                              onDone={() => {
                                setMessage(
                                  "Payment submitted. Access updates when Stripe confirms the invoice.",
                                );
                                setPay(null);
                                router.refresh();
                              }}
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busyPlan !== null}
                              onClick={() => setPay(null)}
                            >
                              Back to plans
                            </Button>
                          </div>
                        ) : showingPreview && preview ? (
                          <div className="mt-6 max-w-lg space-y-3 border-t border-border pt-6">
                            <h4 className="text-sm font-semibold text-foreground">
                              Confirm plan
                            </h4>
                            <p className="text-sm leading-6 text-foreground">
                              Changing a plan requires MFA. Confirming will ask for a fresh
                              authenticator code, then apply this amount.
                            </p>
                            <p className="text-sm text-muted">
                              Amount due now:{" "}
                              <span className="font-medium text-foreground tabular-nums">
                                {formatMinor(
                                  preview.preview.amountDueMinor,
                                  preview.preview.currency,
                                )}
                              </span>
                              {preview.preview.taxMinor != null
                                ? ` (incl. ${formatMinor(preview.preview.taxMinor, preview.preview.currency)} tax)`
                                : ""}
                              . This is Stripe&apos;s amount, not a local estimate.
                            </p>
                            {preview.preview.taxStatus === "requires_location_inputs" ? (
                              <p className="text-sm leading-6 text-warning-text">
                                Tax could not be placed from the address on file, so this
                                amount is untaxed. Update the billing address and preview
                                again.
                              </p>
                            ) : null}
                            <ul className="space-y-1 text-sm text-muted">
                              {preview.preview.lines.map((line) => (
                                <li key={line.description} className="flex justify-between gap-4">
                                  <span>{line.description}</span>
                                  <span className="tabular-nums">
                                    {formatMinor(line.amountMinor, preview.preview.currency)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                disabled={busyPlan !== null}
                                onClick={() => void confirmChange()}
                              >
                                {busyPlan ? "Confirming…" : "Confirm plan change"}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyPlan !== null}
                                onClick={() => setPreview(null)}
                              >
                                Back
                              </Button>
                            </div>
                          </div>
                        ) : null}
                    </div>
                  ) : (
                    <>
                      {!enterprise ? <div className="@xl:col-start-1 @xl:row-start-2 @xl:self-start @3xl:col-auto @3xl:row-auto @3xl:self-auto">{action}</div> : null}

                      <div className={enterprise ? "grid content-start gap-6 @xl:grid-cols-2" : "contents @xl:col-start-2 @xl:row-span-2 @xl:row-start-1 @xl:grid @xl:content-start @xl:gap-5 @3xl:contents"}>
                        <div className={enterprise ? "" : "border-t border-border pt-5 @xl:border-t-0 @xl:pt-0 @3xl:border-t @3xl:pt-5"}>
                          <p className="text-sm font-medium text-foreground">
                            {planAmount(plan.gmvThresholdMinor, currency)} in annual sales
                          </p>
                          <p className="mt-1 text-sm leading-6 text-muted">before Markii&apos;s sales fee starts</p>
                          <dl className="mt-4 space-y-2.5 text-sm">
                            <div className="flex justify-between gap-3">
                              <dt className="text-muted">Physical goods above it</dt>
                              <dd className="font-medium tabular-nums text-foreground">{percent(plan.overageRateBps.physical)}</dd>
                            </div>
                            <div className="flex justify-between gap-3">
                              <dt className="text-muted">Digital goods above it</dt>
                              <dd className="font-medium tabular-nums text-foreground">{percent(plan.overageRateBps.digital)}</dd>
                            </div>
                          </dl>
                        </div>

                        <dl className={`space-y-2.5 text-sm ${enterprise ? "" : "border-t border-border pt-5"}`}>
                          <div className="flex justify-between gap-3">
                            <dt className="text-muted">Stores</dt>
                            <dd className="font-medium tabular-nums text-foreground">{plan.storeLimit}</dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-muted">Team seats</dt>
                            <dd className="font-medium tabular-nums text-foreground">
                              {plan.staffSeatLimit == null ? "Unlimited" : plan.staffSeatLimit}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-muted">Abandoned carts kept</dt>
                            <dd className="text-right font-medium tabular-nums text-foreground">Up to {plan.abandonedCartMaxDays} days</dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-muted">AI agents per month</dt>
                            <dd className="text-right font-medium tabular-nums text-foreground">
                              {tokenAmount(plan.aiTokensPerMonth.sonnet)} Sonnet tokens
                            </dd>
                          </div>
                        </dl>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>

          {!focused && cards.length > 0 ? (
            <details className="group border-t border-border">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-medium text-foreground hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-6 [&::-webkit-details-marker]:hidden">
                Compare AI agent allowances
                <ChevronDown aria-hidden className="size-4 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
              </summary>
              <div className="px-5 pb-5 sm:px-6">
                <p className="mb-3 text-sm leading-6 text-muted">
                  Each plan has one monthly allowance. The amount depends on which model you use.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[30rem] text-left text-sm">
                    <thead>
                      <tr className="text-muted">
                        <th scope="col" className="py-2 pr-4 font-medium">Plan</th>
                        {AGENT_MODEL_KEYS.map((key) => (
                          <th key={key} scope="col" className="py-2 pr-4 font-medium">{AGENT_MODELS[key].name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {cards.map((plan) => (
                        <tr key={plan.planId} className="border-t border-border">
                          <th scope="row" className="py-2.5 pr-4 font-medium text-foreground">{planName(plan.planId)}</th>
                          {AGENT_MODEL_KEYS.map((key) => (
                            <td key={key} className="py-2.5 pr-4 tabular-nums text-muted">{tokenAmount(plan.aiTokensPerMonth[key])} tokens</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>
          ) : null}

          {!focused && !terms ? (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border px-5 py-4 sm:px-6">
              <p className="text-sm leading-6 text-muted">
                <span className="font-medium text-foreground">Enterprise</span>
                <span aria-hidden className="px-2">·</span>
                Need more stores, a higher threshold, or your sales fee on a monthly invoice?
              </p>
              <Link href="/contact" className="text-sm font-medium text-brand hover:text-brand-hover">
                Contact us about Enterprise
              </Link>
            </div>
          ) : null}
        </div>

        {!focused ? (
          <p className="text-xs leading-5 text-muted">
            You&apos;ll review the amount before anything is charged. Confirming requires a fresh authenticator code.
          </p>
        ) : null}
      </div>

      {error ? <p role="alert" className="text-sm text-error-text">{error}</p> : null}
      {message ? <p role="status" className="text-sm text-success-text">{message}</p> : null}

      <ConfirmDialog
        open={cancelOpen}
        title={unpaid ? "Discard this subscription?" : "Cancel subscription?"}
        description={
          unpaid
            ? "This subscription was never paid, so it grants nothing and nothing has been charged for it. Discarding it frees the organization to subscribe again."
            : subscription.subscription?.currentPeriodEnd
              ? `You keep access until ${localDateText(subscription.subscription.currentPeriodEnd)}. Cancellation never ends immediately.`
              : "You keep access until the end of the current billing period. Cancellation never ends immediately."
        }
        confirmLabel={unpaid ? "Discard subscription" : "Schedule cancellation"}
        danger
        busy={cancelBusy}
        onConfirm={() => void onCancel()}
        onClose={() => !cancelBusy && setCancelOpen(false)}
      />
    </section>
  );
}
