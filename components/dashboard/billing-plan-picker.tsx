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
import { formatMinor } from "@markii/renderer/money";
import { publicErrorMessage, sanitizePublicCopy } from "@/lib/api/public-copy";
import { tokensByModel, usageAmounts } from "@/lib/ops-agents/config";
import { ENTERPRISE_AI_SONNET_TOKENS, enterpriseCartMaxDays } from "@/lib/plans";
import { SubscriptionPayForm } from "@/components/dashboard/subscription-pay-form";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const PLAN_ORDER = ["starter", "growth", "scale"] as const;
/** Enterprise terms carry no yearly price (D59). */
const intervalFor = (planId: PlanId, chosen: BillingInterval) =>
  planId === "enterprise" ? "month" : chosen;
const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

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
          ? new Date(outcome.result.endsAt).toLocaleDateString()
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

  return (
    <section className="space-y-4">
      <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-base font-medium text-foreground">Current subscription</h2>
        <p className="mt-1 text-sm leading-6 text-muted" aria-live="polite">
          {subscription.subscriptionState.message}
          {subscription.subscription?.cancelAtPeriodEnd &&
          subscription.subscription.currentPeriodEnd
            ? ` Access continues until ${new Date(subscription.subscription.currentPeriodEnd).toLocaleDateString()}.`
            : null}
        </p>
        {unpaid ? (
          <p className="mt-3 rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-sm leading-6 text-warning-text">
            This subscription is not paid, so it does not grant a plan. Use{" "}
            <strong>Resume payment</strong> on that plan to reopen its invoice — the
            card form appears on the plan card itself, and no second subscription
            is created. Picking a different plan replaces it. If you would rather
            start over, discard it below; nothing has been charged.
          </p>
        ) : null}
        {showCancel ? (
          <div className="mt-4">
            <Button type="button" variant="secondary" onClick={() => setCancelOpen(true)}>
              {unpaid ? "Discard unpaid subscription" : "Cancel at period end"}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-foreground">Plans</h2>
          <p className="mt-1 text-sm leading-6 text-muted">{pricingNote}</p>
          <p className="mt-2 text-sm leading-6 text-foreground">
            Changing a plan requires MFA. After you confirm, you will be asked for a
            fresh authenticator code.
          </p>
        </div>
        <div className="flex rounded-[var(--radius-control)] border border-border p-0.5 text-sm">
          {(["month", "year"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`rounded-[calc(var(--radius-control)-2px)] px-3 py-1.5 ${
                interval === value
                  ? "bg-hover font-medium text-foreground"
                  : "text-muted"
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
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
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
          return (
            <article
              key={planId}
              className={`rounded-[var(--radius-card)] border bg-surface p-5 shadow-[var(--shadow-sm)] ${
                showingPay || showingPreview
                  ? "border-brand/40 lg:col-span-3"
                  : `border-border ${planId === "enterprise" ? "lg:col-span-3" : ""}`
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold capitalize text-foreground">
                  {planId}
                </h3>
                {isCurrent ? (
                  <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">
                    Current
                  </span>
                ) : null}
              </div>
              <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatMinor(plan.priceMinor, currency)}
                <span className="text-sm font-normal text-muted"> / mo</span>
              </p>
              {planId === "enterprise" ? (
                <p className="mt-1 text-sm text-muted">
                  The terms agreed with Markii for your account, billed monthly.
                </p>
              ) : null}
              <ul className="mt-4 space-y-1.5 text-sm text-muted">
                <li>
                  Threshold{" "}
                  {formatMinor(plan.gmvThresholdMinor, currency)} of sales a year
                </li>
                <li>
                  Fee above it: {percent(plan.overageRateBps.physical)} physical,{" "}
                  {percent(plan.overageRateBps.digital)} digital
                </li>
                <li>
                  {plan.storeLimit} store{plan.storeLimit === 1 ? "" : "s"}
                </li>
                <li>
                  {plan.staffSeatLimit == null
                    ? "Unlimited seats"
                    : `${plan.staffSeatLimit} seats`}
                </li>
                <li>Abandoned carts kept for up to {plan.abandonedCartMaxDays} days</li>
                <li>AI agents each month: {usageAmounts(plan.aiTokensPerMonth)}</li>
              </ul>

              {showingPay && pay ? (
                <div className="mt-5 max-w-lg space-y-3">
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
                <div className="mt-5 max-w-lg space-y-3">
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
              ) : (
                <Button
                  type="button"
                  className="mt-5 w-full"
                  variant={isCurrent ? "secondary" : "primary"}
                  disabled={isCurrent || busyPlan !== null || pay !== null}
                  onClick={() => void requestPreview(planId)}
                >
                  {busyPlan === planId
                    ? "Loading preview…"
                    : isCurrent
                      ? "Current plan"
                      : isUnpaidPlan
                        ? "Resume payment"
                        : current
                          ? "Switch plan"
                          : "Subscribe"}
                </Button>
              )}
            </article>
          );
        })}
      </div>

      {terms ? null : (
        <p className="text-sm leading-6 text-muted">
          Need more stores, a higher threshold, or your sales fee on a monthly invoice?{" "}
          <Link href="/contact" className="font-medium text-brand hover:text-brand-hover">
            Contact us about Enterprise
          </Link>
          .
        </p>
      )}

      {error ? <p className="text-sm text-error-text">{error}</p> : null}
      {message ? <p className="text-sm text-success-text">{message}</p> : null}

      <ConfirmDialog
        open={cancelOpen}
        title={unpaid ? "Discard this subscription?" : "Cancel subscription?"}
        description={
          unpaid
            ? "This subscription was never paid, so it grants nothing and nothing has been charged for it. Discarding it frees the organization to subscribe again."
            : subscription.subscription?.currentPeriodEnd
              ? `You keep access until ${new Date(subscription.subscription.currentPeriodEnd).toLocaleDateString()}. Cancellation never ends immediately.`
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
