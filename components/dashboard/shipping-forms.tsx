"use client";

import { useId, useState } from "react";
import type { ShippingRate, ShippingZone } from "@/lib/api/tax-shipping";
import { currencyExponent } from "@markii/renderer/money";
import { draftOf, readDraft, type RateDraft, type RateInput } from "./shipping-rate";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/field";

/** Each form adds and edits alike. `onSubmit` returns what went wrong, or null. */

export type ZoneInput = { name: string; countries: string[]; provinces: string[] };

const parseCodes = (text: string) => [
  ...new Set(
    text
      .split(/[,\n]/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
  ),
];

export function ZoneForm({
  zone,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  zone?: ShippingZone;
  submitLabel: string;
  busy: boolean;
  onSubmit: (zone: ZoneInput) => Promise<string | null>;
  onCancel?: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(zone?.name ?? "");
  const [countries, setCountries] = useState(zone?.countries.join(", ") ?? "");
  const [provinces, setProvinces] = useState(zone?.provinces.join(", ") ?? "");
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const next = {
      name: name.trim(),
      countries: parseCodes(countries),
      provinces: parseCodes(provinces),
    };
    const wrong = next.countries.find((c) => !/^[A-Z]{2}$/.test(c));
    if (!next.name) return setError("Give the zone a name.");
    if (wrong) return setError(`"${wrong}" is not a two-letter country code, like US or CA.`);
    if (next.provinces.length && !next.countries.length) {
      return setError("Add the country those states or provinces are in.");
    }
    setError(await onSubmit(next));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor={`${id}-name`}>Zone name</Label>
          <Input
            id={`${id}-name`}
            value={name}
            placeholder="Domestic"
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            className="w-48"
          />
        </div>
        <div>
          <Label htmlFor={`${id}-countries`}>Countries</Label>
          <Input
            id={`${id}-countries`}
            value={countries}
            placeholder="US, CA"
            disabled={busy}
            onChange={(e) => setCountries(e.target.value)}
            className="w-56"
          />
        </div>
        <div>
          <Label htmlFor={`${id}-provinces`}>Only these states or provinces (optional)</Label>
          <Input
            id={`${id}-provinces`}
            value={provinces}
            placeholder="CA, OR"
            disabled={busy}
            onChange={(e) => setProvinces(e.target.value)}
            className="w-72"
          />
        </div>
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
      <p className="mt-2 text-xs leading-5 text-muted">
        Leave countries empty to cover everywhere that no other zone does.
      </p>
      <FieldError>{error}</FieldError>
    </form>
  );
}

const TYPE_LABELS: Record<ShippingRate["type"], string> = {
  flat: "One price",
  weight_based: "By weight",
  price_based: "By order total",
  free_over_threshold: "Free over an amount",
};

export function RateForm({
  rate,
  currencies,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  rate: ShippingRate | null;
  /** The store's, main one first. */
  currencies: string[];
  submitLabel: string;
  busy: boolean;
  onSubmit: (rate: RateInput) => Promise<string | null>;
  onCancel: () => void;
}) {
  const id = useId();
  const options = [...new Set([...(rate ? [rate.currency] : []), ...currencies])];
  const [currency, setCurrency] = useState(options[0]);
  const [draft, setDraft] = useState(() => draftOf(rate));
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const read = readDraft(draft, currency);
    setError(read.ok ? await onSubmit(read.rate) : read.error);
  }

  const field = (
    key: Exclude<keyof RateDraft, "type" | "enabled">,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <div>
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        value={draft[key]}
        disabled={busy}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        className="w-48 tabular-nums"
        {...props}
      />
    </div>
  );
  const price = currencyExponent(currency) === 0 ? "500" : "5.99";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        {field("name", "Rate name", { placeholder: "Standard" })}
        <div>
          <Label htmlFor={`${id}-type`}>How it is charged</Label>
          <Select
            id={`${id}-type`}
            className="w-48"
            value={draft.type}
            disabled={busy}
            onChange={(e) =>
              setDraft((d) => ({ ...d, type: e.target.value as ShippingRate["type"] }))
            }
          >
            {Object.entries(TYPE_LABELS).map(([type, label]) => (
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        {options.length > 1 ? (
          <div>
            <Label htmlFor={`${id}-currency`}>For orders in</Label>
            <Select
              id={`${id}-currency`}
              className="w-28"
              value={currency}
              disabled={busy}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {options.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        {draft.type === "free_over_threshold"
          ? field("minSubtotal", `Free from order total (${currency})`, { inputMode: "decimal" })
          : field("price", `Price (${currency})`, { inputMode: "decimal", placeholder: price })}
        {draft.type === "weight_based" ? (
          <>
            {field("minWeight", "From weight (grams)", { inputMode: "numeric", placeholder: "Any" })}
            {field("maxWeight", "Up to weight (grams)", { inputMode: "numeric", placeholder: "Any" })}
          </>
        ) : null}
        {draft.type === "price_based" ? (
          <>
            {field("minSubtotal", `From order total (${currency})`, {
              inputMode: "decimal",
              placeholder: "Any",
            })}
            {field("maxSubtotal", `Up to order total (${currency})`, {
              inputMode: "decimal",
              placeholder: "Any",
            })}
          </>
        ) : null}
      </div>
      {draft.type === "free_over_threshold" ? (
        <p className="mt-2 text-xs leading-5 text-muted">
          Smaller orders are not offered this rate, so keep another one in the zone for them.
        </p>
      ) : null}
      <label className="mt-3 flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={draft.enabled}
          disabled={busy}
          onChange={(e) => setDraft((d) => ({ ...d, enabled: e.target.checked }))}
        />
        Offer this rate at checkout
      </label>
      <FieldError>{error}</FieldError>
      <div className="mt-3 flex gap-2">
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
