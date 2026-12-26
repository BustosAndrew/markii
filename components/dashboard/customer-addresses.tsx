"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { addressLines } from "@/lib/address";
import { addCustomerAddress, deleteCustomerAddress, updateCustomerAddress, type CustomerAddress, type CustomerRecord } from "@/lib/api/commerce";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { AddressFields, addressDraft, type AddressDraft } from "@/components/dashboard/address-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";

/** A customer's saved addresses, and adding, correcting or removing one (§18.3). */
export function CustomerAddresses({ customer, canEdit }: { customer: Pick<CustomerRecord, "id" | "email" | "addresses">; canEdit: boolean }) {
  const router = useRouter();
  /** The address being edited, or `"new"`. */
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [removing, setRemoving] = useState<CustomerAddress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<{ ok: boolean }>, failed: string) {
    setBusy(true);
    setError(null);
    try {
      if (!(await work()).ok) throw new Error();
      setEditing(null);
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, failed));
    } finally {
      setBusy(false);
    }
  }
  const open = (which: number | "new" | null) => {
    setError(null);
    setEditing(which);
  };
  const save = (addressId: number | null) => (draft: AddressDraft, isDefault: boolean) =>
    void run(
      () =>
        addressId === null
          ? addCustomerAddress({ customerId: customer.id, ...draft, isDefault })
          : updateCustomerAddress({ customerId: customer.id, addressId, ...draft, isDefault }),
      "The address could not be saved.",
    );

  if (customer.addresses.length === 0 && !canEdit) return null;
  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-foreground">Addresses</h2>
          <p className="mt-1 text-sm text-muted">For your records. Past orders keep the address they were sent to.</p>
        </div>
        {canEdit && editing !== "new" ? (
          <Button variant="secondary" disabled={busy} onClick={() => open("new")}>
            Add address
          </Button>
        ) : null}
      </div>
      {error && editing === null ? <FieldError>{error}</FieldError> : null}
      {customer.addresses.length === 0 && editing === null ? <p className="mt-3 text-sm text-muted">No saved addresses.</p> : null}
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {editing === "new" ? (
          <li className="rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm">
            <AddressForm busy={busy} error={error} onSave={save(null)} onClose={() => open(null)} />
          </li>
        ) : null}
        {customer.addresses.map((a) => {
          const lines = addressLines(a);
          return (
            <li key={a.id} className="rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm">
              {editing === a.id ? (
                <AddressForm address={a} busy={busy} error={error} onSave={save(a.id)} onClose={() => open(null)} />
              ) : (
                <>
                  {a.isDefault ? <Badge variant="neutral">Default</Badge> : null}
                  {(a.name ? lines : [customer.email, ...lines]).map((line, i) => (
                    <p key={i} className={i === 0 ? "mt-2 break-words text-foreground" : "break-words text-muted"}>
                      {line}
                    </p>
                  ))}
                  {canEdit ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button variant="secondary" disabled={busy} aria-label={`Edit ${a.line1}`} onClick={() => open(a.id)}>
                        Edit
                      </Button>
                      <Button variant="secondary" disabled={busy} aria-label={`Remove ${a.line1}`} onClick={() => setRemoving(a)}>
                        Remove
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={removing !== null}
        danger
        busy={busy}
        title="Remove this address?"
        description={`${removing ? addressLines({ ...removing, phone: null }).join(", ") : ""}. It cannot be brought back. Past orders keep the address they were sent to.`}
        confirmLabel="Remove address"
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target) {
            void run(() => deleteCustomerAddress({ customerId: customer.id, addressId: target.id }), "The address could not be removed.");
          }
        }}
      />
    </section>
  );
}

function AddressForm({
  address,
  busy,
  error,
  onSave,
  onClose,
}: {
  address?: CustomerAddress;
  busy: boolean;
  error: string | null;
  onSave: (draft: AddressDraft, isDefault: boolean) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => addressDraft(address));
  const [isDefault, setIsDefault] = useState(address?.isDefault ?? false);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft, isDefault);
      }}
    >
      <AddressFields idPrefix={`address-${address?.id ?? "new"}`} draft={draft} disabled={busy} onChange={setDraft} />
      <Toggle id={`address-${address?.id ?? "new"}-default`} label="Default address" checked={isDefault} disabled={busy} onChange={setIsDefault} />
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </div>
    </form>
  );
}
