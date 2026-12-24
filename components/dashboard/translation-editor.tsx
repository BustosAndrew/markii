"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveTranslation, type EntityTranslations, type TranslationField } from "@/lib/api/translations";
import { validationField } from "@/lib/api/conflict";
import { EDITING_BLOCKED_COPY } from "@/lib/api/org";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import type { PageNode } from "@markii/renderer/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FieldError, Input, Label, Textarea } from "@/components/ui/field";
import {
  draftValue,
  groupTranslationFields,
  isChoiceListField,
  payloadValue,
  valuesEqual,
} from "./translation-fields";

function StateBadge({ state }: { state: TranslationField["state"] }) {
  if (state === "outdated") return <Badge variant="warning">Outdated</Badge>;
  if (state === "current") return <Badge variant="success">Translated</Badge>;
  return <Badge variant="neutral">Falls back to original</Badge>;
}

function OriginalView({ value }: { value: unknown }) {
  if (typeof value === "string") {
    return <p className="whitespace-pre-wrap text-sm leading-6 text-muted">{value || "—"}</p>;
  }
  if (Array.isArray(value) && value.every((x) => typeof x === "string")) {
    return (
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
        {(value as string[]).map((item, i) => (
          <li key={i}>{item || "—"}</li>
        ))}
      </ul>
    );
  }
  if (Array.isArray(value)) {
    return (
      <ul className="space-y-2 text-sm text-muted">
        {value.map((item, i) => (
          <li key={i} className="rounded-[var(--radius-control)] border border-border px-3 py-2">
            {item && typeof item === "object"
              ? Object.entries(item as Record<string, unknown>).map(([k, v]) => (
                  <p key={k}>
                    <span className="font-medium text-foreground">{k}: </span>
                    {typeof v === "string" ? v : "—"}
                  </p>
                ))
              : "—"}
          </li>
        ))}
      </ul>
    );
  }
  return <p className="text-sm text-muted">—</p>;
}

export function TranslationEditor({
  siteId,
  entity,
  tree,
  canWrite,
}: {
  siteId: number;
  entity: EntityTranslations;
  tree: PageNode | null;
  canWrite: boolean;
}) {
  const router = useRouter();
  const offered = entity.languages.filter((l) => l.offered);
  const extra = entity.languages.filter((l) => !l.offered);
  const [code, setCode] = useState(offered[0]?.code ?? extra[0]?.code ?? "");
  const lang = entity.languages.find((l) => l.code === code) ?? entity.languages[0];
  const groups = useMemo(() => groupTranslationFields(lang?.fields ?? [], tree), [lang, tree]);
  const [draft, setDraft] = useState<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {};
    for (const f of lang?.fields ?? []) out[f.key] = draftValue(f.original, f.translation);
    return out;
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function switchLang(next: string) {
    const row = entity.languages.find((l) => l.code === next);
    setCode(next);
    const out: Record<string, unknown> = {};
    for (const f of row?.fields ?? []) out[f.key] = draftValue(f.original, f.translation);
    setDraft(out);
    setFieldErrors({});
    setError(null);
  }

  function setField(key: string, value: unknown) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function save() {
    if (!lang || !canWrite) return;
    const fields: Record<string, unknown> = {};
    for (const f of lang.fields) {
      const next = payloadValue(draft[f.key]);
      const prev = payloadValue(draftValue(f.original, f.translation));
      if (!valuesEqual(next, prev)) fields[f.key] = next;
    }
    if (Object.keys(fields).length === 0) {
      setError("No changes to save.");
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await saveTranslation({ siteId, language: lang.code, kind: entity.kind, entityId: entity.entityId, fields });
      router.refresh();
    } catch (err) {
      const field = validationField(err)?.replace(/^fields\./, "");
      if (field) {
        setFieldErrors({ [field]: err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not save.") });
      } else {
        setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not save."));
      }
    } finally {
      setBusy(false);
    }
  }

  if (!lang) {
    return <p className="text-sm text-muted">Add another language on the Languages tab first.</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-1 border-b border-border">
        {[...offered, ...extra].map((l) => (
          <button
            key={l.code}
            type="button"
            onClick={() => switchLang(l.code)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              l.code === code ? "border-brand text-foreground" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {l.code}
            {!l.offered ? <span className="ml-1 text-xs">· not offered</span> : null}
          </button>
        ))}
      </div>

      <p className="text-sm text-muted">
        Empty fields stay in {entity.defaultLanguage} on the storefront — that is correct, not a gap. A translation is
        live as soon as you save.
      </p>

      {groups.map((group) => (
        <section key={group.id} className="space-y-4">
          {groups.length > 1 ? <h2 className="text-sm font-semibold text-foreground">{group.label}</h2> : null}
          {group.fields.map(({ field, label, shape, objectKeys: keys }) => (
            <div key={field.key} className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-1.5 text-sm font-medium text-foreground">
                  {label} <span className="font-normal text-muted">({entity.defaultLanguage})</span>
                </p>
                <OriginalView value={field.original} />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <Label htmlFor={field.key}>{label}</Label>
                  <StateBadge state={field.state} />
                </div>
                {shape === "markdown" ? (
                  <Textarea
                    id={field.key}
                    rows={10}
                    disabled={!canWrite || busy}
                    value={typeof draft[field.key] === "string" ? (draft[field.key] as string) : ""}
                    onChange={(e) => setField(field.key, e.target.value)}
                  />
                ) : shape === "text" ? (
                  <Input
                    id={field.key}
                    disabled={!canWrite || busy}
                    value={typeof draft[field.key] === "string" ? (draft[field.key] as string) : ""}
                    onChange={(e) => setField(field.key, e.target.value)}
                  />
                ) : shape === "strings" ? (
                  <div className="space-y-2">
                    {((draft[field.key] as string[]) ?? []).map((item, i) => (
                      <Input
                        key={i}
                        disabled={!canWrite || busy}
                        value={item}
                        onChange={(e) => {
                          const next = [...((draft[field.key] as string[]) ?? [])];
                          next[i] = e.target.value;
                          setField(field.key, next);
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {((draft[field.key] as Record<string, string>[]) ?? []).map((item, i) => (
                      <div key={i} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                        {keys.map((k) => (
                          <div key={k}>
                            <Label htmlFor={`${field.key}-${i}-${k}`}>{k}</Label>
                            <Input
                              id={`${field.key}-${i}-${k}`}
                              disabled={!canWrite || busy}
                              value={item[k] ?? ""}
                              onChange={(e) => {
                                const next = [...((draft[field.key] as Record<string, string>[]) ?? [])];
                                next[i] = { ...next[i], [k]: e.target.value };
                                setField(field.key, next);
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
                {field.state === "outdated" && (isChoiceListField(field.key) || shape === "strings") ? (
                  <p className="mt-1.5 text-xs leading-5 text-muted">
                    Update to show again — shoppers see the original until you do.
                  </p>
                ) : null}
                <FieldError>{fieldErrors[field.key]}</FieldError>
              </div>
            </div>
          ))}
        </section>
      ))}

      {error ? <p className="text-sm text-error-text">{error}</p> : null}
      {canWrite ? (
        <Button disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save translation"}
        </Button>
      ) : (
        <p className="text-sm text-muted">{EDITING_BLOCKED_COPY}</p>
      )}
    </div>
  );
}
