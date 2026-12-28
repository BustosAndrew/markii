"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatMinor } from "@markii/renderer/money";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LocalDate } from "@/components/ui/local-date";
import { buyAddOn, removeAddOn, type AddOnPurchase, type AddonResponse } from "@/lib/api/billing";
import { publicErrorMessage, sanitizePublicCopy } from "@/lib/api/public-copy";

/** Chargeback Assist on the Billing page (D166): what it costs, buying it, and taking it off again. */
export function BillingAddOn({ addon, canEdit }: { addon: AddonResponse; canEdit: boolean }) {
  const router = useRouter();
  const [offer, setOffer] = useState<AddOnPurchase | null>(null);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await work();
    } catch (err) {
      setError(publicErrorMessage(err, "That did not work. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const ask = () =>
    run(async () => {
      const { result } = await buyAddOn(false);
      /** Nothing to pay for: it was already there. */
      if (result?.confirmed) router.refresh();
      else setOffer(result ?? null);
    });
  const buy = () =>
    run(async () => {
      await buyAddOn(true);
      setOffer(null);
      setMessage(`${addon.label} is on. Your card was charged.`);
      router.refresh();
    });
  const remove = () =>
    run(async () => {
      try {
        await removeAddOn();
        setMessage(`${addon.label} is off. The unused days come off your next plan payment.`);
        router.refresh();
      } finally {
        setRemoving(false);
      }
    });

  const price = addon.pricing;
  const each = price ? `${formatMinor(price.renewalMinor, price.currency)} a ${price.interval}` : null;
  const code = addon.availability.code;
  const preview = offer?.preview;

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface px-5 py-5 sm:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="max-w-xl">
          <h3 className="text-sm font-medium text-foreground">{addon.label}</h3>
          <p className="mt-1 text-sm leading-6 text-muted">
            Emails you 3 days and 1 day before a dispute&apos;s deadline, and shows how often you win and for what reasons. Replying to
            disputes is free on every plan.
          </p>
          <p className="mt-2 text-sm text-foreground">
            {addon.includedInPlan ? "Part of your plan." : code === "not_on_sale" || !each ? sanitizePublicCopy(addon.availability.message) : `${addon.purchased ? "On. " : ""}${each}, plus any tax, billed with your plan.`}
          </p>
          {code === "plan_needed" ? <p className="mt-1 text-sm text-muted">{addon.availability.message}</p> : null}
        </div>
        {canEdit && code === "available" && !offer ? (
          <Button type="button" className="shrink-0" disabled={busy} onClick={() => void ask()}>
            {busy ? "Checking the price…" : "Add"}
          </Button>
        ) : null}
        {canEdit && addon.purchased ? (
          <Button type="button" variant="secondary" className="shrink-0" disabled={busy} onClick={() => setRemoving(true)}>
            Remove
          </Button>
        ) : null}
      </div>

      {offer && preview && offer.renewal ? (
        <div className="mt-5 max-w-lg space-y-3 border-t border-border pt-5 text-sm leading-6">
          <p className="text-foreground">
            Your card is charged{" "}
            <span className="font-medium tabular-nums">{formatMinor(Math.max(0, preview.amountDueMinor), preview.currency)}</span> now
            {preview.taxMinor ? `, including ${formatMinor(preview.taxMinor, preview.currency)} tax` : ""}, for the days left until your
            plan renews.
          </p>
          <p className="text-muted">
            After that it is {formatMinor(offer.renewal.amountMinor, offer.renewal.currency)} a {offer.renewal.interval}, plus any tax
            {offer.renewal.at ? (
              <>
                , from <LocalDate value={offer.renewal.at} short />
              </>
            ) : null}
            . You can remove it at any time.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={() => void buy()}>
              {busy ? "Buying…" : "Buy"}
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setOffer(null)}>
              Back
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-3 text-sm text-error-text">{error}</p> : null}
      {message ? <p role="status" className="mt-3 text-sm text-foreground">{message}</p> : null}

      <ConfirmDialog
        open={removing}
        title={`Remove ${addon.label}?`}
        description="Reminders stop and win rates are hidden at once. The days you paid for and did not use come off your next plan payment."
        confirmLabel="Remove"
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(false)}
      />
    </section>
  );
}
