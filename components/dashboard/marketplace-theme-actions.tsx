"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { buyTheme, confirmThemePurchase, installTheme, type MarketplaceTheme } from "@/lib/api/marketplace";
import { conflictReason } from "@/lib/api/conflict";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label, Select } from "@/components/ui/field";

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
    purchaseId != null ? "checking" : null,
  );

  useEffect(() => {
    if (purchaseId == null || !canBuy) return;
    let cancelled = false;
    setPurchase("checking");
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

  async function dryRun(discardUnpublished: boolean) {
    if (typeof siteId !== "number") return;
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const out = await installTheme(theme.slug, { siteId, discardUnpublished }, { dryRun: true });
      const documents = typeof out.result === "object" && out.result && "documents" in out.result ? Number((out.result as { documents: number }).documents) : theme.documents;
      setPreview({ documents, discardUnpublished });
    } catch (err) {
      if (conflictReason(err) === "unpublished_changes") {
        setDiscardOpen(true);
        return;
      }
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not preview the install."));
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (typeof siteId !== "number" || !preview) return;
    setBusy(true);
    setError(null);
    try {
      await installTheme(theme.slug, { siteId, discardUnpublished: preview.discardUnpublished });
      setInstalled({ slug: selected?.slug ?? "" });
    } catch (err) {
      if (conflictReason(err) === "unpublished_changes") {
        setDiscardOpen(true);
        return;
      }
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "The theme could not be installed."));
    } finally {
      setBusy(false);
    }
  }

  async function buy() {
    setBusy(true);
    setError(null);
    try {
      const out = await buyTheme(theme.listingId);
      if (out.result?.checkoutUrl) {
        window.location.assign(out.result.checkoutUrl);
        return;
      }
      setError("Stripe did not return a checkout link.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not start checkout."));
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
              <Button disabled={busy || siteId === ""} onClick={() => void dryRun(false)}>
                {busy ? "Checking…" : "Install"}
              </Button>
            )}
          </div>
        )
      ) : null}

      {canBuy && !theme.owned && !theme.free && !theme.yours ? (
        <Button disabled={busy} onClick={() => void buy()}>
          {busy ? "Redirecting…" : "Buy"}
        </Button>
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
