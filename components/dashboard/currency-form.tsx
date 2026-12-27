"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ACCOUNT_HOLD_COPY, updateOrg } from "@/lib/api/org";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ACCOUNT_CURRENCIES } from "@/lib/currencies";
import { Button } from "@/components/ui/button";
import { FieldError, Label, Select } from "@/components/ui/field";

/**
 * The account's currency (D135): what a product added in the dashboard is priced
 * in. It converts nothing, and the sales threshold is in US dollars whatever it
 * is (D134). Open while a bill is unpaid, like the rest of the profile.
 */
export function CurrencyForm({ currentCurrency, held }: { currentCurrency: string; held: boolean }) {
  const router = useRouter();
  const [saved, setSaved] = useState(currentCurrency.toUpperCase());
  const [currency, setCurrency] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  /** One set through the API may not be offered here, and is still what the account uses. */
  const listed = ACCOUNT_CURRENCIES.some((c) => c.code === saved);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const org = await updateOrg({ currency });
      setSaved(org.currency);
      setCurrency(org.currency);
      setDone(true);
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "The currency could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="currency"
      className="scroll-mt-24 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]"
    >
      <h2 className="text-base font-medium text-foreground">Currency</h2>
      <p className="mt-1 text-sm leading-6 text-muted">
        The currency new products are priced in, for all your stores. Products
        you already have keep their currency and price. Your plan&apos;s sales
        threshold stays in US dollars.
      </p>

      <form className="mt-4 max-w-md" onSubmit={(e) => void onSubmit(e)}>
        <Label htmlFor="org-currency">Currency for new products</Label>
        <Select
          id="org-currency"
          value={currency}
          disabled={busy || held}
          onChange={(e) => {
            setCurrency(e.target.value);
            setDone(false);
            setError(null);
          }}
        >
          {listed ? null : <option value={saved}>{saved}</option>}
          {ACCOUNT_CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </Select>
        {currency !== saved ? (
          <p className="mt-1.5 text-sm leading-6 text-muted">
            If a store sells in both {saved} and {currency}, customers pay for
            each in a separate order. Delivery rates and fixed discounts work in
            one currency, so add them for {currency} too.
          </p>
        ) : null}
        <FieldError>{error}</FieldError>
        {held ? <p className="mt-1.5 text-sm text-muted">{ACCOUNT_HOLD_COPY}</p> : null}
        {done ? (
          <p role="status" className="mt-1.5 text-sm text-success-text">
            Saved. New products are priced in {saved}.
          </p>
        ) : null}
        <div className="mt-3">
          <Button type="submit" disabled={busy || held || currency === saved}>
            {busy ? "Saving…" : "Update currency"}
          </Button>
        </div>
      </form>
    </section>
  );
}
