"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  updateCustomer,
  type Customer,
  type CustomerInput,
} from "@/lib/api/commerce";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Textarea } from "@/components/ui/field";
import { LocalDate } from "@/components/ui/local-date";

type Editable = Pick<
  Customer,
  | "id"
  | "email"
  | "firstName"
  | "lastName"
  | "phone"
  | "acceptsMarketing"
  | "marketingConsentAt"
  | "tags"
  | "note"
>;

/**
 * A shopper's details, and the form that corrects them (§18.3).
 *
 * The email is shown and not editable: it is the key a sign-in and a later order
 * find this record by, so changing it here would split one person in two.
 */
export function CustomerDetails({ customer, canEdit }: { customer: Editable; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const consent = customer.marketingConsentAt ? (
    <>
      {" "}
      on <LocalDate value={customer.marketingConsentAt} short />
    </>
  ) : null;
  const rows: [string, ReactNode][] = [
    ["Email", customer.email],
    ["Phone", customer.phone],
    ["Marketing", customer.acceptsMarketing ? <>Opted in{consent}</> : "Not opted in"],
    ["Tags", customer.tags.join(", ")],
    ["Note", customer.note],
  ];

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-base font-medium text-foreground">Details</h2>
        {editing || !canEdit ? null : (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit details
          </Button>
        )}
      </div>
      {editing && canEdit ? (
        <DetailsForm customer={customer} onClose={() => setEditing(false)} />
      ) : (
        <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted">{label}</dt>
              <dd className="whitespace-pre-wrap break-words text-foreground">{value || "—"}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function DetailsForm({ customer, onClose }: { customer: Editable; onClose: () => void }) {
  const router = useRouter();
  const [firstName, setFirstName] = useState(customer.firstName ?? "");
  const [lastName, setLastName] = useState(customer.lastName ?? "");
  const [phone, setPhone] = useState(customer.phone ?? "");
  const [tags, setTags] = useState(customer.tags.join(", "));
  const [note, setNote] = useState(customer.note ?? "");
  const [marketing, setMarketing] = useState(customer.acceptsMarketing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const next: Partial<CustomerInput> = {
      firstName: firstName.trim() || null,
      lastName: lastName.trim() || null,
      phone: phone.trim() || null,
      note: note.trim() || null,
      tags: [...new Set(tags.split(",").map((t) => t.trim()).filter(Boolean))],
      acceptsMarketing: marketing,
    };
    // Only what changed: each field sent is logged as an edit, and consent carries a date.
    const changed = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) =>
          JSON.stringify(value) !== JSON.stringify(customer[key as keyof Editable] ?? null),
      ),
    );
    if (Object.keys(changed).length === 0) return onClose();
    setBusy(true);
    setError(null);
    try {
      await updateCustomer({ customerId: customer.id, ...changed });
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "That did not work.");
      setBusy(false);
    }
  }

  return (
    <form
      className="mt-4 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-sm text-muted">
        {customer.email} — the email cannot be changed, because sign-ins and orders are matched by it.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="customer-first">First name</Label>
          <Input
            id="customer-first"
            maxLength={120}
            value={firstName}
            disabled={busy}
            onChange={(e) => setFirstName(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="customer-last">Last name</Label>
          <Input
            id="customer-last"
            maxLength={120}
            value={lastName}
            disabled={busy}
            onChange={(e) => setLastName(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="customer-phone">Phone</Label>
          <Input
            id="customer-phone"
            type="tel"
            maxLength={40}
            value={phone}
            disabled={busy}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
      </div>
      <div>
        <Label htmlFor="customer-tags">Tags, separated by commas</Label>
        <Input
          id="customer-tags"
          value={tags}
          disabled={busy}
          onChange={(e) => setTags(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="customer-note">Note (only your team sees this)</Label>
        <Textarea
          id="customer-note"
          rows={3}
          maxLength={5000}
          value={note}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-1"
          checked={marketing}
          disabled={busy}
          onChange={(e) => setMarketing(e.target.checked)}
        />
        <span>
          Agreed to marketing email
          <span className="block text-muted">
            Tick this only if they told you so. The date is recorded.
          </span>
        </span>
      </label>
      <FieldError>{error}</FieldError>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save details"}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
