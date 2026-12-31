"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { localDateText } from "@/components/ui/local-date";
import { setPlatformPlan, type PlatformOrgView } from "@/lib/api/admin";
import type { PlanId } from "@/lib/api/billing";
import { ApiClientError } from "@/lib/api/types";
import { GIVEN_ENTERPRISE } from "@/lib/plans";

const PLANS: PlanId[] = ["starter", "growth", "scale", "enterprise"];
const name = (id: PlanId) => id.charAt(0).toUpperCase() + id.slice(1);

/** What the account is left with once Markii stops giving it a plan. */
function afterStopping(org: PlatformOrgView): string {
  if (org.paidPlan) {
    return `They go back to the plan they pay for${org.paidPlan.endsAt ? `, which ends on ${localDateText(org.paidPlan.endsAt)} unless they keep it` : ""}.`;
  }
  if (org.freeTrialEndsAt && new Date(org.freeTrialEndsAt) > new Date()) {
    return `They go back to their free month, which ends on ${localDateText(org.freeTrialEndsAt)}.`;
  }
  return "They pay for no plan and their free month is over, so their stores go offline until they choose one.";
}

/** Puts any account on any plan at no charge (D178), the operator's own included. */
export function PlanForm({ org }: { org: PlatformOrgView }) {
  const router = useRouter();
  const given = org.planGivenAt !== null;
  const [plan, setPlan] = useState<PlanId>(org.planId);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"give" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(next: PlanId | null) {
    setBusy(true);
    setError(null);
    try {
      await setPlatformPlan(org.id, next, note.trim() || undefined);
      setNote("");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Request failed.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const g = GIVEN_ENTERPRISE;
  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
      <h2 className="text-base font-medium text-foreground">Plan</h2>
      <p className="mt-1 text-sm text-muted">
        {given
          ? `On ${name(org.planId)} at no charge.`
          : "Put this account on any plan. They pay nothing for it, and no sales fee is taken."}
      </p>
      <div className="mt-4">
        <Label htmlFor="given-plan">Plan</Label>
        <Select id="given-plan" value={plan} disabled={busy} onChange={(e) => setPlan(e.target.value as PlanId)}>
          {PLANS.map((id) => (
            <option key={id} value={id}>
              {name(id)}
            </option>
          ))}
        </Select>
        {plan === "enterprise" ? (
          <p className="mt-1.5 text-xs text-muted">
            {org.enterpriseTerms
              ? `With the limits saved under Enterprise below: ${org.enterpriseTerms.storeLimit} stores.`
              : `${g.storeLimit} stores and ${g.media.storageGb.toLocaleString("en-US")} GB of storage. To use other limits, save them under Enterprise below.`}
          </p>
        ) : null}
      </div>
      <div className="mt-4">
        <Label htmlFor="given-plan-note">Note (optional)</Label>
        <Input
          id="given-plan-note"
          value={note}
          maxLength={1000}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Demo account"
        />
        <p className="mt-1.5 text-xs text-muted">The merchant can read it in their audit log.</p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={busy || (given && plan === org.planId)} onClick={() => setConfirm("give")}>
          Give plan at no charge
        </Button>
        {given ? (
          <Button variant="secondary" disabled={busy} onClick={() => setConfirm("stop")}>
            Stop giving it
          </Button>
        ) : null}
      </div>
      <FieldError>{error}</FieldError>
      <ConfirmDialog
        open={confirm === "give"}
        title={`Put ${org.name} on ${name(plan)}?`}
        description={
          "It starts now and nothing is charged." +
          (org.paidPlan && !given ? " The plan they pay for is not renewed. What they already paid is not refunded." : "")
        }
        confirmLabel="Give plan"
        busy={busy}
        onConfirm={() => void save(plan)}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "stop"}
        title={`Stop giving ${org.name} ${name(org.planId)}?`}
        description={afterStopping(org)}
        confirmLabel="Stop giving it"
        danger
        busy={busy}
        onConfirm={() => void save(null)}
        onClose={() => setConfirm(null)}
      />
    </section>
  );
}
