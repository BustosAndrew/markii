import Link from "next/link";
import type { FeeAssessment, Invoice, InvoicesResponse } from "@/lib/api/billing";
import { formatMinor } from "@markii/renderer/money";
import { Badge } from "@/components/ui/badge";
import { LocalDate } from "@/components/ui/local-date";

function invoiceStatus(status: string): {
  label: string;
  variant: "success" | "warning" | "neutral";
} {
  switch (status) {
    case "paid":
      return { label: "Paid", variant: "success" };
    case "open":
      return { label: "Due", variant: "warning" };
    case "void":
      return { label: "Voided — never collected", variant: "neutral" };
    case "uncollectible":
      return { label: "Uncollectible", variant: "warning" };
    case "draft":
      return { label: "Draft", variant: "neutral" };
    default:
      return { label: status.replace(/_/g, " "), variant: "neutral" };
  }
}

function InvoiceRow({ invoice }: { invoice: Invoice }) {
  const status = invoiceStatus(invoice.status);
  return (
    <tr className="border-t border-border">
      <td className="py-3 pr-4 text-sm text-foreground">
        <Link
          href={`/dashboard/billing/invoices/${invoice.id}`}
          className="underline-offset-2 hover:underline"
        >
          {invoice.number ?? invoice.id}
        </Link>
      </td>
      <td className="py-3 pr-4">
        <Badge variant={status.variant}>{status.label}</Badge>
      </td>
      <td className="py-3 pr-4 text-sm tabular-nums text-foreground">
        {formatMinor(invoice.totalMinor, invoice.currency)}
      </td>
      <td className="py-3 text-sm text-muted">
        <LocalDate value={invoice.createdAt} short />
      </td>
    </tr>
  );
}

/** Periods start and end at midnight UTC: in local time, October would read as starting on September 30. */
const utcDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC" });

function AssessmentRow({ row }: { row: FeeAssessment }) {
  return (
    <tr className="border-t border-border">
      <td className="py-3 pr-4 text-sm text-foreground">
        {utcDay(row.periodStart)} – {utcDay(row.periodEnd)}
      </td>
      <td className="py-3 pr-4 text-sm capitalize text-muted">
        {row.productClass ?? "unclassified"}
      </td>
      <td className="py-3 pr-4 text-sm tabular-nums text-foreground">
        {formatMinor(row.takenAtSaleMinor, row.currency)}
      </td>
      <td className="py-3 pr-4 text-sm tabular-nums text-foreground">
        {formatMinor(row.feeMinor, row.currency)}
      </td>
      <td className="py-3 text-sm text-muted">
        {row.invoiced
          ? row.stripeInvoiceItemId
            ? "Invoiced"
            : row.takenAtSaleMinor > 0
              ? "Settled from your sales"
              : "Settled · nothing owed"
          : "Pending next scheduled invoice"}
      </td>
    </tr>
  );
}

export function BillingInvoices({ data }: { data: InvoicesResponse }) {
  return (
    <div className="divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
      <section className="p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Invoices</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Your Markii invoices. PDFs open on Stripe&apos;s hosted pages.
        </p>
        {data.invoicesState ? (
          <p className="mt-4 text-sm text-muted">{data.invoicesState.message}</p>
        ) : null}
        {data.invoices.length === 0 && !data.invoicesState ? (
          <p className="mt-4 text-sm text-muted">No invoices yet.</p>
        ) : null}
        {data.invoices.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[28rem] text-left">
              <thead>
                <tr className="text-xs tracking-wide text-muted-soft uppercase">
                  <th className="pb-2 font-medium">Invoice</th>
                  <th className="pb-2 font-medium">Status</th>
                  <th className="pb-2 font-medium">Total</th>
                  <th className="pb-2 font-medium">Date</th>
                </tr>
              </thead>
              <tbody>
                {data.invoices.map((invoice) => (
                  <InvoiceRow key={invoice.id} invoice={invoice} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          Monthly sales fee history
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          What each month measured, closed automatically on a schedule: the sales fee that came out of
          your sales, and anything left for your Markii invoice.
        </p>
        {data.assessmentsState ? (
          <p className="mt-4 text-sm text-muted">{data.assessmentsState.message}</p>
        ) : null}
        {data.assessments.length === 0 && !data.assessmentsState ? (
          <p className="mt-4 text-sm text-muted">No assessments yet.</p>
        ) : null}
        {data.assessments.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[38rem] text-left">
              <thead>
                <tr className="text-xs tracking-wide text-muted-soft uppercase">
                  <th className="pb-2 font-medium">Period</th>
                  <th className="pb-2 font-medium">Class</th>
                  <th className="pb-2 font-medium">Taken from sales</th>
                  <th className="pb-2 font-medium">On your invoice</th>
                  <th className="pb-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.assessments.map((row) => (
                  <AssessmentRow key={row.id} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}
