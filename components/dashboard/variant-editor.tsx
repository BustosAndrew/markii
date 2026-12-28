"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  adjustInventory,
  getVariantMatrix,
  listLocations,
  setProductOptions,
  updateVariant,
  type Location,
  type ProductOption,
  type SetProductOptionsResult,
  type Variant,
  type VariantMatrix,
} from "@/lib/api/commerce";
import { decimalMinor, formatMinor, hasNoFractions, parseDecimalToMinor } from "@markii/renderer/money";
import { amountHelp, REGULAR_PRICE_HELP } from "@/lib/amount-help";
import { cleanGtin, isGtin } from "@/lib/gtin";
import { smallPriceNote } from "@/lib/minimum-charge";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { StockMoveForm } from "@/components/dashboard/stock-move-form";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/field";

type OptionDraft = { name: string; valuesText: string };

type VariantDraft = {
  priceInput: string;
  regularInput: string;
  barcode: string;
  sku: string;
  inventoryPolicy: Variant["inventoryPolicy"];
  taxable: boolean;
  taxCode: string;
  ships: boolean;
  weight: string;
  adjustDelta: string;
  adjustLocationId: string;
};

function parseOptionValues(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function optionsToDrafts(options: ProductOption[]): OptionDraft[] {
  const drafts = options.map((o) => ({
    name: o.name,
    valuesText: o.values.join(", "),
  }));
  while (drafts.length < 3) drafts.push({ name: "", valuesText: "" });
  return drafts.slice(0, 3);
}

function variantDraftFromRow(v: Variant, currency: string): VariantDraft {
  return {
    priceInput: decimalMinor(v.priceMinor, currency),
    regularInput: v.compareAtMinor != null ? decimalMinor(v.compareAtMinor, currency) : "",
    barcode: v.barcode ?? "",
    sku: v.sku ?? "",
    inventoryPolicy: v.inventoryPolicy,
    taxable: v.taxable,
    taxCode: v.taxCode ?? "",
    ships: v.requiresShipping,
    weight: v.weightGrams != null ? String(v.weightGrams) : "",
    adjustDelta: "",
    adjustLocationId: "",
  };
}

/** What saving did to the variants on sale. Null when it took none off and brought none back. */
function optionsNotice({ removed, restored, stockCleared }: SetProductOptionsResult, none: boolean): string | null {
  const names = (list: { title: string }[]) =>
    list.length > 5 ? `${list.length} variants` : list.map((v) => v.title).join(", ");
  const parts = [
    removed.length > 0 && `Off sale: ${names(removed)}.`,
    none && removed.length > 0 && "The product is now sold without options. Check its price and stock on the product.",
    restored.length > 0 && `Back on sale: ${names(restored)}.`,
    stockCleared && "Their stock is back at 0, because the product was sold without options in between.",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : null;
}

function inventoryAvailable(v: Variant): number {
  return v.inventoryLevels.reduce((sum, level) => sum + level.available, 0);
}

export function VariantEditor({
  productId,
  siteId,
  currency,
  matrix: initialMatrix,
  canEdit,
  renewing = false,
}: {
  productId: number;
  siteId: number;
  currency: string;
  matrix: VariantMatrix;
  /** The product is a renewing membership. */
  renewing?: boolean;
  /** `catalog.write`, and no hold on the account. False shows everything read-only. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [matrix, setMatrix] = useState(initialMatrix);
  const [optionDrafts, setOptionDrafts] = useState<OptionDraft[]>(() =>
    optionsToDrafts(initialMatrix.options),
  );
  const [defaultPriceInput, setDefaultPriceInput] = useState("");
  const [variantDrafts, setVariantDrafts] = useState<Record<number, VariantDraft>>(() =>
    Object.fromEntries(
      initialMatrix.variants.map((v) => [v.id, variantDraftFromRow(v, currency)]),
    ),
  );
  const [locations, setLocations] = useState<Location[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listLocations({ siteId })
      .then((res) => {
        if (!cancelled) setLocations(res.items);
      })
      .catch(() => {
        if (!cancelled) setLocations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [siteId]);

  /** Where an adjustment goes unless another is picked. Most stores have only this one. */
  const mainLocationId = (locations.find((l) => l.isDefault) ?? locations[0])?.id;

  const totalInventory = useMemo(
    () => matrix.variants.reduce((sum, v) => sum + inventoryAvailable(v), 0),
    [matrix.variants],
  );

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  }

  async function refreshMatrix() {
    const next = await getVariantMatrix(productId, { siteId });
    setMatrix(next);
    setOptionDrafts(optionsToDrafts(next.options));
    setVariantDrafts(
      Object.fromEntries(next.variants.map((v) => [v.id, variantDraftFromRow(v, currency)])),
    );
  }

  function updateOptionDraft(index: number, patch: Partial<OptionDraft>) {
    setOptionDrafts((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }

  function updateVariantDraft(variantId: number, patch: Partial<VariantDraft>) {
    setVariantDrafts((prev) => ({
      ...prev,
      [variantId]: { ...prev[variantId], ...patch },
    }));
  }

  return (
    <fieldset disabled={!canEdit} className="min-w-0 space-y-6">
      {canEdit ? null : (
        <p className="text-sm text-muted">
          Editing variants and stock is unavailable for your role or while account writes are on hold.
        </p>
      )}
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-base font-medium text-foreground">Option axes</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Up to three axes (for example Size and Color). Saving regenerates the variant matrix.
          Existing combinations keep their price, SKU, and stock, and an axis you add puts them at its
          first value. Combinations you remove come off sale; past orders keep them, and putting one back
          brings back its price, SKU, and stock.
        </p>

        <div className="mt-4 space-y-4">
          {optionDrafts.map((row, index) => (
            <div
              key={index}
              className="grid gap-3 rounded-[var(--radius-control)] border border-border p-4 sm:grid-cols-2"
            >
              <div>
                <Label htmlFor={`option-name-${index}`}>Option {index + 1} name</Label>
                <Input
                  id={`option-name-${index}`}
                  value={row.name}
                  placeholder={index === 0 ? "Size" : "Color"}
                  disabled={busy !== null}
                  onChange={(e) => updateOptionDraft(index, { name: e.target.value })}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor={`option-values-${index}`}>Values</Label>
                <Textarea
                  id={`option-values-${index}`}
                  value={row.valuesText}
                  placeholder="Small, Medium, Large"
                  rows={2}
                  disabled={busy !== null}
                  onChange={(e) => updateOptionDraft(index, { valuesText: e.target.value })}
                  className="mt-1.5"
                />
                <p className="mt-1.5 text-xs leading-5 text-muted">
                  Reordering or renaming values marks the translation outdated. Update to show again —
                  until then the storefront shows the original.
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 max-w-xs">
          <Label htmlFor="default-price">
            Default price for new variants ({currency})
          </Label>
          <Input
            id="default-price"
            value={defaultPriceInput}
            inputMode="decimal"
            placeholder={hasNoFractions(currency) ? "1000" : "19.99"}
            disabled={busy !== null}
            onChange={(e) => setDefaultPriceInput(e.target.value)}
            className="mt-1.5"
          />
          <p className="mt-1 text-xs text-muted">
            Leave blank to use the product&apos;s base price for newly created combinations.
          </p>
          {smallPriceNote(parseDecimalToMinor(defaultPriceInput, currency), currency) ? (
            <p className="mt-1 text-xs leading-5 text-muted">
              {smallPriceNote(parseDecimalToMinor(defaultPriceInput, currency), currency)}
            </p>
          ) : null}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {canEdit ? (
            <Button
              disabled={busy !== null}
              onClick={() =>
                void run("options", async () => {
                  const options: ProductOption[] = optionDrafts
                    .map((row, position) => ({
                      name: row.name.trim(),
                      position,
                      values: parseOptionValues(row.valuesText),
                    }))
                    .filter((o) => o.name && o.values.length > 0);

                  const defaultPriceMinor =
                    defaultPriceInput.trim() === ""
                      ? undefined
                      : parseDecimalToMinor(defaultPriceInput, currency) ?? undefined;

                  if (defaultPriceInput.trim() !== "" && defaultPriceMinor === undefined) {
                    throw new ApiClientError(400, "VALIDATION_ERROR", `Enter a valid default price. ${amountHelp(currency)}`);
                  }

                  const outcome = await setProductOptions({
                    productId,
                    options,
                    defaultPriceMinor,
                  });

                  if (!outcome.ok || !outcome.result) {
                    throw new ApiClientError(400, "VALIDATION_ERROR", "Options could not be saved.");
                  }

                  setNotice(optionsNotice(outcome.result, options.length === 0));

                  await refreshMatrix();
                })
              }
            >
              {busy === "options" ? "Saving options…" : "Save options"}
            </Button>
          ) : null}
          {notice ? <p role="status" className="text-sm leading-6 text-foreground">{notice}</p> : null}
        </div>
        {matrix.removed.length > 0 ? (
          <details className="mt-4 text-sm text-muted">
            <summary className="cursor-pointer">Off sale ({matrix.removed.length})</summary>
            <p className="mt-2 leading-6">
              Their option was removed. Customers can’t buy them. To sell one again, put its option back above.
            </p>
            <ul className="mt-2 space-y-1">
              {matrix.removed.map((v) => (
                <li key={v.id}>
                  {Object.entries(v.optionValues)
                    .map(([name, value]) => `${name}: ${value}`)
                    .join(" · ") || v.title}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-foreground">Variants</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Edit price, SKU, and inventory policy per combination. Prices use{" "}
              {hasNoFractions(currency) ? "whole units" : "decimal amounts"} for{" "}
              {currency}.
            </p>
          </div>
          <p className="text-sm text-muted">
            Total on hand:{" "}
            <span className="font-medium tabular-nums text-foreground">{totalInventory}</span>
          </p>
        </div>

        {matrix.variants.length === 0 ? (
          <EmptyState
            className="mt-4"
            title="No variants yet"
            description="Add option axes above and save to generate combinations."
          />
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[64rem] text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-border">
                  <th className="py-2 pr-4 font-medium">Variant</th>
                  <th className="py-2 pr-4 font-medium">Price ({currency})</th>
                  <th className="py-2 pr-4 font-medium">Regular price</th>
                  <th className="py-2 pr-4 font-medium">SKU</th>
                  <th className="py-2 pr-4 font-medium">Barcode</th>
                  <th className="py-2 pr-4 font-medium">Inventory</th>
                  <th className="py-2 pr-4 font-medium">Policy</th>
                  <th className="py-2 pr-4 font-medium">Taxable</th>
                  <th className="py-2 pr-4 font-medium">Tax code</th>
                  <th className="py-2 pr-4 font-medium">Delivery</th>
                  <th className="py-2 pr-4 font-medium">Weight (g)</th>
                  {canEdit && locations.length > 0 ? (
                    <th className="py-2 pr-4 font-medium">Adjust stock</th>
                  ) : null}
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {matrix.variants.map((v) => {
                  const draft = variantDrafts[v.id] ?? variantDraftFromRow(v, currency);
                  const onHand = inventoryAvailable(v);
                  const smallNote = smallPriceNote(parseDecimalToMinor(draft.priceInput, currency), currency);
                  return (
                    <tr key={v.id} className="border-b border-border last:border-0 align-top">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-foreground">{v.title}</div>
                        <div className="text-xs text-muted">
                          {Object.entries(v.optionValues)
                            .map(([k, val]) => `${k}: ${val}`)
                            .join(" · ") || "Default"}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <Input
                          value={draft.priceInput}
                          inputMode="decimal"
                          disabled={busy !== null}
                          onChange={(e) =>
                            updateVariantDraft(v.id, { priceInput: e.target.value })
                          }
                          className="w-28 tabular-nums"
                          aria-label={`Price for ${v.title}`}
                        />
                        <p className="mt-1 text-xs text-muted">{formatMinor(v.priceMinor, currency)}</p>
                        {smallNote ? <p className="mt-1 max-w-56 text-xs text-muted">{smallNote}</p> : null}
                        {renewing &&
                        parseDecimalToMinor(draft.priceInput, currency) !== null &&
                        parseDecimalToMinor(draft.priceInput, currency) !== v.priceMinor ? (
                          <p className="mt-1 max-w-56 text-xs text-muted">
                            New members pay the new price. Members who already renew keep the price they joined at.
                          </p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4">
                        <Input
                          value={draft.regularInput}
                          inputMode="decimal"
                          disabled={busy !== null}
                          onChange={(e) => updateVariantDraft(v.id, { regularInput: e.target.value })}
                          className="w-28 tabular-nums"
                          aria-label={`Regular price for ${v.title}`}
                        />
                      </td>
                      <td className="py-3 pr-4">
                        <Input
                          value={draft.sku}
                          disabled={busy !== null}
                          onChange={(e) => updateVariantDraft(v.id, { sku: e.target.value })}
                          className="w-32"
                          aria-label={`SKU for ${v.title}`}
                        />
                      </td>
                      <td className="py-3 pr-4">
                        <Input
                          value={draft.barcode}
                          disabled={busy !== null}
                          onChange={(e) => updateVariantDraft(v.id, { barcode: e.target.value })}
                          className="w-36 tabular-nums"
                          aria-label={`Barcode for ${v.title}`}
                        />
                        {draft.barcode.trim() && !isGtin(cleanGtin(draft.barcode)) ? (
                          <p className="mt-1 max-w-40 text-xs text-muted">Not a barcode number, so shopping sites are not sent it.</p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4 tabular-nums text-foreground">
                        {onHand}
                        {locations.length > 1 ? (
                          <div className="text-xs text-muted">
                            {locations.map((l) => (
                              <div key={l.id} className="whitespace-nowrap">
                                {l.name}: {v.inventoryLevels.find((x) => x.locationId === l.id)?.available ?? 0}
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4">
                        <Select
                          value={draft.inventoryPolicy}
                          disabled={busy !== null}
                          onChange={(e) =>
                            updateVariantDraft(v.id, {
                              inventoryPolicy: e.target.value as Variant["inventoryPolicy"],
                            })
                          }
                          className="w-36"
                          aria-label={`Inventory policy for ${v.title}`}
                        >
                          <option value="deny">Stop selling at 0</option>
                          <option value="continue">Allow overselling</option>
                        </Select>
                      </td>
                      <td className="py-3 pr-4">
                        <label className="flex items-center gap-2 text-sm text-foreground">
                          <input
                            type="checkbox"
                            checked={draft.taxable}
                            disabled={busy !== null}
                            onChange={(e) =>
                              updateVariantDraft(v.id, { taxable: e.target.checked })
                            }
                            className="size-4 rounded border-border accent-[var(--brand)]"
                            aria-label={`Taxable for ${v.title}`}
                          />
                          Taxable
                        </label>
                      </td>
                      <td className="py-3 pr-4">
                        <Input
                          value={draft.taxCode}
                          disabled={busy !== null}
                          placeholder="txcd_…"
                          onChange={(e) =>
                            updateVariantDraft(v.id, { taxCode: e.target.value })
                          }
                          className="w-36"
                          aria-label={`Tax code for ${v.title}`}
                        />
                      </td>
                      <td className="py-3 pr-4">
                        <label className="flex items-center gap-2 text-sm text-foreground">
                          <input
                            type="checkbox"
                            checked={draft.ships}
                            disabled={busy !== null}
                            onChange={(e) => updateVariantDraft(v.id, { ships: e.target.checked })}
                            className="size-4 rounded border-border accent-[var(--brand)]"
                            aria-label={`Shipped for ${v.title}`}
                          />
                          Shipped
                        </label>
                      </td>
                      <td className="py-3 pr-4">
                        <Input
                          value={draft.weight}
                          inputMode="numeric"
                          disabled={busy !== null || !draft.ships}
                          onChange={(e) => updateVariantDraft(v.id, { weight: e.target.value })}
                          className="w-24 tabular-nums"
                          aria-label={`Weight in grams for ${v.title}`}
                        />
                      </td>
                      {canEdit && locations.length > 0 ? (
                        <td className="py-3 pr-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <Select
                              value={draft.adjustLocationId || mainLocationId}
                              disabled={busy !== null}
                              onChange={(e) =>
                                updateVariantDraft(v.id, { adjustLocationId: e.target.value })
                              }
                              className="w-36"
                              aria-label={`Location for ${v.title}`}
                            >
                              {locations.map((loc) => (
                                <option key={loc.id} value={loc.id}>
                                  {loc.name}
                                </option>
                              ))}
                            </Select>
                            <Input
                              value={draft.adjustDelta}
                              inputMode="numeric"
                              placeholder="+/- qty"
                              disabled={busy !== null}
                              onChange={(e) =>
                                updateVariantDraft(v.id, { adjustDelta: e.target.value })
                              }
                              className="w-24 tabular-nums"
                              aria-label={`Stock adjustment for ${v.title}`}
                            />
                            <Button
                              variant="secondary"
                              disabled={busy !== null}
                              onClick={() =>
                                void run(`adjust-${v.id}`, async () => {
                                  const delta = Number(draft.adjustDelta);
                                  if (!Number.isFinite(delta) || delta === 0) {
                                    throw new ApiClientError(
                                      400,
                                      "VALIDATION_ERROR",
                                      "Enter how many to add, or a minus number to take away.",
                                    );
                                  }
                                  await adjustInventory({
                                    variantId: v.id,
                                    locationId: Number(draft.adjustLocationId || mainLocationId),
                                    delta: Math.trunc(delta),
                                  });
                                  updateVariantDraft(v.id, { adjustDelta: "" });
                                  await refreshMatrix();
                                })
                              }
                            >
                              {busy === `adjust-${v.id}` ? "…" : "Apply"}
                            </Button>
                          </div>
                        </td>
                      ) : null}
                      <td className="py-3 text-right">
                        {canEdit ? (
                          <Button
                            disabled={busy !== null}
                            onClick={() =>
                              void run(`variant-${v.id}`, async () => {
                                const priceMinor = parseDecimalToMinor(draft.priceInput, currency);
                                if (priceMinor === null) {
                                  throw new ApiClientError(
                                    400,
                                    "VALIDATION_ERROR",
                                    `Enter a valid price for ${v.title}. ${amountHelp(currency)}`,
                                  );
                                }
                                const regular = draft.regularInput.trim();
                                const compareAtMinor = regular ? parseDecimalToMinor(regular, currency) : null;
                                if (regular && (compareAtMinor === null || compareAtMinor <= priceMinor)) {
                                  throw new ApiClientError(400, "VALIDATION_ERROR", `${v.title}: ${REGULAR_PRICE_HELP} ${amountHelp(currency)}`);
                                }
                                const weightGrams = draft.weight.trim() ? Number(draft.weight.trim()) : null;
                                if (weightGrams !== null && (!Number.isInteger(weightGrams) || weightGrams < 0)) {
                                  throw new ApiClientError(
                                    400,
                                    "VALIDATION_ERROR",
                                    `Enter the weight of ${v.title} in whole grams, or leave it empty.`,
                                  );
                                }
                                await updateVariant({
                                  variantId: v.id,
                                  requiresShipping: draft.ships,
                                  weightGrams,
                                  priceMinor,
                                  compareAtMinor,
                                  barcode: draft.barcode.trim() || null,
                                  sku: draft.sku.trim() || null,
                                  inventoryPolicy: draft.inventoryPolicy,
                                  taxable: draft.taxable,
                                  taxCode: draft.taxCode.trim() || null,
                                });
                                await refreshMatrix();
                              })
                            }
                          >
                            {busy === `variant-${v.id}` ? "Saving…" : "Save"}
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {canEdit && locations.length > 1 && matrix.variants.length > 0 ? (
          <StockMoveForm
            variants={matrix.variants}
            locations={locations}
            busy={busy}
            run={(key, work) =>
              run(key, async () => {
                await work();
                await refreshMatrix();
              })
            }
          />
        ) : null}

        <p className="mt-3 text-xs leading-5 text-muted">
          Fill in Regular price only while a variant is on sale: it is shown crossed out beside the price. Use a price you
          really charged before. Untick Taxable and no tax is charged on that variant, with your own rates or Stripe Tax. Tax codes are used
          by Stripe Tax only. Untick Shipped for a download or service, so customers pay no delivery on it.
        </p>

        {error ? <FieldError>{error}</FieldError> : null}
      </section>
    </fieldset>
  );
}
