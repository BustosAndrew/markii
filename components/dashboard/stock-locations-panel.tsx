"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createLocation, removeLocation, renameLocation, setDefaultLocation, type Location } from "@/lib/api/commerce";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { FetchError } from "@/components/dashboard/fetch-error";

/** Where a store keeps stock (§18.1, D154). Most stores have only the one they opened with. */
export function StockLocationsPanel({
  siteId,
  locations,
  canEdit,
  loadError,
}: {
  siteId: number;
  locations: Location[] | null;
  canEdit: boolean;
  loadError?: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [removing, setRemoving] = useState<Location | null>(null);
  /** Set once the server has said there is stock there: it is asked about only then. */
  const [stockLeft, setStockLeft] = useState<number | null>(null);
  const [moveTo, setMoveTo] = useState("");

  async function run(work: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await work());
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "That did not work. Nothing was changed."));
    } finally {
      setBusy(false);
    }
  }

  const others = (locations ?? []).filter((l) => l.id !== removing?.id);
  const target = moveTo || String((others.find((l) => l.isDefault) ?? others[0])?.id ?? "");

  function startRemoving(location: Location) {
    setStockLeft(null);
    setMoveTo("");
    setError(null);
    setRemoving(location);
  }

  async function confirmRemove() {
    if (!removing) return;
    const location = removing;
    const to = stockLeft !== null ? others.find((l) => String(l.id) === target) : undefined;
    await run(async () => {
      try {
        const { result } = await removeLocation({ locationId: location.id, ...(to ? { moveStockToLocationId: to.id } : {}) });
        setRemoving(null);
        return result && result.unitsMoved !== 0 && to
          ? `${location.name} is removed. Its ${result.unitsMoved} units are now at ${to.name}.`
          : `${location.name} is removed.`;
      } catch (err) {
        const units = err instanceof ApiClientError ? (err.details as { units?: unknown } | undefined)?.units : undefined;
        if (typeof units === "number" && !to) {
          setStockLeft(units);
          return null;
        }
        setRemoving(null);
        throw err;
      }
    });
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <h2 className="text-base font-medium text-foreground">Stock locations</h2>
      <p className="mt-1 text-sm leading-6 text-muted">
        Where this store keeps the stock of products that have variants. An order is taken from the default location when it has
        enough, or else from another that does. Shoppers never see these names.
      </p>

      {!locations ? (
        <div className="mt-4">
          <FetchError title="Stock locations unavailable" message={loadError ?? "They could not be loaded."} />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {locations.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              {renaming?.id === l.id ? (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const next = renaming.name.trim();
                    if (!next) return;
                    void run(async () => {
                      await renameLocation({ locationId: l.id, name: next });
                      setRenaming(null);
                      return null;
                    });
                  }}
                >
                  <Input
                    aria-label={`New name for ${l.name}`}
                    value={renaming.name}
                    maxLength={120}
                    disabled={busy}
                    onChange={(e) => setRenaming({ id: l.id, name: e.target.value })}
                    className="w-56"
                  />
                  <Button type="submit" disabled={busy || !renaming.name.trim()}>
                    Save
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setRenaming(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                    {l.name}
                    {l.isDefault ? <Badge variant="neutral">Default</Badge> : null}
                  </p>
                  {canEdit ? (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" disabled={busy} onClick={() => setRenaming({ id: l.id, name: l.name })}>
                        Rename
                      </Button>
                      {l.isDefault ? null : (
                        <>
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await setDefaultLocation(l.id);
                                return `${l.name} is now the default. No stock was moved.`;
                              })
                            }
                          >
                            Make default
                          </Button>
                          <Button variant="secondary" disabled={busy} onClick={() => startRemoving(l)}>
                            Remove
                          </Button>
                        </>
                      )}
                    </div>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && locations ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2 border-t border-border pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            const next = name.trim();
            if (!next) return;
            void run(async () => {
              await createLocation({ siteId, name: next });
              setName("");
              return `${next} is added. Put stock there on each product, under Adjust stock or Move stock.`;
            });
          }}
        >
          <div>
            <Label htmlFor="new-location">New location</Label>
            <Input
              id="new-location"
              value={name}
              maxLength={120}
              placeholder="Warehouse"
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-56"
            />
          </div>
          <Button type="submit" disabled={busy || !name.trim()}>
            Add location
          </Button>
        </form>
      ) : null}

      {notice ? <p role="status" className="mt-3 text-sm text-success-text">{notice}</p> : null}
      {error ? <FieldError>{error}</FieldError> : null}

      <ConfirmDialog
        open={removing !== null}
        danger
        busy={busy}
        title={`Remove ${removing?.name ?? ""}?`}
        description={
          stockLeft !== null
            ? `There is still stock at ${removing?.name ?? ""} (${stockLeft} units). Choose where it goes. This cannot be undone.`
            : "It can no longer hold stock. Past orders and the stock history keep it. This cannot be undone."
        }
        confirmLabel={stockLeft !== null ? "Move stock and remove" : "Remove location"}
        onClose={() => setRemoving(null)}
        onConfirm={() => void confirmRemove()}
      >
        {stockLeft !== null ? (
          <div className="mt-3">
            <Label htmlFor="move-stock-to">Move its stock to</Label>
            <Select id="move-stock-to" className="mt-1.5" value={target} disabled={busy} onChange={(e) => setMoveTo(e.target.value)}>
              {others.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
