"use client";

import { Label, Select } from "@/components/ui/field";

export type AccessTier = { id: number; name: string };

export function WhoCanReadSelect({
  id,
  value,
  tiers,
  disabled,
  onChange,
  hint,
}: {
  id: string;
  value: number | null;
  tiers: AccessTier[];
  disabled?: boolean;
  onChange: (tierId: number | null) => void;
  hint?: string;
}) {
  // A gate whose tier is not in the list (the tiers failed to load, or it is not this store's) is
  // still a gate. Showing "Everyone" for it would misstate who can read the content, and the next
  // save would make it public — so it gets an option of its own and stays selected.
  const unknown = value != null && !tiers.some((t) => t.id === value);
  return (
    <div>
      <Label htmlFor={id}>Who can read this</Label>
      <Select
        id={id}
        value={value != null ? String(value) : ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Everyone</option>
        {unknown ? <option value={String(value)}>Members only (tier not loaded)</option> : null}
        {tiers.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </Select>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
