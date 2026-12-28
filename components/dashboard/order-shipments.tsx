"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cancelShipment, updateShipment, type OrderDetail, type OrderFulfillment } from "@/lib/api/orders";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";
import { LocalDateTime } from "@/components/ui/local-date";

const STATUS = {
  pending: { label: "Not sent", variant: "warning" },
  shipped: { label: "Shipped", variant: "info" },
  delivered: { label: "Delivered", variant: "success" },
  cancelled: { label: "Cancelled", variant: "error" },
} as const;

/** Every shipment on the order, each of which can be corrected or cancelled (D98). */
export function OrderShipments({ order, canEdit }: { order: OrderDetail; canEdit: boolean }) {
  return (
    <div className="space-y-3">
      {order.fulfillments.map((f) => (
        <Shipment key={f.id} shipment={f} order={order} canEdit={canEdit} />
      ))}
    </div>
  );
}

function Shipment({ shipment: f, order, canEdit }: { shipment: OrderFulfillment; order: OrderDetail; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = STATUS[f.status];

  async function run(what: () => Promise<{ ok: boolean }>, failed: string) {
    setBusy(true);
    setError(null);
    try {
      if (!(await what()).ok) setError(failed);
      else {
        setEditing(false);
        router.refresh();
      }
    } catch (err) {
      setError(publicErrorMessage(err, failed));
    } finally {
      setBusy(false);
      setCancelling(false);
    }
  }

  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Badge variant={status.variant}>{status.label}</Badge>
        <span className="text-xs text-muted"><LocalDateTime value={f.createdAt} short /></span>
      </div>
      <ul className="mt-2 text-sm text-foreground">
        {f.lines.map((l) => {
          const line = order.lines.find((o) => o.id === l.orderLineId);
          return (
            <li key={l.id}>
              {l.quantity} × {line?.title ?? "Item"}
              {line?.variantTitle ? ` (${line.variantTitle})` : ""}
            </li>
          );
        })}
      </ul>

      {editing ? (
        <ShipmentForm
          shipment={f}
          hasEmail={Boolean(order.email)}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={(changes) =>
            void run(() => updateShipment({ fulfillmentId: f.id, ...changes }), "The shipment could not be changed.")
          }
        />
      ) : (
        <>
          <dl className="mt-2 space-y-1 text-sm">
            <Row label="Carrier">{f.carrier ?? "—"}</Row>
            <Row label="Tracking">
              {f.trackingUrl ? (
                <a href={f.trackingUrl} rel="noreferrer noopener" target="_blank" className="break-all text-brand hover:underline">
                  {f.trackingNumber ?? f.trackingUrl}
                </a>
              ) : (
                (f.trackingNumber ?? "—")
              )}
            </Row>
            {/* False is a real state, not a failure — say which it is. */}
            <Row label="Customer notified">{f.notifiedCustomer ? "Yes" : "No"}</Row>
          </dl>
          {f.note ? <p className="mt-2 text-sm text-muted">{f.note}</p> : null}
          {f.trackingNumber && !f.trackingVerified ? (
            <p className="mt-2 text-xs text-muted">
              Entered by you. Markii does no carrier integration, so this tracking number is not verified with{" "}
              {f.carrier ?? "the carrier"}.
            </p>
          ) : null}
          {canEdit && f.status !== "cancelled" ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => setEditing(true)}>
                Edit
              </Button>
              {order.cancelledAt == null ? (
                <Button variant="secondary" disabled={busy} onClick={() => setCancelling(true)}>
                  Cancel shipment
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {error ? <FieldError>{error}</FieldError> : null}

      <ConfirmDialog
        open={cancelling}
        title="Cancel this shipment?"
        description="Use this when it was entered by mistake or never went out. Its items go back to waiting to be shipped. Stock and money do not change, and the customer is not emailed."
        confirmLabel="Yes, cancel it"
        danger
        busy={busy}
        onClose={() => setCancelling(false)}
        onConfirm={() => void run(() => cancelShipment({ fulfillmentId: f.id }), "The shipment could not be cancelled.")}
      />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

function ShipmentForm({
  shipment: f,
  hasEmail,
  busy,
  onSave,
  onCancel,
}: {
  shipment: OrderFulfillment;
  hasEmail: boolean;
  busy: boolean;
  onSave: (changes: Omit<Parameters<typeof updateShipment>[0], "fulfillmentId">) => void;
  onCancel: () => void;
}) {
  const [status, setStatus] = useState<"shipped" | "delivered">(f.status === "delivered" ? "delivered" : "shipped");
  const [carrier, setCarrier] = useState(f.carrier ?? "");
  const [trackingNumber, setTrackingNumber] = useState(f.trackingNumber ?? "");
  const [trackingUrl, setTrackingUrl] = useState(f.trackingUrl ?? "");
  const [note, setNote] = useState(f.note ?? "");
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const field = (name: string) => `shipment-${f.id}-${name}`;

  return (
    <form
      className="mt-3 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const text = (v: string) => v.trim() || null;
        onSave({
          status,
          carrier: text(carrier),
          trackingNumber: text(trackingNumber),
          trackingUrl: text(trackingUrl),
          note: text(note),
          notifyCustomer,
        });
      }}
    >
      <div>
        <Label htmlFor={field("status")}>Status</Label>
        <Select id={field("status")} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="shipped">Shipped</option>
          <option value="delivered">Delivered</option>
        </Select>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={field("tracking")}>Tracking number</Label>
          <Input id={field("tracking")} maxLength={200} value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} />
        </div>
        <div>
          <Label htmlFor={field("carrier")}>Carrier</Label>
          <Input id={field("carrier")} maxLength={120} value={carrier} onChange={(e) => setCarrier(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor={field("url")}>Tracking link</Label>
        <Input id={field("url")} type="url" placeholder="https://…" value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} />
      </div>
      <div>
        <Label htmlFor={field("note")}>Note, only seen by your team</Label>
        <Textarea id={field("note")} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {hasEmail ? (
        <Toggle
          label="Email the customer"
          description="Sends them these delivery details, to use instead of any sent before."
          checked={notifyCustomer}
          onChange={setNotifyCustomer}
          disabled={busy}
        />
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Close
        </Button>
      </div>
    </form>
  );
}
