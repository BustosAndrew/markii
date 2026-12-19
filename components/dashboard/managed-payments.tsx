"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import {
  openManagedAccount,
  switchToManagedAccount,
  type RailStatus,
  type StripeRail,
} from "@/lib/api/payments";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Button, ButtonLink } from "@/components/ui/button";
import { FieldError, Input, Label } from "@/components/ui/field";

const ManagedStripeScreens = dynamic(() => import("./managed-stripe-screens"), { ssr: false });

/**
 * Markii Payments (D56): the Stripe account Markii opens for a merchant who does
 * not want to bring their own.
 *
 * Shown whenever that account exists, even unused, because the merchant's
 * balance may be in it.
 */
export function ManagedPayments({
  stripe,
  onChange,
}: {
  stripe: RailStatus;
  onChange: (next: StripeRail) => void;
}) {
  const managed = stripe.managed ?? null;
  const ownAccountInUse = stripe.status === "connected" && !managed?.active;
  const [country, setCountry] = useState(managed?.country ?? "");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<StripeRail>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
      return true;
    } catch (err) {
      setError(publicErrorMessage(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const code = country.trim().toUpperCase();

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Markii Payments</h3>
        <p className="mt-1 text-sm leading-6 text-muted">
          No Stripe account? Markii opens one for you, and you manage it here. Stripe pays you
          directly and charges its standard fee. Markii&rsquo;s own fee starts only above your
          plan&rsquo;s sales threshold, the same as with your own Stripe account.
        </p>
      </div>

      {!managed ? (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => openManagedAccount(code), "Could not set up Markii Payments.")) setOpen(true);
          }}
        >
          <div>
            <Label htmlFor="managed-country">Business country (two letters, like US)</Label>
            <Input
              id="managed-country"
              autoComplete="country"
              maxLength={2}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              required
            />
          </div>
          <Button type="submit" disabled={busy || !/^[A-Z]{2}$/.test(code)}>
            Set up Markii Payments
          </Button>
        </form>
      ) : (
        <>
          <p className="text-sm text-muted">
            {managed.chargesEnabled
              ? managed.active
                ? "In use. New card payments go to this account."
                : "Ready, but not in use. New card payments do not go to this account."
              : "Not ready yet. Stripe needs to verify your details before it can take payments."}
          </p>
          {managed.chargesEnabled && !managed.payoutsEnabled ? (
            <p className="text-sm text-warning-text">
              Stripe is not paying out to your bank yet. Open your account to see what it needs.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {!open ? (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(true)}>
                {managed.chargesEnabled ? "Manage account" : "Finish verification"}
              </Button>
            ) : null}
            {managed.chargesEnabled && !managed.active ? (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void run(switchToManagedAccount, "Could not switch accounts.")}
              >
                {ownAccountInUse ? "Switch to Markii Payments" : "Use Markii Payments"}
              </Button>
            ) : null}
            <ButtonLink
              href="https://connect.stripe.com/express_login"
              target="_blank"
              rel="noopener noreferrer"
              variant="ghost"
            >
              Open on Stripe
            </ButtonLink>
          </div>
          {managed.chargesEnabled && ownAccountInUse ? (
            <p className="text-xs leading-5 text-muted">
              After switching, earlier orders are still refunded and existing memberships still renew
              on your own Stripe account, so keep it connected to Markii.
            </p>
          ) : null}
          {open ? (
            <ManagedStripeScreens
              key={managed.chargesEnabled ? "manage" : "onboard"}
              onboarding={!managed.chargesEnabled}
              onExit={() => {
                setOpen(false);
                // Re-reads Stripe, so the screen does not wait for a webhook.
                void run(
                  () => openManagedAccount(managed.country ?? code),
                  "Your details were sent to Stripe. Reload to see the latest status.",
                );
              }}
            />
          ) : null}
        </>
      )}
      <FieldError>{error}</FieldError>
    </div>
  );
}
