"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { formatMinor } from "@markii/renderer/money";
import { buyTheme, confirmThemePurchase, installTheme, type LicenceOption, type MarketplaceTheme } from "@/lib/api/marketplace";
import { conflictDetails, conflictReason } from "@/lib/api/conflict";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label, Select } from "@/components/ui/field";
import { isStaleTerms, MarketplaceTermsAgreement } from "./marketplace-terms";

/** "1 store", "Up to 5 stores", "All your stores". */
export function licenceLabel(stores: number | null): string {
  if (stores === null) return "All your stores";
  return stores === 1 ? "1 store" : `Up to ${stores} stores`;
}

export function licenceOptionLabel(option: LicenceOption, currency: string): string {
  return `${licenceLabel(option.stores)} — ${formatMinor(option.priceMinor, currency)}`;
}

/** `409 licence_full` — FRONTEND.md: "This licence covers N stores — buy another to add this one". */
export function licenceFullMessage(err: unknown): string {
  const licences = conflictDetails(err).licences;
  if (Array.isArray(licences)) {
    for (const row of licences) {
      if (!row || typeof row !== "object" || !("stores" in row)) continue;
      const stores = (row as { stores: unknown }).stores;
      if (typeof stores === "number") {
        return `This licence covers ${stores} store${stores === 1 ? "" : "s"} — buy another to add this one.`;
      }
    }
  }
  return "This licence covers as many stores as it allows — buy another to add this one.";
}

export function MarketplaceThemeActions({
  theme,
  sites,
  canBuy,
  canInstall,
  purchaseId,
}: {
  theme: MarketplaceTheme;
  sites: { id: number; name: string; slug: string }[];
  canBuy: boolean;
  canInstall: boolean;
  purchaseId?: number;
}) {
  const router = useRouter();
  const [siteId, setSiteId] = useState<number | "">(sites[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ documents: number; discardUnpublished: boolean } | null>(null);
  const [installed, setInstalled] = useState<{ slug: string } | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [purchase, setPurchase] = useState<"checking" | "paid" | "pending" | "error" | null>(
    purchaseId != null && canBuy ? "checking" : null,
  );
  const [acceptTerms, setAcceptTerms] = useState<string | null>(null);
  const [termsKey, setTermsKey] = useState(0);
  const [tier, setTier] = useState<number | null>(theme.licenceOptions[0]?.stores ?? null);
  const holdsAllStores = theme.licences.some((l) => l.stores === null);
  const showBuy = canBuy && !theme.free && !theme.yours && !holdsAllStores;
  const showInstall = canInstall && theme.owned && sites.length > 0;

  useEffect(() => {
    if (purchaseId == null || !canBuy) return;
    let cancelled = false;
    // The initial state is already "checking" whenever a purchase id can be checked.
    confirmThemePurchase(purchaseId)
      .then((out) => {
        if (cancelled) return;
        if (out.result?.status === "paid") {
          setPurchase("paid");
          router.refresh();
        } else {
          setPurchase("pending");
        }
      })
      .catch(() => {
        if (!cancelled) setPurchase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [purchaseId, canBuy, router]);

  const selected = sites.find((s) => s.id === siteId);

  function refreshTerms() {
    setAcceptTerms(null);
    setTermsKey((k) => k + 1);
    setPreview(null);
    setError("The terms have changed. Read them again and agree.");
  }

  function installError(err: unknown, fallback: string) {
    if (isStaleTerms(err)) {
      refreshTerms();
      return;
    }
    const reason = conflictReason(err);
    if (reason === "licence_full") {
      setError(licenceFullMessage(err));
    } else if (reason === "not_owned") {
      setError("This store is not covered by a licence for this theme. Buy one to install it.");
    } else if (reason === "delisted") {
      setError("Markii took this theme down. It can no longer be installed.");
    } else {
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, fallback));
    }
  }

  async function dryRun(discardUnpublished: boolean) {
    if (typeof siteId !== "number" || !acceptTerms) return;
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const out = await installTheme(theme.slug, { siteId, acceptTerms, discardUnpublished }, { dryRun: true });
      const documents = typeof out.result === "object" && out.result && "documents" in out.result ? Number((out.result as { documents: number }).documents) : theme.documents;
      setPreview({ documents, discardUnpublished });
    } catch (err) {
      if (conflictReason(err) === "unpublished_changes") {
        setDiscardOpen(true);
        return;
      }
      installError(err, "Could not preview the install.");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (typeof siteId !== "number" || !preview || !acceptTerms) return;
    setBusy(true);
    setError(null);
    try {
      await installTheme(theme.slug, { siteId, acceptTerms, discardUnpublished: preview.discardUnpublished });
      setInstalled({ slug: selected?.slug ?? "" });
    } catch (err) {
      if (conflictReason(err) === "unpublished_changes") {
        setDiscardOpen(true);
        return;
      }
      installError(err, "The theme could not be installed.");
    } finally {
      setBusy(false);
    }
  }

  async function buy() {
    if (!acceptTerms) return;
    setBusy(true);
    setError(null);
    try {
      const out = await buyTheme(theme.listingId, tier, acceptTerms);
      if (out.result?.checkoutUrl) {
        window.location.assign(out.result.checkoutUrl);
        return;
      }
      setError("Stripe did not return a checkout link.");
    } catch (err) {
      if (isStaleTerms(err)) {
        refreshTerms();
        return;
      }
      const reason = conflictReason(err);
      setError(
        reason === "already_owned"
          ? "You already hold a licence for all your stores."
          : err instanceof ApiClientError
            ? err.message
            : publicErrorMessage(err, "Could not start checkout."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {purchase === "checking" ? <p className="text-sm text-muted">Checking payment…</p> : null}
      {purchase === "paid" ? <p className="text-sm text-success-text">Payment confirmed. You can install this theme.</p> : null}
      {purchase === "pending" ? (
        <div className="space-y-2">
          <p className="text-sm text-warning-text">Payment not confirmed yet.</p>
          {canBuy && purchaseId != null ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const out = await confirmThemePurchase(purchaseId);
                  if (out.result?.status === "paid") {
                    setPurchase("paid");
                    router.refresh();
                  } else {
                    setPurchase("pending");
                  }
                } catch (err) {
                  setError(publicErrorMessage(err, "Could not check the payment."));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Check again
            </Button>
          ) : null}
        </div>
      ) : null}
      {purchase === "error" ? <p className="text-sm text-error-text">The payment could not be checked. Try Check again, or return from checkout.</p> : null}

      {theme.licences.length > 0 ? (
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">Your licences</p>
          <ul className="space-y-0.5 text-sm text-muted">
            {theme.licences.map((l) => (
              <li key={l.purchaseId}>
                {licenceLabel(l.stores)}
                {l.stores === null
                  ? ` · ${l.siteIds.length} in use`
                  : ` · ${l.siteIds.length} of ${l.stores} used${l.placesLeft === 0 ? " (full)" : ""}`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canBuy || canInstall ? null : (
        <p className="text-sm text-muted">
          Buying and installing themes is unavailable for your role or while account writes are on hold.
        </p>
      )}

      {(showInstall || showBuy) && !installed ? (
        <MarketplaceTermsAgreement key={termsKey} which="buyer" disabled={busy || preview !== null} onChange={setAcceptTerms} />
      ) : null}

      {canInstall && theme.owned ? (
        sites.length === 0 ? (
          <p className="text-sm text-muted">Create a storefront to install this into a draft.</p>
        ) : installed ? (
          <div className="space-y-2">
            <p className="text-sm text-foreground">Installed into your draft — publish when ready.</p>
            {installed.slug ? (
              <ButtonLink href={`/dashboard/websites/${installed.slug}/design`}>Open the design editor</ButtonLink>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <Label htmlFor="install-site">Install into</Label>
              <Select
                id="install-site"
                value={siteId}
                disabled={busy}
                onChange={(e) => {
                  setSiteId(Number(e.target.value));
                  setPreview(null);
                  setInstalled(null);
                }}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            {preview ? (
              <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                <p className="text-sm text-foreground">
                  This replaces the draft on {selected?.name ?? "this store"} ({preview.documents} page
                  {preview.documents === 1 ? "" : "s"}). Nothing goes live until you publish.
                </p>
                <Button disabled={busy} onClick={() => void commit()}>
                  {busy ? "Installing…" : "Install into draft"}
                </Button>
              </div>
            ) : (
              <Button disabled={busy || siteId === "" || !acceptTerms} onClick={() => void dryRun(false)}>
                {busy ? "Checking…" : "Install"}
              </Button>
            )}
          </div>
        )
      ) : null}

      {showBuy ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">{theme.owned ? "Buy another licence" : "Choose a licence"}</legend>
          {theme.licenceOptions.map((option) => (
            <label key={option.stores ?? "all"} className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="radio"
                name="licence-option"
                checked={tier === option.stores}
                disabled={busy}
                onChange={() => setTier(option.stores)}
              />
              {licenceOptionLabel(option, theme.currency)}
            </label>
          ))}
          <p className="text-xs text-muted">Each store you install the theme on takes one place. Paid to {theme.designer.name}; Markii takes nothing.</p>
          <Button disabled={busy || !acceptTerms} onClick={() => void buy()}>
            {busy ? "Redirecting…" : "Buy"}
          </Button>
        </fieldset>
      ) : null}

      {error ? <p className="text-sm text-error-text">{error}</p> : null}

      <ConfirmDialog
        open={discardOpen}
        title="Replace unpublished changes?"
        description="This store has unpublished design work. Installing this theme replaces the draft. Shoppers are unaffected until you publish."
        confirmLabel="Discard and continue"
        danger
        busy={busy}
        onClose={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          void dryRun(true);
        }}
      />
    </div>
  );
}
