"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { setFeeCollection, type FeeCollection } from "@/lib/api/billing";
import { publicErrorMessage } from "@/lib/api/public-copy";

const OPTIONS: { value: FeeCollection; label: string; detail: string }[] = [
  {
    value: "per_sale",
    label: "From each sale",
    detail: "The fee comes out of each card payment above your threshold, so your payout already has it taken off.",
  },
  {
    value: "invoice",
    label: "On a monthly invoice",
    detail: "Your payouts arrive whole, and the month's fee is added to your Markii invoice.",
  },
];

/** How an Enterprise merchant pays the sales fee (D59). Every other plan pays it from each sale. */
export function FeeCollectionForm({ collection }: { collection: FeeCollection }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function choose(value: FeeCollection) {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const outcome = await setFeeCollection(value);
      if (!outcome.ok) {
        setError("The choice could not be saved.");
        return;
      }
      setSaved(outcome.result?.note ?? "Saved.");
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "The choice could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <fieldset disabled={busy}>
        <legend className="text-base font-medium text-foreground">How you pay the sales fee</legend>
        <p className="mt-1 text-sm leading-6 text-muted">
          The fee is the same either way. A change applies to sales from now on.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {OPTIONS.map(({ value, label, detail }) => (
            <label
              key={value}
              className="flex cursor-pointer gap-3 rounded-[var(--radius-control)] border border-border p-4 has-checked:border-brand/40"
            >
              <input
                type="radio"
                name="fee-collection"
                className="mt-1 accent-brand"
                checked={collection === value}
                onChange={() => void choose(value)}
              />
              <span className="text-sm leading-6">
                <span className="block font-medium text-foreground">{label}</span>
                <span className="text-muted">{detail}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div aria-live="polite" className="text-sm">
        {error ? <p className="mt-3 text-error-text">{error}</p> : null}
        {saved ? <p className="mt-3 text-success-text">{saved}</p> : null}
      </div>
    </section>
  );
}
