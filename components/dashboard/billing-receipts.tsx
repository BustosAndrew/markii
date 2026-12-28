import type { Invoice, InvoicesResponse } from "@/lib/api/billing";
import { formatMinor } from "@markii/renderer/money";
import { LocalDate } from "@/components/ui/local-date";

/**
 * What was paid to Markii, for every plan but Enterprise, which has its invoices
 * (owner, 2026-12-28). The receipt itself is Stripe's page.
 */
export function BillingReceipts({ data }: { data: InvoicesResponse }) {
  const paid = data.invoices.filter((i) => i.status === "paid" && i.amountPaidMinor > 0);
  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Receipts</h2>
      {data.invoicesState?.code === "unavailable" ? (
        <p className="mt-1 text-sm text-error-text">Your receipts could not be loaded. Try again in a few minutes.</p>
      ) : paid.length === 0 ? (
        <p className="mt-1 text-sm text-muted">No receipts yet. One appears here after each payment for your plan.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border text-sm">
          {paid.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-4 py-3">
              <span className="text-foreground">
                <LocalDate value={i.createdAt} short />
                <span className="ml-3 text-muted tabular-nums">{formatMinor(i.amountPaidMinor, i.currency)}</span>
              </span>
              {i.hostedInvoiceUrl ? (
                <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="font-medium text-brand hover:text-brand-hover">
                  View receipt<span className="sr-only"> for {formatMinor(i.amountPaidMinor, i.currency)}, opens in a new tab</span>
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * A plan payment that did not go through, with the page where it can be paid. A bank
 * that wants the merchant to approve it can only ask there: charging the card again
 * is refused again.
 */
export function PaymentDue({ invoices, status }: { invoices: Invoice[]; status: string | undefined }) {
  /** Not `incomplete`: that is a plan nobody has paid for yet, and the plan picker reopens it. */
  if (status !== "past_due" && status !== "unpaid") return null;
  return invoices
    .filter((i) => i.status === "open" && i.amountDueMinor > 0 && i.hostedInvoiceUrl)
    .map((i) => (
      <div
        key={i.id}
        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-warning-border bg-warning-bg px-5 py-4 text-sm leading-6 text-warning-text sm:px-6"
      >
        <p>
          <strong className="font-semibold">{formatMinor(i.amountDueMinor, i.currency)} is due</strong> for your plan. If your bank needs
          you to approve the payment, you can do that here too.
        </p>
        <a
          href={i.hostedInvoiceUrl!}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-brand px-4 py-2.5 font-medium text-on-brand"
        >
          Pay now<span className="sr-only">, opens in a new tab</span>
        </a>
      </div>
    ));
}
