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
import { BillingAddOn } from "@/components/dashboard/billing-add-on";
import { BillingAddressForm } from "@/components/dashboard/billing-address-form";
import { BillingEmailForm } from "@/components/dashboard/billing-email-form";
import { BillingInvoices, SalesFeeHistory } from "@/components/dashboard/billing-invoices";
import { BillingPlanPicker } from "@/components/dashboard/billing-plan-picker";
import { BillingReceipts, PaymentDue } from "@/components/dashboard/billing-receipts";
import { BillingTabs, type BillingTab } from "@/components/dashboard/billing-tabs";
import { FeeCollectionForm } from "@/components/dashboard/fee-collection-form";
import { PaymentMethodForm } from "@/components/dashboard/payment-method-form";
import { ThresholdMeter } from "@/components/dashboard/threshold-meter";
import { PageHeader } from "@/components/ui/page-header";

export default async function BillingPage() {
  const [me, plans, subscription, usage, invoices, chargeback] = await Promise.all([
    loadOrError(() => getMe()),
    loadConfigured<PlansResponse>(() => listBillingPlans()),
    loadConfigured<SubscriptionResponse>(() => getBillingSubscription()),
    loadConfigured<UsageResponse>(() => getBillingUsage()),
    loadConfigured<InvoicesResponse>(() => listBillingInvoices({ limit: 100 })),
    loadConfigured<AddonResponse>(() => getBillingAddon("chargebackAssist")),
  ]);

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

  if (showPlans || plansError || chargeback.data) {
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
              {subscription.data.tax.reason === "no_billing_address" && !subscription.data.planGivenAt ? (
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

          {chargeback.data ? <BillingAddOn addon={chargeback.data} canEdit={canEditBilling} /> : null}
        </>
      ),
    });
  }

  const enterprise = subscription.data?.planId === "enterprise";
  const showFeeCollection = enterprise && canEditBilling && !subscription.data?.planGivenAt;
  const feeHistory = !enterprise && invoices.data?.assessments.length ? invoices.data : null;
  if (!usage.configurationRequired || showFeeCollection || feeHistory) {
    tabs.push({
      id: "sales",
      label: "Sales fees",
      content: (
        <>
          {usage.configurationRequired ? null : (
            <ThresholdMeter usage={usage.data} planned={false} error={usage.error} />
          )}
          {subscription.data && showFeeCollection ? (
            <FeeCollectionForm collection={subscription.data.feeCollection} />
          ) : null}
          {feeHistory ? <SalesFeeHistory data={feeHistory} /> : null}
        </>
      ),
    });
  }

  const showEmail = Boolean(me.data && canEditBilling);
  const showAddress = Boolean(subscription.data && canEditBilling);
  const showPayment = granted && canEditBilling;
  const showAddressWarning = !showAddress && !subscription.data?.planGivenAt && subscription.data?.tax.reason === "no_billing_address";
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
      ...(enterprise ? { id: "invoices", label: "Invoices" } : { id: "receipts", label: "Receipts" }),
      content: invoices.data ? (
        enterprise ? <BillingInvoices data={invoices.data} /> : <BillingReceipts data={invoices.data} />
      ) : (
        <p className="text-sm text-error-text">{invoices.error}</p>
      ),
    });
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Billing"
        description={`Manage your plan, payment details, and ${enterprise ? "invoices" : "receipts"}.`}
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

        {invoices.data && canEditBilling ? (
          <PaymentDue invoices={invoices.data.invoices} status={subscription.data?.subscription?.status} />
        ) : null}

        <BillingTabs tabs={tabs} />
      </div>
    </div>
  );
}
