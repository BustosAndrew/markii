"use client";

import { formatMinor } from "@markii/renderer/money";

export type AddOnOption = { id: number; title: string; priceMinor: number; sellable: boolean };

/** The option to start on: the first that can be bought. */
export function firstOption(options: AddOnOption[]): number {
  return (options.find((o) => o.sellable) ?? options[0]).id;
}

/**
 * Which option of an add-on, for the two islands that sell one. Prices show only
 * when they differ. `value` null shows `placeholder`: nothing is chosen yet.
 */
export function AddOnOptionSelect({
  name,
  options,
  value,
  onChange,
  currency,
  locale,
  placeholder,
  outOfStock,
  disabled,
}: {
  name: string;
  options: AddOnOption[];
  value: number | null;
  onChange: (variantId: number) => void;
  currency: string;
  locale?: string;
  placeholder?: string;
  outOfStock?: string;
  disabled?: boolean;
}) {
  const priced = new Set(options.map((o) => o.priceMinor)).size > 1;
  return (
    <select
      className="sf-addon-option"
      aria-label={name}
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {value === null ? (
        <option value="" disabled>
          {placeholder}
        </option>
      ) : null}
      {options.map((o) => (
        <option key={o.id} value={o.id} disabled={!o.sellable}>
          {o.title}
          {priced ? ` (+${formatMinor(o.priceMinor, currency, locale)})` : ""}
          {!o.sellable && outOfStock ? ` — ${outOfStock}` : ""}
        </option>
      ))}
    </select>
  );
}
