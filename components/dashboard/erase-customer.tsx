"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  deleteCustomer,
  eraseCustomerByOrder,
  previewCustomerDeletion,
  previewCustomerErasure,
  type Customer,
  type CustomerErasure,
} from "@/lib/api/commerce";
import { removalError } from "@/lib/api/memberships";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";

type Outcome = { ok: boolean; dryRun: boolean; result?: CustomerErasure };
type Review = Pick<CustomerErasure, "renewalsEnded" | "orders"> & {
  hasRecord: boolean;
  /** Why the details on past orders have to stay for now. Null when they can go. */
  mustKeep: string | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function DeleteCustomer({ customer }: { customer: Pick<Customer, "id" | "email"> }) {
  const router = useRouter();
  return (
    <EraseDialog
      action="Delete customer"
      title="Delete this customer?"
      email={customer.email}
      preview={async (keep) => {
        const { result, ...rest } = await previewCustomerDeletion(customer.id, keep);
        return { ...rest, result: result?.id === customer.id ? { ...result, customerId: result.id } : undefined };
      }}
      erase={async (keep) => {
        const { result, ...rest } = await deleteCustomer(customer.id, keep);
        return { ...rest, result: result?.deleted && result.id === customer.id ? { ...result, customerId: result.id } : undefined };
      }}
      onDone={() => router.replace("/dashboard/customers")}
    />
  );
}

/** The way in for a guest, who has no customer page (D100). */
export function EraseOrderCustomer({ order }: { order: { id: number; email: string | null } }) {
  return (
    <EraseDialog
      action="Erase this customer’s details"
      title="Erase this customer’s details?"
      email={order.email}
      preview={(keep) => previewCustomerErasure(order.id, keep)}
      erase={(keep) => eraseCustomerByOrder(order.id, keep)}
    />
  );
}

function EraseDialog({
  action,
  title,
  email,
  preview,
  erase,
  onDone,
}: {
  action: string;
  title: string;
  email: string | null;
  preview: (keepOrderDetails: boolean) => Promise<Outcome>;
  erase: (keepOrderDetails: boolean) => Promise<Outcome>;
  onDone?: () => void;
}) {
  const router = useRouter();
  const [review, setReview] = useState<Review | null>(null);
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function look(keepDetails: boolean, mustKeep: string | null) {
    const { ok, dryRun, result } = await preview(keepDetails);
    if (!ok || !dryRun || !result || !Number.isInteger(result.renewalsEnded) || !Number.isInteger(result.orders)) {
      throw new Error("Missing preview");
    }
    setKeep(keepDetails);
    setReview({ renewalsEnded: result.renewalsEnded, orders: result.orders, hasRecord: result.customerId !== null, mustKeep });
  }

  async function open() {
    setBusy(true);
    setError(null);
    try {
      try {
        await look(false, null);
      } catch (err) {
        const reason = err instanceof ApiClientError && (err.details as { reason?: string } | null)?.reason;
        if (reason !== "details_still_needed") throw err;
        // The rest can still go. The dialog says why the orders cannot, and does not offer it.
        await look(true, (err as ApiClientError).message);
      }
    } catch (err) {
      setError(removalError(err, "Could not check what would be removed. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    try {
      const { ok, dryRun, result } = await erase(keep);
      if (!ok || dryRun || !result) throw new Error("Missing confirmation");
      onDone?.();
    } catch (err) {
      setError(removalError(err, "Could not confirm this. Reload the page to check what was removed."));
    } finally {
      setReview(null);
      setBusy(false);
      router.refresh();
    }
  }

  const who = email ?? "this customer";
  return (
    <section className="border-t border-border pt-4 wrap-anywhere">
      <Button variant="ghost" className="text-error-text" disabled={busy} onClick={open}>
        {busy && review === null ? "Checking…" : action}
      </Button>
      <FieldError>{error}</FieldError>
      <ConfirmDialog
        open={review !== null}
        title={title}
        description={
          review?.hasRecord === false
            ? `This removes ${who} from this store’s carts, checkouts and email log.`
            : `This deletes the record, addresses and memberships for ${who} from this store, and removes them from its carts, checkouts and email log.`
        }
        confirmLabel={action}
        danger
        busy={busy}
        onClose={() => setReview(null)}
        onConfirm={confirm}
      >
        {review ? (
          <div className="mt-3 space-y-3 text-sm leading-6 text-muted">
            {review.renewalsEnded > 0 ? (
              <p>
                {plural(review.renewalsEnded, "membership subscription", "membership subscriptions")} will be cancelled at
                Stripe right away. Past payments are not refunded.
              </p>
            ) : null}
            {review.orders > 0 ? (
              <>
                <p>
                  {keep
                    ? `${plural(review.orders, "past order keeps", "past orders keep")} the customer’s email, name, phone and address.`
                    : `The email, name, phone and address also come off ${plural(review.orders, "past order", "past orders")}. The items, amounts, dates, country and state stay. You can still refund, but the customer will not get an email about it.`}
                </p>
                {review.mustKeep ? (
                  <p className="text-foreground">{stillNeeded(review.mustKeep)}</p>
                ) : (
                  <label className="flex items-start gap-2 text-foreground">
                    <input
                      type="checkbox"
                      className="mt-1.5"
                      checked={keep}
                      disabled={busy}
                      onChange={(e) => setKeep(e.target.checked)}
                    />
                    <span>
                      Keep the details on past orders
                      <span className="block text-muted">Some countries require them on sales records for years.</span>
                    </span>
                  </label>
                )}
              </>
            ) : null}
            <p>
              This cannot be undone. Notes you wrote yourself, messages from your contact forms, and what Stripe holds are
              not removed.
            </p>
          </div>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}

/** The refusal, reworded for a dialog that is about to remove the rest. */
const stillNeeded = (refusal: string) =>
  `${refusal.replace(", so nothing was removed", "")} To remove those too, cancel, finish the orders first and come back.`;
