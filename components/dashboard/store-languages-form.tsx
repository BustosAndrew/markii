"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setStoreLanguages, type StoreLanguageOption } from "@/lib/api/translations";
import { EDITING_BLOCKED_COPY } from "@/lib/api/org";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/field";
import { languageStorefrontUrl, MAX_EXTRA_LANGUAGES } from "./translation-fields";

export function StoreLanguagesForm({
  siteId,
  defaultLanguage,
  languages,
  available,
  storefrontUrl,
  canWrite,
}: {
  siteId: number;
  defaultLanguage: string;
  languages: string[];
  available: StoreLanguageOption[];
  storefrontUrl: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [own, setOwn] = useState(defaultLanguage);
  const [extra, setExtra] = useState<string[]>(languages);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const nameOf = (code: string) => available.find((l) => l.code === code)?.nativeName ?? code;
  const extras = extra.filter((c) => c !== own);

  function toggle(code: string) {
    setSaved(false);
    setExtra((prev) => {
      if (prev.includes(code)) return prev.filter((c) => c !== code);
      if (prev.filter((c) => c !== own).length >= MAX_EXTRA_LANGUAGES) return prev;
      return [...prev, code];
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await setStoreLanguages({ siteId, defaultLanguage: own, languages: extras });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not save languages."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div>
        <h2 className="text-base font-semibold text-foreground">Store language</h2>
        <p className="mt-1 text-sm text-muted">
          The language products and pages are written in, shown at the store&apos;s usual address. Markii
          translates the fixed labels (Add to cart, the cart, account pages) itself.
        </p>
      </div>
      <div className="max-w-xs">
        <Label htmlFor="store-language">Written in</Label>
        <Select
          id="store-language"
          value={own}
          disabled={!canWrite || busy}
          onChange={(e) => {
            const next = e.target.value;
            setOwn(next);
            setExtra((prev) => prev.filter((c) => c !== next));
            setSaved(false);
          }}
        >
          {available.map((l) => (
            <option key={l.code} value={l.code}>
              {l.nativeName} ({l.name})
            </option>
          ))}
        </Select>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">Also offer</legend>
        <p className="text-sm text-muted">
          Up to {MAX_EXTRA_LANGUAGES} more. Adding one makes <code className="text-foreground">/{`{code}`}/</code> live
          at once — shoppers see this store&apos;s own language wherever nothing is translated yet.
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {available
            .filter((l) => l.code !== own)
            .map((l) => {
              const on = extras.includes(l.code);
              const full = !on && extras.length >= MAX_EXTRA_LANGUAGES;
              return (
                <li key={l.code}>
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!canWrite || busy || full}
                      onChange={() => toggle(l.code)}
                    />
                    {l.nativeName} ({l.name})
                  </label>
                </li>
              );
            })}
        </ul>
      </fieldset>

      {storefrontUrl ? (
        <ul className="space-y-1 text-sm">
          <li>
            <a href={languageStorefrontUrl(storefrontUrl, own, own)} target="_blank" rel="noopener noreferrer" className="text-foreground underline-offset-2 hover:underline">
              {nameOf(own)} — store address
            </a>
          </li>
          {extras.map((code) => (
            <li key={code}>
              <a
                href={languageStorefrontUrl(storefrontUrl, code, own)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline-offset-2 hover:underline"
              >
                {nameOf(code)} — /{code}/
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? <p className="text-sm text-error-text">{error}</p> : null}
      {saved ? <p className="text-sm text-success-text">Saved. Extra languages are live now.</p> : null}
      {canWrite ? (
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save languages"}
        </Button>
      ) : (
        <p className="text-sm text-muted">{EDITING_BLOCKED_COPY}</p>
      )}
    </form>
  );
}
