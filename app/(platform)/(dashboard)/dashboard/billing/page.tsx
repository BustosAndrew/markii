import {
  getBillingAddon,
  getBillingSubscription,
  getBillingUsage,
  getMe,
  listBillingInvoices,
  listBillingPlans,
} from "@/lib/api/server";
import { loadConfigured, loadOrError } from "@/lib/api/load";
import { ORG_WIDE_REACH_COPY, canWriteBilling, reachesAllStores } from "@/lib/api/org";
import { sanitizePublicCopy } from "@/lib/api/public-copy";
import type {
  AddonResponse,
  InvoicesResponse,
  PlansResponse,
  SubscriptionResponse,
  UsageResponse,
} from "@/lib/api/billing";
import { BillingAddressForm } from "@/components/dashboard/billing-address-form";
import { BillingEmailForm } from "@/components/dashboard/billing-email-form";
import { BillingInvoices } from "@/components/dashboard/billing-invoices";
import { BillingPlanPicker } from "@/components/dashboard/billing-plan-picker";
import { BillingTabs, type BillingTab } from "@/components/dashboard/billing-tabs";
import { FeeCollectionForm } from "@/components/dashboard/fee-collection-form";
import { PaymentMethodForm } from "@/components/dashboard/payment-method-form";
import { ThresholdMeter } from "@/components/dashboard/threshold-meter";
import { PageHeader } from "@/components/ui/page-header";
import { ChevronDown } from "lucide-react";

export default async function BillingPage() {
  const [me, plans, subscription, usage, invoices, agentOps, chargeback] = await Promise.all([
    loadOrError(() => getMe()),
    loadConfigured<PlansResponse>(() => listBillingPlans()),
    loadConfigured<SubscriptionResponse>(() => getBillingSubscription()),
    loadConfigured<UsageResponse>(() => getBillingUsage()),
    loadConfigured<InvoicesResponse>(() => listBillingInvoices({ limit: 20 })),
    loadConfigured<AddonResponse>(() => getBillingAddon("agentOps")),
    loadConfigured<AddonResponse>(() => getBillingAddon("chargebackAssist")),
  ]);

  const addons = [agentOps.data, chargeback.data].filter(
    (a): a is AddonResponse => a != null,
  );
  const granted = subscription.data?.subscription?.entitlesPlan === true;
  const billingUnconfigured =
    subscription.configurationRequired || plans.configurationRequired;
  const canEditBilling = canWriteBilling(me.data?.role) && reachesAllStores(me.data?.storeIds);

  const showPlans = Boolean(plans.data && subscription.data && canEditBilling);
  const plansError = !showPlans
    ? plans.error && !plans.configurationRequired
      ? plans.error
      : subscription.error && !subscription.configurationRequired
        ? subscription.error
        : null
    : null;

  const tabs: BillingTab[] = [];

  if (showPlans || plansError || addons.length > 0) {
    tabs.push({
      id: "plans",
      label: "Plans",
      content: (
        <>
          {plans.data && subscription.data && canEditBilling ? (
            <>
              <BillingPlanPicker
                plans={plans.data.items}
                currency={plans.data.currency}
                pricingNote={
                  sanitizePublicCopy(plans.data.note) ||
                  "Markii charges no transaction fee below your plan threshold, whether you use your own Stripe account or Markii Payments."
                }
                subscription={subscription.data}
              />
              {subscription.data.tax.reason === "no_billing_address" ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-border bg-surface px-5 py-4 text-sm leading-6 sm:px-6">
                  <p className="text-muted">{subscription.data.tax.message}</p>
                  <a href="#billing-address" className="shrink-0 font-medium text-brand hover:text-brand-hover">
                    Add billing address
                  </a>
                </div>
              ) : null}
            </>
          ) : plansError ? (
            <p className="text-sm text-error-text">{sanitizePublicCopy(plansError)}</p>
          ) : null}

          {addons.length > 0 ? (
            <details
              className="group rounded-[var(--radius-card)] border border-border bg-surface"
              open={addons.some((addon) => addon.purchased) || undefined}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-6 [&::-webkit-details-marker]:hidden">
                <span>
                  <span className="font-medium text-foreground">Add-ons</span>
                  {addons.every((addon) => !addon.purchased) ? (
                    <span className="ml-2 text-muted">Not available to purchase yet</span>
                  ) : null}
                </span>
                <ChevronDown aria-hidden className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
              </summary>
              <ul className="divide-y divide-border border-t border-border px-5 sm:px-6">
                {addons.map((addon) => (
                  <li key={addon.addon} className="flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                    <p className="text-sm font-medium text-foreground">{addon.label}</p>
                    <p className="text-sm text-muted sm:text-right">
                      {addon.includedInPlan
                        ? "Will be included in your plan. It does not exist yet."
                        : addon.purchased
                          ? "Purchased."
                          : sanitizePublicCopy(addon.availability.message) ||
                            "Not available to purchase yet."}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ),
    });
  }

  const showFeeCollection = subscription.data?.planId === "enterprise" && canEditBilling;
  if (!usage.configurationRequired || showFeeCollection) {
    tabs.push({
      id: "sales",
      label: "Sales fees",
      content: (
        <>
          {usage.configurationRequired ? null : (
            <ThresholdMeter usage={usage.data} planned={false} error={usage.error} />
          )}
          {subscription.data?.planId === "enterprise" && canEditBilling ? (
            <FeeCollectionForm collection={subscription.data.feeCollection} />
          ) : null}
        </>
      ),
    });
  }

  const showEmail = Boolean(me.data && canEditBilling);
  const showAddress = Boolean(subscription.data && canEditBilling);
  const showPayment = granted && canEditBilling;
  const showAddressWarning = !showAddress && subscription.data?.tax.reason === "no_billing_address";
  if (showEmail || showAddress || showPayment || showAddressWarning) {
    tabs.push({
      id: "details",
      label: "Billing details",
      content: (
        <>
          {showPayment ? (
            <PaymentMethodForm
              paymentMethod={subscription.data?.subscription?.paymentMethod ?? null}
            />
          ) : null}

          {showEmail || showAddress ? (
            <div className="divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
              {me.data && canEditBilling ? (
                <BillingEmailForm
                  currentEmail={me.data.org.billingEmail}
                  suspended={me.data.standing.state === "suspended"}
                />
              ) : null}
              {subscription.data && canEditBilling ? (
                <BillingAddressForm
                  address={subscription.data.billingAddress}
                  tax={subscription.data.tax}
                />
              ) : null}
            </div>
          ) : null}

          {showAddressWarning && subscription.data ? (
            <p className="rounded-[var(--radius-control)] border border-warning-border bg-warning-bg px-4 py-3 text-sm leading-6 text-warning-text">
              {subscription.data.tax.message}{" "}
              {canWriteBilling(me.data?.role) && !reachesAllStores(me.data?.storeIds)
                ? ORG_WIDE_REACH_COPY
                : "An owner or administrator can add the billing address on this page."}
            </p>
          ) : null}
        </>
      ),
    });
  }

  if (invoices.data || (invoices.error && !invoices.configurationRequired)) {
    tabs.push({
      id: "invoices",
      label: "Invoices",
      content: invoices.data ? (
        <BillingInvoices data={invoices.data} />
      ) : (
        <p className="text-sm text-error-text">{invoices.error}</p>
      ),
    });
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Billing"
        description="Manage your plan, payment details, and invoices."
        className="mb-6"
      />

      <div className="space-y-4">
        {canWriteBilling(me.data?.role) && !reachesAllStores(me.data?.storeIds) ? (
          <p className="rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm leading-6 text-muted">
            {ORG_WIDE_REACH_COPY}
          </p>
        ) : null}

        {billingUnconfigured ? (
          <p className="rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm text-muted">
            Billing is not configured on this deployment yet
            {subscription.error ? `: ${subscription.error}` : "."}
          </p>
        ) : null}

        <BillingTabs tabs={tabs} />
      </div>
    </div>
  );
}
