"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { decimalMinor, formatMinor, parseDecimalToMinor, parsePercent } from "@markii/renderer/money";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Textarea } from "@/components/ui/field";
import { setPlatformEnterpriseTerms, type PlatformOrgView } from "@/lib/api/admin";
import type { EnterpriseTerms } from "@/lib/api/billing";
import { ApiClientError } from "@/lib/api/types";
import { enterpriseCartMaxDays } from "@/lib/plans";

const FIELDS = [
  ["price", "Monthly price (USD)", "decimal"],
  ["threshold", "Yearly sales threshold (USD)", "decimal"],
  ["physical", "Fee above it, physical (%)", "decimal"],
  ["digital", "Fee above it, digital (%)", "decimal"],
  ["stores", "Stores", "numeric"],
  ["storage", "Storage (GB)", "numeric"],
  ["egress", "Monthly delivery (GB)", "numeric"],
  ["carts", "Keep abandoned carts for up to (days)", "numeric"],
] as const;
type Values = Record<(typeof FIELDS)[number][0], string>;

const EMPTY: Values = {
  price: "",
  threshold: "",
  physical: "",
  digital: "",
  stores: "",
  storage: "",
  egress: "",
  carts: "",
};

const toValues = (t: EnterpriseTerms): Values => ({
  price: decimalMinor(t.monthlyPriceMinor, "USD"),
  threshold: decimalMinor(t.gmvThresholdMinor, "USD"),
  physical: String(t.overageRateBps.physical / 100),
  digital: String(t.overageRateBps.digital / 100),
  stores: String(t.storeLimit),
  storage: String(t.media.storageGb),
  egress: String(t.media.monthlyEgressGb),
  carts: String(enterpriseCartMaxDays(t)),
});

const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : null);
/** "0.25" → 25. Two decimals of a percent is one basis point, the unit the fee is held in. */
const bps = (s: string) => parsePercent(s, 2);

/** The typed terms, or null while any box is empty or unreadable. The server holds the limits. */
function parseTerms(v: Values): EnterpriseTerms | null {
  const monthlyPriceMinor = parseDecimalToMinor(v.price, "USD");
  const gmvThresholdMinor = parseDecimalToMinor(v.threshold, "USD");
  const [physical, digital] = [bps(v.physical), bps(v.digital)];
  const [storeLimit, storageGb, monthlyEgressGb] = [whole(v.stores), whole(v.storage), whole(v.egress)];
  const abandonedCartMaxDays = whole(v.carts);
  if (
    monthlyPriceMinor === null ||
    gmvThresholdMinor === null ||
    physical === null ||
    digital === null ||
    storeLimit === null ||
    storageGb === null ||
    monthlyEgressGb === null ||
    abandonedCartMaxDays === null
  ) {
    return null;
  }
  return {
    monthlyPriceMinor,
    gmvThresholdMinor,
    overageRateBps: { physical, digital },
    storeLimit,
    media: { storageGb, monthlyEgressGb },
    abandonedCartMaxDays,
  };
}

/**
 * The Enterprise terms agreed with one merchant (D59). Saving offers the plan and
 * charges nothing: the merchant confirms and pays from their own Billing page.
 */
export function EnterpriseTermsForm({ org }: { org: PlatformOrgView }) {
  const router = useRouter();
  const [values, setValues] = useState(org.enterpriseTerms ? toValues(org.enterpriseTerms) : EMPTY);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"save" | "withdraw" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onPlan = org.planId === "enterprise";
  const terms = parseTerms(values);
  const noteOk = note.trim().length >= 10;

  async function save(next: EnterpriseTerms | null) {
    setBusy(true);
    setError(null);
    try {
      await setPlatformEnterpriseTerms(org.id, next, note.trim());
      setNote("");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Request failed.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
      <h2 className="text-base font-medium text-foreground">Enterprise</h2>
      <p className="mt-1 text-sm text-muted">
        {onPlan && org.planGivenAt
          ? "On Enterprise at no charge. New limits apply at once. The price is only for if they pay for it later."
          : onPlan
          ? "On Enterprise. New limits apply at once; a new price starts at their next renewal."
          : org.enterpriseTerms
            ? "Offered. It starts once they confirm and pay in Billing."
            : "Enter the terms you agreed. The plan then appears in their Billing page to confirm and pay."}
      </p>
      <div className="mt-4 grid grid-cols-2 items-end gap-3">
        {FIELDS.map(([key, label, inputMode]) => (
          <div key={key}>
            <Label htmlFor={`enterprise-${key}`}>{label}</Label>
            <Input
              id={`enterprise-${key}`}
              inputMode={inputMode}
              value={values[key]}
              disabled={busy}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <div className="mt-4">
        <Label htmlFor="enterprise-note">Note</Label>
        <Textarea
          id="enterprise-note"
          rows={2}
          value={note}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Agreed by email on 12 Jan."
        />
        <p className="mt-1.5 text-xs text-muted">
          At least 10 characters. The merchant can read it in their audit log.
        </p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={busy || !terms || !noteOk} onClick={() => setConfirm("save")}>
          {org.enterpriseTerms ? "Update terms" : "Offer Enterprise"}
        </Button>
        {org.enterpriseTerms && !onPlan ? (
          <Button variant="secondary" disabled={busy || !noteOk} onClick={() => setConfirm("withdraw")}>
            Withdraw offer
          </Button>
        ) : null}
      </div>
      <FieldError>{error}</FieldError>
      <ConfirmDialog
        open={confirm === "save" && terms !== null}
        title={`${onPlan ? "Change" : "Offer"} Enterprise for ${org.name}?`}
        description={
          terms
            ? `${formatMinor(terms.monthlyPriceMinor, "USD")} a month. Fees of ${terms.overageRateBps.physical / 100}% physical and ${terms.overageRateBps.digital / 100}% digital on sales above ${formatMinor(terms.gmvThresholdMinor, "USD")} a year. ${terms.storeLimit} stores. Nothing is charged now.`
            : ""
        }
        confirmLabel={org.enterpriseTerms ? "Update terms" : "Offer Enterprise"}
        busy={busy}
        onConfirm={() => void save(terms)}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "withdraw"}
        title={`Withdraw Enterprise from ${org.name}?`}
        description="It disappears from their Billing page. Their current plan does not change."
        confirmLabel="Withdraw offer"
        danger
        busy={busy}
        onConfirm={() => void save(null)}
        onClose={() => setConfirm(null)}
      />
    </section>
  );
}
