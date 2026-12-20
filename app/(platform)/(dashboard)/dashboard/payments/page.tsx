import { getMe, getPayments } from "@/lib/api/server";
import { firstParam, loadOrError } from "@/lib/api/load";
import { billingHoldsWrites, canWriteBilling, reachesAllStores } from "@/lib/api/org";
import { PageHeader } from "@/components/ui/page-header";
import { FetchError } from "@/components/dashboard/fetch-error";
import { PaymentsPanel } from "@/components/dashboard/payments-panel";

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const stripeFlash = firstParam(sp.stripe);
  const flashReason = firstParam(sp.reason);

  const [me, payments] = await Promise.all([
    loadOrError(() => getMe()),
    loadOrError(() => getPayments()),
  ]);
  const { data, error } = payments;
  const accountAccess = !!me.data && canWriteBilling(me.data.role) &&
    reachesAllStores(me.data.storeIds) && me.data.standing.state !== "suspended";

  const flash =
    stripeFlash === "connected" ||
    stripeFlash === "cancelled" ||
    stripeFlash === "error"
      ? stripeFlash
      : null;

  return (
    <div>
      <PageHeader
        title="Payments"
        description="Where money is paid — cards through your own Stripe account or Markii Payments, and x402. Catalog feeds live under Integrations."
      />

      {error || !data ? (
        <FetchError
          title="Payments unavailable"
          message={error ?? "Could not load payment rails."}
        />
      ) : (
        <PaymentsPanel
          initial={data}
          canOpenAccount={accountAccess}
          canEdit={accountAccess && !billingHoldsWrites(me.data.standing)}
          readOnlyReason={
            !me.data ? "Your permissions could not be loaded. Reload to try again."
              : me.data.standing.state === "suspended" ? me.data.standing.message
              : !accountAccess ? "Only owners and administrators with access to all stores can manage payments."
              : "Payment settings are on hold until billing is resolved."
          }
          flash={flash}
          flashReason={flashReason}
        />
      )}
    </div>
  );
}
