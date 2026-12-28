import { LocalDate } from "@/components/ui/local-date";
import type { PendingPaymentsResponse } from "@/lib/api/orders";
import { formatMinor } from "@markii/renderer/money";

/** Bank payments that have not arrived (D169). Shown only while there are some: most stores never have one. */
export function PendingPayments({ pending }: { pending: PendingPaymentsResponse }) {
  if (pending.items.length === 0) return null;
  const more = pending.total - pending.items.length;
  return (
    <section aria-labelledby="pending-payments" className="mb-6 rounded-[var(--radius-card)] border border-border bg-surface p-5">
      <h2 id="pending-payments" className="text-base font-semibold text-foreground">
        Payments on their way
      </h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
        These customers paid from a bank account, which can take a few days. Don’t send anything yet. Each one becomes an order when
        its money arrives. The items are kept for them until then.
      </p>
      <ul className="mt-3 divide-y divide-border">
        {pending.items.map((p) => (
          <li key={p.id} className="py-3">
            <p className="text-sm font-medium text-foreground">
              {formatMinor(p.amountMinor, p.currency)}
              {p.email ? <span className="font-normal wrap-anywhere"> from {p.email}</span> : null}
            </p>
            <p className="mt-0.5 text-sm text-muted wrap-anywhere">
              {p.items.map((i) => `${i.quantity} × ${i.title}${i.variantTitle ? ` (${i.variantTitle})` : ""}`).join(", ")} · {p.store.name} · Since{" "}
              <LocalDate value={p.since} short />
            </p>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="mt-2 text-sm text-muted">And {more.toLocaleString("en-US")} more.</p> : null}
    </section>
  );
}
