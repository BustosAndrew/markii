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

function AssessmentRow({ row, invoiced }: { row: FeeAssessment; invoiced: boolean }) {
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
      {invoiced ? (
        <td className="py-3 pr-4 text-sm tabular-nums text-foreground">
          {formatMinor(row.feeMinor, row.currency)}
        </td>
      ) : null}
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

/** Enterprise only (owner, 2026-12-28). Everyone else has `BillingReceipts`, and `SalesFeeHistory` with their sales fees. */
export function BillingInvoices({ data }: { data: InvoicesResponse }) {
  return (
    <>
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-6">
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
      <SalesFeeHistory data={data} />
    </>
  );
}

export function SalesFeeHistory({ data }: { data: InvoicesResponse }) {
  /** Only a merchant billed monthly, or one with sales from before the fee came out of each sale (D59). */
  const invoiced = data.assessments.some((a) => a.feeMinor !== 0);
  return (
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          Monthly sales fee history
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          The sales fee for each month, worked out after the month ends: what came out of your sales
          {invoiced ? ", and anything left for your Markii invoice" : ""}.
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
                  {invoiced ? <th className="pb-2 font-medium">On your invoice</th> : null}
                  <th className="pb-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.assessments.map((row) => (
                  <AssessmentRow key={row.id} row={row} invoiced={invoiced} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
  );
}
