"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AccountStanding } from "@/lib/api/billing";
import { accountClosureImpact, closeAccount, reopenAccount, type AccountClosureImpact } from "@/lib/api/org";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";
import { LocalDate } from "@/components/ui/local-date";

/**
 * Closing the whole account, or reopening a closed one (D70). Only its owner is
 * shown this. The second factor is asked for by the step-up handler every
 * request goes through.
 */
export function CloseAccount({ orgName, standing }: { orgName: string; standing: AccountStanding }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [impact, setImpact] = useState<AccountClosureImpact | "failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Said here because the page around it is redrawn from the server. */
  const [reopened, setReopened] = useState<{ planEndsAt: string | null } | null>(null);

  async function run(work: () => Promise<void>, failed: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, failed));
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <h2 className="text-base font-medium text-foreground">Close account</h2>
      {standing.state === "closed" ? (
        <>
          <p className="mt-1 text-sm leading-6 text-muted">
            This account is closed and its stores are offline. Everything in it will be deleted on{" "}
            <LocalDate value={standing.eraseAt} />. Reopen it before then and your stores come back as they were.
          </p>
          <div className="mt-3">
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => setReopened(await reopenAccount()), "The account could not be reopened. Try again.")
              }
            >
              {busy ? "Reopening…" : "Reopen account"}
            </Button>
          </div>
        </>
      ) : standing.state === "suspended" ? (
        <p className="mt-1 text-sm leading-6 text-muted">
          This account is on hold, so it can’t be closed here. Contact support.
        </p>
      ) : (
        <>
          {reopened ? (
            <p role="status" className="mt-1 text-sm leading-6 text-success-text">
              Your account is open again.
              {reopened.planEndsAt ? (
                <>
                  {" "}
                  Your plan is still set to end on <LocalDate value={reopened.planEndsAt} />. To keep it, go to Billing.
                </>
              ) : null}
            </p>
          ) : null}
          <p className="mt-1 text-sm leading-6 text-muted">
            This takes every store offline and closes {orgName} for everyone in it. You have 30 days to change your
            mind, and then everything is deleted. To take one store offline, pause it on the Websites page instead.
          </p>
          <div className="mt-3">
            <Button
              type="button"
              variant="secondary"
              className="text-error-text"
              disabled={busy}
              onClick={() => {
                setOpen(true);
                setError(null);
                setImpact(null);
                accountClosureImpact().then(setImpact, () => setImpact("failed"));
              }}
            >
              Close account…
            </Button>
          </div>
        </>
      )}
      <FieldError>{error}</FieldError>

      <ConfirmDialog
        open={open}
        title="Close this account?"
        description={`${orgName} goes offline now. After 30 days everything in it is deleted for good. We’ll email you the date.`}
        confirmLabel="Close account"
        danger
        busy={busy}
        onClose={() => setOpen(false)}
        onConfirm={() => void run(async () => void (await closeAccount()), "The account could not be closed. Try again.")}
      >
        <ClosureImpact impact={impact} />
      </ConfirmDialog>
    </section>
  );
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function ClosureImpact({ impact }: { impact: AccountClosureImpact | "failed" | null }) {
  if (impact === null) {
    return (
      <p role="status" className="mt-3 text-sm text-muted">
        Counting what this account holds…
      </p>
    );
  }
  const known = impact === "failed" ? null : impact;
  const held = known
    ? [
        known.stores > 0 && count(known.stores, "store"),
        known.products > 0 && count(known.products, "product"),
        known.orders > 0 && count(known.orders, "order"),
        known.customers > 0 && count(known.customers, "customer"),
      ].filter((line): line is string => Boolean(line))
    : [];
  return (
    <div className="mt-3 space-y-3 text-sm leading-6 text-foreground">
      {known ? (
        held.length > 0 && <p>It holds {held.join(", ")}.</p>
      ) : (
        <p className="text-warning-text">We couldn’t count what this account holds. All of it would be deleted.</p>
      )}
      <ul className="list-disc space-y-1 pl-5">
        {known && known.renewingMemberships > 0 ? (
          <li>
            {count(known.renewingMemberships, "membership")} your customers pay for will pause now, and be cancelled when
            the account is deleted.
          </li>
        ) : null}
        {known?.planEndsAt ? (
          <li>
            Your plan stops renewing and ends on <LocalDate value={known.planEndsAt} />. What you have paid is not
            refunded.
          </li>
        ) : null}
        {known?.managedPayments ? (
          <li>Check on the Payments page that your balance is paid out before the 30 days end.</li>
        ) : null}
        <li>Export your orders and stores first if you want a copy.</li>
      </ul>
    </div>
  );
}
