"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { countries, needsPostalCode, regionsOf } from "@/lib/address";
import { updateOrderContact, type OrderContactUpdate, type OrderDetail } from "@/lib/api/orders";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";

/**
 * Correcting where an order goes: its email address and its delivery address
 * (D103). Two forms over one action, each beside what it corrects.
 */

type Correctable = Pick<OrderDetail, "id" | "email" | "customerId" | "shippingAddress" | "cancelledAt" | "downloads" | "licenceKeys">;

function useCorrection(orderId: number) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(changes: Omit<OrderContactUpdate, "orderId">) {
    setBusy(true);
    setError(null);
    try {
      const { ok } = await updateOrderContact({ orderId, ...changes });
      if (!ok) throw new Error();
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "The order could not be changed."));
    } finally {
      setBusy(false);
    }
  }
  return { open, setOpen, busy, error, save };
}

export function EditOrderEmail({ order }: { order: Correctable }) {
  const { open, setOpen, busy, error, save } = useCorrection(order.id);
  const [email, setEmail] = useState("");
  const [sendReceipt, setSendReceipt] = useState(true);
  const canSend = order.cancelledAt == null;
  const delivers = order.downloads.length > 0 || order.licenceKeys.length > 0;

  if (!open) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setEmail(order.email ?? "");
          setSendReceipt(true);
          setOpen(true);
        }}
      >
        {order.email ? "Change email" : "Add an email"}
      </Button>
    );
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save({ email: email.trim(), sendReceipt: canSend && sendReceipt });
      }}
    >
      <div>
        <Label htmlFor="order-email">Email for this order</Label>
        <Input
          id="order-email"
          type="email"
          required
          maxLength={255}
          value={email}
          disabled={busy}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      {canSend ? (
        <Toggle
          id="order-email-receipt"
          label="Send the receipt again"
          description={delivers ? "With the download links and licence keys." : undefined}
          checked={sendReceipt}
          disabled={busy}
          onChange={setSendReceipt}
        />
      ) : null}
      <p className="text-sm text-muted">
        {order.customerId !== null
          ? "Only this order changes. The customer’s account keeps its own email."
          : "A membership bought with this order moves too. If it cannot, the timeline says why."}
        {delivers ? " Download links already sent to the old address keep working." : ""}
      </p>
      <Submit busy={busy} error={error} onCancel={() => setOpen(false)} />
    </form>
  );
}

type Draft = Record<"name" | "line1" | "line2" | "city" | "province" | "postalCode" | "country" | "phone", string>;

/** Whether a new address would still reach a parcel. The server decides the same way. */
export function canChangeAddress(order: Pick<OrderDetail, "status" | "cancelledAt" | "customerErased" | "lines">): boolean {
  return (
    order.status === "success" &&
    order.cancelledAt == null &&
    !order.customerErased &&
    order.lines.some((l) => l.quantityUnfulfilled > 0)
  );
}

export function EditOrderAddress({ order }: { order: Correctable }) {
  const { open, setOpen, busy, error, save } = useCorrection(order.id);
  const places = useMemo(() => countries("en"), []);
  const [draft, setDraft] = useState<Draft | null>(null);

  if (!open || !draft) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          const a = order.shippingAddress;
          setDraft({
            name: a?.name ?? "",
            line1: a?.line1 ?? "",
            line2: a?.line2 ?? "",
            city: a?.city ?? "",
            province: a?.province ?? "",
            postalCode: a?.postalCode ?? "",
            country: a?.country || "US",
            phone: a?.phone ?? "",
          });
          setOpen(true);
        }}
      >
        {order.shippingAddress ? "Change address" : "Add an address"}
      </Button>
    );
  }

  const regions = regionsOf(draft.country);
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const text = (key: keyof Draft, label: string, max: number, required = false) => (
    <div>
      <Label htmlFor={`order-address-${key}`}>{label}</Label>
      <Input
        id={`order-address-${key}`}
        type={key === "phone" ? "tel" : "text"}
        required={required}
        maxLength={max}
        value={draft[key]}
        disabled={busy}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </div>
  );

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save({ shippingAddress: draft });
      }}
    >
      <div>
        <Label htmlFor="order-address-country">Country</Label>
        <Select
          id="order-address-country"
          value={draft.country}
          disabled={busy}
          onChange={(e) => set({ country: e.target.value, province: "", postalCode: "" })}
        >
          {places.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>
      {text("name", "Full name", 120, true)}
      {text("line1", "Address", 200, true)}
      {text("line2", "Apartment, suite (optional)", 200)}
      {text("city", "City", 120, true)}
      {regions.length > 0 ? (
        <div>
          <Label htmlFor="order-address-province">State or province</Label>
          <Select
            id="order-address-province"
            required
            value={draft.province}
            disabled={busy}
            onChange={(e) => set({ province: e.target.value })}
          >
            <option value="">Choose…</option>
            {regions.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        text("province", "State or region (optional)", 120)
      )}
      {needsPostalCode(draft.country) ? text("postalCode", "Postal code", 40, true) : null}
      {text("phone", "Phone (optional)", 40)}
      <p className="text-sm text-muted">
        The tax and delivery already charged stay the same, even if the new address would cost more or less. The customer is
        not emailed.
      </p>
      <Submit busy={busy} error={error} onCancel={() => setOpen(false)} />
    </form>
  );
}

function Submit({ busy, error, onCancel }: { busy: boolean; error: string | null; onCancel: () => void }) {
  return (
    <>
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Close
        </Button>
      </div>
    </>
  );
}
