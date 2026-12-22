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
import { ApiClientError } from "@/lib/api/types";
import { describeRequirements } from "@/lib/payments/requirements";
import { Button, ButtonLink } from "@/components/ui/button";
import { FieldError, Input, Label } from "@/components/ui/field";

const ManagedStripeScreens = dynamic(() => import("./managed-stripe-screens"), { ssr: false });

export function StripeRequirements({ codes }: { codes?: string[] }) {
  if (!codes?.length) return null;
  return (
    <div className="mt-2 text-sm leading-6 text-warning-text">
      <p>Stripe still needs:</p>
      <ul className="list-disc pl-5">
        {describeRequirements(codes).map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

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
  canEdit,
  canOpenAccount,
}: {
  stripe: RailStatus;
  onChange: (next: StripeRail) => void;
  canEdit: boolean;
  canOpenAccount: boolean;
}) {
  const managed = stripe.managed ?? null;
  const ownAccountInUse = stripe.status === "connected" && !managed?.active;
  const [country, setCountry] = useState(managed?.country ?? "");
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState<"onboard" | "manage" | null>(null);
  const [verificationDue, setVerificationDue] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<StripeRail>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
      setVerificationDue(null);
      return true;
    } catch (err) {
      // An attempted switch rechecks Stripe. Its answer supersedes the page snapshot.
      if (err instanceof ApiClientError && err.status === 409) {
        const due = (err.details as { requirementsDue?: unknown } | null)?.requirementsDue;
        if (Array.isArray(due)) setVerificationDue(due.filter((code) => typeof code === "string"));
      }
      setError(publicErrorMessage(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const code = country.trim().toUpperCase();
  const ready = managed?.chargesEnabled && verificationDue === null;
  if (!managed && !canEdit) return null;

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Markii Payments</h3>
        {!managed ? (
          <p className="mt-1 text-sm leading-6 text-muted">
            No Stripe account? Markii opens one for you, and you manage it here. Stripe pays you
            directly and charges its standard fee. Markii&rsquo;s own fee starts only above your
            plan&rsquo;s sales threshold and comes out of each payout, the same as with your own Stripe
            account.
          </p>
        ) : null}
      </div>

      {!managed ? (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => openManagedAccount(code), "Could not set up Markii Payments."))
              setScreen("onboard");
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
            {ready
              ? managed.active
                ? "In use. New card payments go to this account."
                : "Ready, but not in use. New card payments do not go to this account."
              : "Not ready yet. Stripe needs to verify your details before it can take payments."}
          </p>
          <StripeRequirements codes={verificationDue ?? managed.requirementsDue} />
          {ready && !managed.payoutsEnabled ? (
            <p className="text-sm text-warning-text">
              Stripe is not paying out to your bank yet. Open your account to see what it needs.
            </p>
          ) : null}
          {!canEdit && canOpenAccount ? (
            <p className="text-sm text-muted">
              You can still manage payouts, disputes and bank details here.
            </p>
          ) : null}
          {canOpenAccount ? (
            <div className="flex flex-wrap gap-2">
              {!ready && screen !== "onboard" ? (
                <Button variant="secondary" disabled={busy} onClick={() => setScreen("onboard")}>
                  Finish verification
                </Button>
              ) : null}
              {screen !== "manage" ? (
                <Button variant="secondary" disabled={busy} onClick={() => setScreen("manage")}>
                  Manage account
                </Button>
              ) : null}
              {screen ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setScreen(null);
                    setError(null);
                  }}
                >
                  Close Stripe
                </Button>
              ) : null}
              {canEdit && ready && !managed.active ? (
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
          ) : null}
          {canEdit && ready && ownAccountInUse ? (
            <p className="text-xs leading-5 text-muted">
              After switching, earlier orders are still refunded and existing memberships still
              renew on your own Stripe account, so keep it connected to Markii.
            </p>
          ) : null}
          {canOpenAccount && screen ? (
            <ManagedStripeScreens
              key={screen}
              onboarding={screen === "onboard"}
              onExit={() => {
                setScreen(null);
                if (!canEdit) return;
                // Re-reads Stripe, so the screen does not wait for a webhook.
                void run(
                  () => openManagedAccount(managed.country ?? code),
                  "Could not refresh verification. Reload to see the latest status.",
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
