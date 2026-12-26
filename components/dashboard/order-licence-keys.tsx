"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { markOwedKeysSent, resellLicenceKey } from "@/lib/api/delivery";
import type { OrderDetail, OrderLicenceKey } from "@/lib/api/orders";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";

const keysOf = (n: number) => `${n} licence ${n === 1 ? "key" : "keys"}`;

/** What the order was given, what was taken back, and what it is still owed (D97). */
export function OrderLicenceKeys({ order, canEdit }: { order: OrderDetail; canEdit: boolean }) {
  const router = useRouter();
  const [selling, setSelling] = useState<OrderLicenceKey | null>(null);
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owed = order.licenceKeysOwed.reduce((n, o) => n + o.units, 0);

  async function run(what: () => Promise<{ ok: boolean }>, failed: string) {
    setBusy(true);
    setError(null);
    try {
      if (!(await what()).ok) setError(failed);
      else router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, failed));
    } finally {
      setBusy(false);
      setSelling(null);
      setMarking(false);
    }
  }

  return (
    <div className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
      {owed > 0 ? (
        <div className="space-y-3 rounded-[var(--radius-control)] bg-warning-bg px-3 py-3 text-sm leading-6 text-warning-text">
          <p>
            This order is still owed {keysOf(owed)}. Add keys to{" "}
            {order.licenceKeysOwed.map((o, i) => (
              <span key={`${o.orderLineId}-${o.productId}-${i}`}>
                {i > 0 ? ", " : ""}
                <Link className="underline" href={`/dashboard/products/${o.productId}`}>
                  {o.productName}
                </Link>
              </span>
            ))}{" "}
            and Markii gives them to waiting orders first, oldest order first.{" "}
            {order.email
              ? "The customer gets theirs by email."
              : "This order has no email address, so you will need to pass them on yourself."}
          </p>
          {canEdit ? (
            <Button variant="secondary" disabled={busy} onClick={() => setMarking(true)}>
              I sent them myself
            </Button>
          ) : null}
        </div>
      ) : null}

      {order.licenceKeys.length > 0 ? (
        <ul className="space-y-2 text-sm">
          {order.licenceKeys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2">
              <code className="font-mono break-all text-foreground">{k.key}</code>
              {k.revokedAt ? (
                <span className="flex items-center gap-2">
                  <Badge variant="error">Taken back</Badge>
                  {canEdit ? (
                    <Button variant="secondary" disabled={busy} onClick={() => setSelling(k)}>
                      Sell again
                    </Button>
                  ) : null}
                </span>
              ) : (
                <Badge variant="success">With the customer</Badge>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {order.licenceKeys.some((k) => k.revokedAt) ? (
        <p className="text-xs leading-5 text-muted">
          The customer has seen a key that was taken back, and Markii cannot switch it off. Do that in your own
          software. It is not sold to anyone else unless you choose Sell again.
        </p>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}

      <ConfirmDialog
        open={selling !== null}
        title="Sell this key again?"
        description="The next buyer gets it, or an order that is waiting for one. Switch it off for this customer in your own software first, or two people will have it."
        confirmLabel="Sell again"
        busy={busy}
        onClose={() => setSelling(null)}
        onConfirm={() => void run(() => resellLicenceKey({ licenceKeyId: selling!.id }), "The key could not be put back on sale.")}
      />
      <ConfirmDialog
        open={marking}
        title="Already sent these keys?"
        description={`Markii will not give this order the ${keysOf(owed)} it is owed. The customer gets no email.`}
        confirmLabel="Mark as sent"
        busy={busy}
        onClose={() => setMarking(false)}
        onConfirm={() => void run(() => markOwedKeysSent({ orderId: order.id }), "The keys could not be marked as sent.")}
      />
    </div>
  );
}
