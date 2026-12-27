"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  createShippingRate,
  createShippingZone,
  deleteShippingRate,
  deleteShippingZone,
  updateShippingRate,
  updateShippingZone,
  type ShippingRate,
  type ShippingZone,
} from "@/lib/api/tax-shipping";
import { ApiClientError } from "@/lib/api/types";
import { RateForm, ZoneForm } from "./shipping-forms";
import { ratePatch, rateSummary } from "./shipping-rate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldError, Label, Select } from "@/components/ui/field";

type SiteOption = { id: number; name: string; currencies: string[] };
type Removing =
  | { kind: "zone"; zone: ShippingZone }
  | { kind: "rate"; zone: ShippingZone; rate: ShippingRate };

const CARD =
  "rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]";

const activeRates = (zone: ShippingZone) => (zone.rates ?? []).filter((r) => r.enabled);

export function ShippingSettings({
  sites,
  siteId,
  zones,
  canEdit,
}: {
  sites: SiteOption[];
  siteId: number;
  zones: ShippingZone[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  /** One form open at a time: `zone-3`, `rate-7`, or `new-3` for a rate being added to zone 3. */
  const [open, setOpen] = useState<string | null>(null);
  /** Remounts the create form, which is what empties it. */
  const [created, setCreated] = useState(0);
  const currencies = sites.find((s) => s.id === siteId)?.currencies ?? [];
  const active = zones.flatMap(activeRates);
  const missing = currencies.filter((c) => !active.some((r) => r.currency === c));
  const [removing, setRemoving] = useState<Removing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Returns what went wrong, so a form can show it beside the fields it is about. */
  async function attempt(fn: () => Promise<unknown>): Promise<string | null> {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setOpen(null);
      router.refresh();
      return null;
    } catch (err) {
      return err instanceof ApiClientError ? err.message : "That did not work.";
    } finally {
      setBusy(false);
    }
  }

  async function remove(target: Removing) {
    setError(
      await attempt(() =>
        target.kind === "zone"
          ? deleteShippingZone({ zoneId: target.zone.id })
          : deleteShippingRate({ rateId: target.rate.id }),
      ),
    );
  }

  return (
    <div className="space-y-6">
      <section className={CARD}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-foreground">Store</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Shipping zones and rates apply per storefront.
            </p>
          </div>
          {sites.length > 1 ? (
            <div className="w-full max-w-xs sm:w-56">
              <Label htmlFor="shipping-site">Storefront</Label>
              <Select
                id="shipping-site"
                className="mt-1.5"
                value={siteId}
                disabled={busy}
                onChange={(e) => router.push(`${pathname}?siteId=${e.target.value}`)}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
        </div>
      </section>

      {canEdit ? (
        <section className={CARD}>
          <h2 className="text-base font-medium text-foreground">Create zone</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            A zone is the places a group of rates covers. Add at least one rate to it so checkout
            can quote shipping there.
          </p>
          <div className="mt-4">
            <ZoneForm
              key={created}
              submitLabel="Create zone"
              busy={busy}
              onSubmit={async (zone) => {
                const failed = await attempt(() => createShippingZone({ siteId, ...zone }));
                if (!failed) setCreated((n) => n + 1);
                return failed;
              }}
            />
          </div>
        </section>
      ) : null}

      <section className={CARD}>
        <h2 className="text-base font-medium text-foreground">Zones and rates</h2>
        {active.length > 0 && missing.length > 0 ? (
          <p className="mt-2 text-sm leading-6 text-warning-text">
            You have products priced in {missing.join(" and ")}, and no active rate in {missing.length === 1 ? "it" : "them"}.
            A rate only covers orders in its own currency, so add one if you deliver those products.
          </p>
        ) : null}

        {zones.length === 0 ? (
          <EmptyState
            className="mt-4"
            title="No shipping zones yet"
            description={
              canEdit
                ? "Create a zone above, then add a rate so shoppers can choose shipping at checkout."
                : "No shipping rates are configured for this store."
            }
          />
        ) : (
          <div className="mt-4 space-y-4">
            {zones.map((zone) => {
              const active = activeRates(zone).length;
              return (
                <article
                  key={zone.id}
                  aria-label={zone.name}
                  className="rounded-[var(--radius-control)] border border-border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-medium text-foreground">{zone.name}</h3>
                      <p className="mt-1 text-sm text-muted">
                        {zone.countries.length
                          ? zone.countries.join(", ")
                          : "Everywhere not in another zone"}
                        {zone.provinces.length ? ` · only ${zone.provinces.join(", ")}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {active === 0 ? (
                        <Badge variant="warning">
                          No active rates — checkout refuses orders here
                        </Badge>
                      ) : (
                        <Badge variant="success">
                          {active} active rate{active === 1 ? "" : "s"}
                        </Badge>
                      )}
                      {canEdit ? (
                        <>
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setOpen(`zone-${zone.id}`)}
                          >
                            Edit zone
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setRemoving({ kind: "zone", zone })}
                          >
                            Delete zone
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {canEdit && open === `zone-${zone.id}` ? (
                    <div className="mt-4 border-t border-border pt-4">
                      <ZoneForm
                        zone={zone}
                        submitLabel="Save zone"
                        busy={busy}
                        onCancel={() => setOpen(null)}
                        onSubmit={(next) =>
                          attempt(() => updateShippingZone({ zoneId: zone.id, ...next }))
                        }
                      />
                    </div>
                  ) : null}

                  {zone.rates?.length ? (
                    <ul className="mt-3 divide-y divide-border text-sm">
                      {zone.rates.map((rate) => (
                        <li key={rate.id} className="py-2">
                          {canEdit && open === `rate-${rate.id}` ? (
                            <RateForm
                              rate={rate}
                              currencies={currencies}
                              submitLabel="Save rate"
                              busy={busy}
                              onCancel={() => setOpen(null)}
                              onSubmit={async (next) => {
                                const patch = ratePatch(rate, next);
                                if (Object.keys(patch).length === 0) {
                                  setOpen(null);
                                  return null;
                                }
                                return attempt(() =>
                                  updateShippingRate({ rateId: rate.id, ...patch }),
                                );
                              }}
                            />
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="text-foreground">{rate.name}</span>{" "}
                                {rate.enabled ? null : <Badge variant="neutral">Off</Badge>}
                                <p className="text-muted">{rateSummary(rate, currencies.length > 1)}</p>
                              </div>
                              {canEdit ? (
                                <div className="flex gap-2">
                                  <Button
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={`Edit ${rate.name}`}
                                    onClick={() => setOpen(`rate-${rate.id}`)}
                                  >
                                    Edit
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={`Delete ${rate.name}`}
                                    onClick={() => setRemoving({ kind: "rate", zone, rate })}
                                  >
                                    Delete
                                  </Button>
                                </div>
                              ) : null}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {canEdit ? (
                    <div className="mt-4 border-t border-border pt-4">
                      {open === `new-${zone.id}` ? (
                        <RateForm
                          rate={null}
                          currencies={currencies}
                          submitLabel="Add rate"
                          busy={busy}
                          onCancel={() => setOpen(null)}
                          onSubmit={(next) =>
                            attempt(() => createShippingRate({ zoneId: zone.id, ...next }))
                          }
                        />
                      ) : (
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() => setOpen(`new-${zone.id}`)}
                        >
                          Add a rate
                        </Button>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}

        <FieldError>{error}</FieldError>
      </section>

      <ConfirmDialog
        open={canEdit && removing !== null}
        danger
        busy={busy}
        title={`Delete ${removing ? (removing.kind === "zone" ? removing.zone : removing.rate).name : ""}?`}
        description={removing ? removalWarning(removing) : ""}
        confirmLabel={removing?.kind === "rate" ? "Delete rate" : "Delete zone"}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target) void remove(target);
        }}
      />
    </div>
  );
}

function removalWarning(target: Removing): string {
  if (target.kind === "zone") {
    return "This removes the zone and all of its shipping rates. Checkout will no longer offer those options.";
  }
  const left = activeRates(target.zone).filter((r) => r.id !== target.rate.id).length;
  return left === 0
    ? `${target.zone.name} will have no active rates, so checkout will refuse orders there until you add one.`
    : "Shoppers who already chose it will be asked to pick another option.";
}
