"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ACCOUNT_HOLD_COPY, updateOrg } from "@/lib/api/org";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label } from "@/components/ui/field";

/**
 * The one address Markii writes to about this organization (§16): new orders,
 * the end of the free month, failed payments. Not anyone's sign-in address,
 * and not the postal billing address. Open while a bill is unpaid; the server
 * refuses it only during a suspension.
 */
export function BillingEmailForm({ currentEmail, suspended }: { currentEmail: string; suspended: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState(currentEmail);
  const [savedEmail, setSavedEmail] = useState(currentEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const org = await updateOrg({ billingEmail: email.trim() });
      setEmail(org.billingEmail);
      setSavedEmail(org.billingEmail);
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "The billing email could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="billing-email"
      className="grid scroll-mt-24 gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-10"
    >
      <div>
        <h2 className="text-base font-semibold text-foreground">Billing email</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Where Markii emails you about new orders, your free month and failed
          payments, for all your stores. Changing it does not change how anyone
          signs in.
        </p>
      </div>

      <form className="min-w-0" onSubmit={(e) => void onSubmit(e)}>
        <Label htmlFor="billing-email-input">Email</Label>
        <Input
          id="billing-email-input"
          type="email"
          autoComplete="email"
          maxLength={255}
          required
          value={email}
          disabled={busy || suspended}
          onChange={(e) => {
            setEmail(e.target.value);
            setSaved(false);
          }}
        />
        <FieldError>{error}</FieldError>
        {suspended ? <p className="mt-1.5 text-sm text-muted">{ACCOUNT_HOLD_COPY}</p> : null}
        {saved ? (
          <p role="status" className="mt-1.5 text-sm text-success-text">
            Saved. Emails now go to {savedEmail}.
          </p>
        ) : null}
        <div className="mt-3">
          <Button type="submit" variant="secondary" disabled={busy || suspended || email.trim() === "" || email.trim() === savedEmail}>
            {busy ? "Saving…" : "Update billing email"}
          </Button>
        </div>
      </form>
    </section>
  );
}
