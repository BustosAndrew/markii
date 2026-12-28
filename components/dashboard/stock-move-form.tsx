"use client";

import { useState } from "react";
import { moveStock, type Location, type Variant } from "@/lib/api/commerce";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";

/** Moves units of one variant between two of the store's locations (D154). Shown only when there are two. */
export function StockMoveForm({
  variants,
  locations,
  busy,
  run,
}: {
  variants: Variant[];
  locations: Location[];
  busy: string | null;
  /** The editor's own: one thing at a time, with its error shown there. */
  run: (key: string, work: () => Promise<void>) => Promise<void>;
}) {
  const main = locations.find((l) => l.isDefault) ?? locations[0];
  const [variantId, setVariantId] = useState("");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [quantity, setQuantity] = useState("");

  const variant = variants.find((v) => String(v.id) === variantId) ?? variants[0];
  const from = locations.find((l) => String(l.id) === fromId) ?? main;
  const destinations = locations.filter((l) => l.id !== from.id);
  const to = destinations.find((l) => String(l.id) === toId) ?? destinations[0];
  const level = variant?.inventoryLevels.find((l) => l.locationId === from.id);
  const free = Math.max(0, (level?.available ?? 0) - (level?.committed ?? 0));
  if (!variant || !to) return null;

  return (
    <form
      className="mt-5 border-t border-border pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run("move-stock", async () => {
          const units = Number(quantity.trim());
          if (!Number.isInteger(units) || units <= 0) {
            throw new ApiClientError(400, "VALIDATION_ERROR", "Enter how many units to move, as a whole number.");
          }
          await moveStock({ fromLocationId: from.id, toLocationId: to.id, items: [{ variantId: variant.id, quantity: units }] });
          setQuantity("");
        });
      }}
    >
      <h3 className="text-sm font-medium text-foreground">Move stock</h3>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="move-variant">Variant</Label>
          <Select id="move-variant" className="mt-1.5 w-44" value={variant.id} disabled={busy !== null} onChange={(e) => setVariantId(e.target.value)}>
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="move-from">From</Label>
          <Select id="move-from" className="mt-1.5 w-40" value={from.id} disabled={busy !== null} onChange={(e) => setFromId(e.target.value)}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="move-to">To</Label>
          <Select id="move-to" className="mt-1.5 w-40" value={to.id} disabled={busy !== null} onChange={(e) => setToId(e.target.value)}>
            {destinations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="move-quantity">Units</Label>
          <Input
            id="move-quantity"
            className="mt-1.5 w-24 tabular-nums"
            inputMode="numeric"
            value={quantity}
            disabled={busy !== null}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={busy !== null || !quantity.trim()}>
          {busy === "move-stock" ? "Moving…" : "Move"}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted">
        {free} of {variant.title} can be moved from {from.name}.
      </p>
    </form>
  );
}
