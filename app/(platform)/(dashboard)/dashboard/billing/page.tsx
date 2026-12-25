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
import { FeeCollectionForm } from "@/components/dashboard/fee-collection-form";
import { PaymentMethodForm } from "@/components/dashboard/payment-method-form";
import { ThresholdMeter } from "@/components/dashboard/threshold-meter";
import { PageHeader } from "@/components/ui/page-header";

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

  return (
    <div>
      <PageHeader
        title="Billing"
        description="Plan, card, sales fee, and invoices. Changing a plan requires a fresh authenticator code."
      />

      <div className="space-y-10">
        {canWriteBilling(me.data?.role) && !reachesAllStores(me.data?.storeIds) ? (
          <p className="rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm leading-6 text-muted">
            {ORG_WIDE_REACH_COPY}
          </p>
        ) : null}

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
        ) : subscription.data?.tax.reason === "no_billing_address" ? (
          <p className="rounded-[var(--radius-control)] border border-warning-border bg-warning-bg px-4 py-3 text-sm leading-6 text-warning-text">
            {subscription.data.tax.message}{" "}
            {canWriteBilling(me.data?.role) && !reachesAllStores(me.data?.storeIds)
              ? ORG_WIDE_REACH_COPY
              : "An owner or administrator can add the billing address on this page."}
          </p>
        ) : null}

        {billingUnconfigured ? (
          <p className="rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm text-muted">
            Billing is not configured on this deployment yet
            {subscription.error ? `: ${subscription.error}` : "."}
          </p>
        ) : null}

        {plans.data && subscription.data && canEditBilling ? (
          <BillingPlanPicker
            plans={plans.data.items}
            currency={plans.data.currency}
            pricingNote={
              sanitizePublicCopy(plans.data.note) ||
              "Markii charges no transaction fee below your plan threshold, whether you use your own Stripe account, Markii Payments or x402."
            }
            subscription={subscription.data}
          />
        ) : plans.error && !plans.configurationRequired ? (
          <p className="text-sm text-error-text">{sanitizePublicCopy(plans.error)}</p>
        ) : subscription.error && !subscription.configurationRequired ? (
          <p className="text-sm text-error-text">
            {sanitizePublicCopy(subscription.error)}
          </p>
        ) : null}

        {granted && canEditBilling ? (
          <PaymentMethodForm
            paymentMethod={subscription.data?.subscription?.paymentMethod ?? null}
          />
        ) : null}

        {subscription.data?.planId === "enterprise" && canEditBilling ? (
          <FeeCollectionForm collection={subscription.data.feeCollection} />
        ) : null}

        {usage.configurationRequired ? null : (
          <ThresholdMeter usage={usage.data} planned={false} error={usage.error} />
        )}

        {addons.length > 0 ? (
          <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
            <h2 className="text-base font-medium text-foreground">Add-ons</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Shown for awareness. These add-ons are not available to purchase yet.
            </p>
            <ul className="mt-4 space-y-4">
              {addons.map((addon) => (
                <li key={addon.addon}>
                  <p className="font-medium text-foreground">{addon.label}</p>
                  <p className="mt-1 text-sm text-muted">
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
          </section>
        ) : null}

        {invoices.data ? (
          <BillingInvoices data={invoices.data} />
        ) : invoices.error && !invoices.configurationRequired ? (
          <p className="text-sm text-error-text">{invoices.error}</p>
        ) : null}
      </div>
    </div>
  );
}
