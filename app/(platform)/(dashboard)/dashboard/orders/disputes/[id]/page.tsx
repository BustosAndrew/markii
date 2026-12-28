import Link from "next/link";
import { formatMinor } from "@markii/renderer/money";
import { DisputeEvidenceForm } from "@/components/dashboard/dispute-evidence";
import { disputeAdvice, DisputeBadge, DisputeInStripe } from "@/components/dashboard/dispute-parts";
import { FetchError } from "@/components/dashboard/fetch-error";
import { Badge } from "@/components/ui/badge";
import { LocalDateTime } from "@/components/ui/local-date";
import { PageHeader } from "@/components/ui/page-header";
import { loadOrError } from "@/lib/api/load";
import { canReplyToDisputes, canWriteCommerce } from "@/lib/api/org";
import { getDispute, getDisputeEvidence, getMe } from "@/lib/api/server";

/** `/dashboard/orders/disputes/:id` (§20, D165): the dispute, and the one reply it can be given. */
export default async function DisputePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ data: d, error }, me] = await Promise.all([loadOrError(() => getDispute(id)), loadOrError(() => getMe())]);
  if (!d) return <FetchError title="Dispute unavailable" message={error ?? "Dispute not found"} />;

  /** Reading the evidence asks Stripe, and needs the permission replying does. */
  const mayReply = canReplyToDisputes(me.data);
  const evidence = canWriteCommerce(me.data?.role) ? await loadOrError(() => getDisputeEvidence(id)) : null;

  return (
    <div className="max-w-3xl">
      <Link href="/dashboard/orders/disputes" className="text-sm text-muted underline-offset-4 hover:text-foreground hover:underline">
        All disputes
      </Link>
      <PageHeader
        title={`${formatMinor(d.amountMinor, d.currency)} disputed`}
        description={d.reason ?? "The bank did not give a reason."}
      />
      <div className="mb-8 rounded-[var(--radius-card)] border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center gap-2">
          <DisputeBadge state={d.state} />
          {d.livemode ? null : <Badge variant="info">Test payment</Badge>}
          <span className="text-sm text-muted">
            {d.orderId ? (
              <Link href={`/dashboard/orders/${d.orderId}`} className="text-foreground underline underline-offset-4">
                Order #{d.orderNumber}
              </Link>
            ) : d.membership ? (
              "Membership payment"
            ) : (
              "Order from a deleted store"
            )}
            {d.email ? ` · ${d.email}` : ""}
            {d.store ? ` · ${d.store.name}` : ""}
          </span>
        </div>
        {d.replyBy ? (
          <p className="mt-3 text-sm font-medium text-error-text">
            {d.appeal ? "Appeal" : "Reply"} by <LocalDateTime value={d.replyBy} />
          </p>
        ) : null}
        <p className="mt-3 text-sm leading-6 text-muted">{disputeAdvice(d)}</p>
        <div className="mt-4">
          <DisputeInStripe dispute={d} />
        </div>
      </div>

      {evidence === null ? (
        d.state === "needs_reply" ? (
          <p className="text-sm text-muted">Your role can see disputes but not reply to them. Ask an owner, an administrator or a commerce manager.</p>
        ) : null
      ) : evidence.data ? (
        <DisputeEvidenceForm disputeId={d.id} evidence={evidence.data} mayReply={mayReply} />
      ) : (
        <FetchError title="Evidence unavailable" message={evidence.error ?? "It could not be loaded."} />
      )}
    </div>
  );
}
