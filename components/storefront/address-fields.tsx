"use client";

import { useMemo } from "react";
import { countries, needsPostalCode, normalizeAddress, regionsOf } from "@/lib/address";
import type { CartAddress } from "@/lib/api/storefront-cart";
import type { StoreLabels } from "@markii/renderer/i18n";

/** The address as it is typed. Empty strings, never null, so every box stays controlled. */
export type AddressDraft = {
  name: string;
  line1: string;
  line2: string;
  city: string;
  province: string;
  postalCode: string;
  country: string;
  phone: string;
};

export function addressDraft(saved: CartAddress | null): AddressDraft {
  return {
    name: saved?.name ?? "",
    line1: saved?.line1 ?? "",
    line2: saved?.line2 ?? "",
    city: saved?.city ?? "",
    province: saved?.province ?? "",
    postalCode: saved?.postalCode ?? "",
    country: saved?.country || "US",
    phone: saved?.phone ?? "",
  };
}

/** Enough to save. A name is needed only on something delivered. */
export function draftComplete(d: AddressDraft, delivered: boolean): boolean {
  const region = regionsOf(d.country).length === 0 || Boolean(d.province.trim());
  const postal = !needsPostalCode(d.country) || Boolean(d.postalCode.trim());
  return Boolean(region && postal && d.line1.trim() && d.city.trim() && (!delivered || d.name.trim()));
}

/** Whether what is typed is what the cart was priced for. A mismatch would send the parcel to the old address. */
export function draftSaved(d: AddressDraft, saved: CartAddress | null): boolean {
  return saved !== null && JSON.stringify(normalizeAddress(d)) === JSON.stringify(normalizeAddress(saved));
}

export function AddressFields({
  value,
  onChange,
  labels: l,
  chooseLabel,
  locale,
}: {
  value: AddressDraft;
  onChange: (next: AddressDraft) => void;
  labels: StoreLabels["cart"];
  chooseLabel: string;
  locale: string;
}) {
  const places = useMemo(() => countries(locale), [locale]);
  const regions = regionsOf(value.country);
  const text = (key: keyof AddressDraft, label: string, autoComplete: string, type = "text") => (
    <label className="sf-field">
      {label}
      <input
        type={type}
        autoComplete={autoComplete}
        value={value[key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <>
      <label className="sf-field">
        {l.country}
        <select
          autoComplete="country"
          value={value.country}
          onChange={(e) => onChange({ ...value, country: e.target.value, province: "", postalCode: "" })}
        >
          {places.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {text("name", l.fullName, "name")}
      {text("line1", l.address, "address-line1")}
      {text("line2", l.addressLine2, "address-line2")}
      {text("city", l.city, "address-level2")}
      {regions.length > 0 ? (
        <label className="sf-field">
          {l.region}
          <select
            autoComplete="address-level1"
            value={value.province}
            onChange={(e) => onChange({ ...value, province: e.target.value })}
          >
            <option value="">{chooseLabel}</option>
            {regions.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        text("province", l.regionOptional, "address-level1")
      )}
      {needsPostalCode(value.country) ? text("postalCode", l.postalCode, "postal-code") : null}
      {text("phone", l.phoneOptional, "tel", "tel")}
    </>
  );
}
