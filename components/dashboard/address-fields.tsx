"use client";

import { useMemo } from "react";
import { countries, needsPostalCode, regionsOf } from "@/lib/address";
import { Input, Label, Select } from "@/components/ui/field";

/** An address being typed: every field text, blank for none. */
export type AddressDraft = Record<"name" | "line1" | "line2" | "city" | "province" | "postalCode" | "country" | "phone", string>;

export function addressDraft(a: { [K in keyof AddressDraft]?: string | null } | null | undefined): AddressDraft {
  return {
    name: a?.name ?? "",
    line1: a?.line1 ?? "",
    line2: a?.line2 ?? "",
    city: a?.city ?? "",
    province: a?.province ?? "",
    postalCode: a?.postalCode ?? "",
    country: a?.country || "US",
    phone: a?.phone ?? "",
  };
}

/** The fields of a postal address as staff type one, for an order or for a customer. */
export function AddressFields({
  idPrefix,
  draft,
  disabled,
  onChange,
}: {
  idPrefix: string;
  draft: AddressDraft;
  disabled: boolean;
  onChange: (next: AddressDraft) => void;
}) {
  const places = useMemo(() => countries("en"), []);
  const regions = regionsOf(draft.country);
  const set = (change: Partial<AddressDraft>) => onChange({ ...draft, ...change });
  const text = (key: keyof AddressDraft, label: string, max: number, required = false) => (
    <div>
      <Label htmlFor={`${idPrefix}-${key}`}>{label}</Label>
      <Input
        id={`${idPrefix}-${key}`}
        type={key === "phone" ? "tel" : "text"}
        required={required}
        maxLength={max}
        value={draft[key]}
        disabled={disabled}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </div>
  );

  return (
    <>
      <div>
        <Label htmlFor={`${idPrefix}-country`}>Country</Label>
        <Select
          id={`${idPrefix}-country`}
          value={draft.country}
          disabled={disabled}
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
          <Label htmlFor={`${idPrefix}-province`}>State or province</Label>
          <Select
            id={`${idPrefix}-province`}
            required
            value={draft.province}
            disabled={disabled}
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
    </>
  );
}
