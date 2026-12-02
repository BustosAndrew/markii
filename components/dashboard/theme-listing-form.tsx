"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { decimalMinor, parseDecimalToMinor } from "@markii/renderer/money";
import {
  createThemeListing,
  submitThemeListing,
  updateThemeListing,
  withdrawThemeListing,
  type ThemeListing,
} from "@/lib/api/marketplace";
import { conflictDetails, conflictReason } from "@/lib/api/conflict";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { uploadProductImage } from "@/lib/api/uploads";
import { ApiClientError } from "@/lib/api/types";
import { canSubmit, canWithdraw, LISTING_DESCRIPTION_MAX, LISTING_NAME_MAX, LISTING_PREVIEW_IMAGES_MAX, LISTING_SUMMARY_MAX } from "@/lib/marketplace/rules";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, Label, Select, Textarea } from "@/components/ui/field";

type SiteOption = { id: number; name: string };

function externalWhere(err: unknown): string[] {
  const details = conflictDetails(err);
  const list = details.external;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => (item && typeof item === "object" && "where" in item && typeof item.where === "string" ? [item.where] : []));
}

export function ThemeListingForm({
  listing,
  sites,
  currency,
  canWrite,
}: {
  listing?: ThemeListing;
  sites: SiteOption[];
  currency: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const editing = Boolean(listing);
  const locked = listing?.status === "delisted";
  const [name, setName] = useState(listing?.name ?? "");
  const [summary, setSummary] = useState(listing?.summary ?? "");
  const [description, setDescription] = useState(listing?.description ?? "");
  const [siteId, setSiteId] = useState<number | "">(listing?.sourceSiteId ?? sites[0]?.id ?? "");
  const [images, setImages] = useState<string[]>(listing?.previewImages ?? []);
  const [price, setPrice] = useState(listing ? decimalMinor(listing.priceMinor, listing.currency) : "0");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  async function save() {
    if (!name.trim() || typeof siteId !== "number") {
      setError("Name and store are required.");
      return false;
    }
    const priceMinor = parseDecimalToMinor(price.trim() || "0", currency);
    if (priceMinor === null) {
      setError("Enter a price, or 0 for free.");
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing && listing) {
        await updateThemeListing({
          listingId: listing.id,
          name: name.trim(),
          summary: summary.trim(),
          description: description.trim(),
          previewImages: images,
          priceMinor,
          sourceSiteId: siteId,
        });
        router.refresh();
        return true;
      }
      const out = await createThemeListing({
        siteId,
        name: name.trim(),
        summary: summary.trim(),
        description: description.trim(),
        previewImages: images,
        priceMinor,
      });
      if (!out.result) {
        setError("The listing could not be created.");
        return false;
      }
      router.push(`/dashboard/marketplace/listings/${out.result.listingId}`);
      router.refresh();
      return true;
    } catch (err) {
      if (conflictReason(err) === "seller_not_connected") {
        setError("Connect Stripe in Settings → Payments before setting a price, or list the theme free.");
        return false;
      }
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Save failed."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!listing) return;
    const ok = locked ? true : await save();
    if (!ok && !locked) return;
    setBusy(true);
    setError(null);
    try {
      await submitThemeListing(listing.id);
      router.refresh();
    } catch (err) {
      const reason = conflictReason(err);
      if (reason === "external_images") {
        const where = externalWhere(err);
        setError(
          where.length
            ? `Every image must be one of your own uploads. Re-upload: ${where.join(", ")}.`
            : err instanceof ApiClientError
              ? err.message
              : "Re-upload images that are hosted elsewhere.",
        );
      } else if (reason === "seller_not_connected") {
        setError("Connect Stripe in Settings → Payments before setting a price, or list the theme free.");
      } else if (reason === "nothing_published") {
        setError("Publish that store first — a listing sells the published design.");
      } else {
        setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not submit for review."));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="max-w-2xl space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        await save();
      }}
    >
      {error ? (
        <div className="space-y-1">
          <p className="text-sm text-error-text">{error}</p>
          {error.includes("Payments") ? (
            <Link href="/dashboard/payments" className="text-sm text-foreground underline-offset-2 hover:underline">
              Open Payments
            </Link>
          ) : null}
        </div>
      ) : null}

      {listing?.reviewNote && (listing.status === "rejected" || listing.status === "delisted") ? (
        <p className="rounded-[var(--radius-control)] border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
          {listing.status === "delisted" ? "Taken down: " : "Rejected: "}
          {listing.reviewNote}
        </p>
      ) : null}

      {locked ? (
        <p className="text-sm text-muted">
          Markii took this theme down. Fields cannot be edited. Submit a new version for review to bring it back.
        </p>
      ) : null}

      <div>
        <Label htmlFor="listing-name">Name</Label>
        <Input id="listing-name" value={name} maxLength={LISTING_NAME_MAX} disabled={!canWrite || locked} onChange={(e) => setName(e.target.value)} required />
      </div>
      <div>
        <Label htmlFor="listing-site">Store whose published design this sells</Label>
        <Select id="listing-site" value={siteId} disabled={!canWrite || locked} onChange={(e) => setSiteId(Number(e.target.value))}>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="listing-summary">Summary</Label>
        <Input id="listing-summary" value={summary} maxLength={LISTING_SUMMARY_MAX} disabled={!canWrite || locked} onChange={(e) => setSummary(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="listing-body">Description</Label>
        <Textarea id="listing-body" rows={8} value={description} maxLength={LISTING_DESCRIPTION_MAX} disabled={!canWrite || locked} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="listing-price">Price</Label>
        <Input id="listing-price" value={price} disabled={!canWrite || locked} onChange={(e) => setPrice(e.target.value)} />
        <p className="mt-1 text-xs text-muted">
          0 is free. A price is paid to your Stripe account — Markii takes nothing.
        </p>
      </div>
      <div>
        <Label>Preview images</Label>
        <div className="mt-2 flex flex-wrap gap-2">
          {images.map((url) => (
            <div key={url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="h-20 w-20 rounded-[var(--radius-control)] object-cover" />
              {canWrite && !locked ? (
                <button
                  type="button"
                  className="absolute -right-1 -top-1 rounded-full bg-surface px-1.5 text-xs text-muted hover:text-foreground"
                  onClick={() => setImages((prev) => prev.filter((u) => u !== url))}
                  aria-label="Remove image"
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
          {canWrite && !locked && images.length < LISTING_PREVIEW_IMAGES_MAX ? (
            <label className="inline-flex h-20 w-20 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border border-border text-sm text-muted hover:bg-hover-soft">
              Upload
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setBusy(true);
                  try {
                    const { url } = await uploadProductImage(file);
                    setImages((prev) => [...prev, url].slice(0, LISTING_PREVIEW_IMAGES_MAX));
                  } catch (err) {
                    setError(publicErrorMessage(err, "Upload failed."));
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted">Your own uploads only, up to {LISTING_PREVIEW_IMAGES_MAX}.</p>
      </div>

      {canWrite ? (
        <div className="flex flex-wrap items-center gap-2">
          {!locked ? (
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : editing ? "Save" : "Create listing"}
            </Button>
          ) : null}
          {listing && canSubmit(listing.status) ? (
            <Button variant="secondary" disabled={busy} onClick={() => void submit()}>
              Submit for review
            </Button>
          ) : null}
          {listing && canWithdraw(listing.status) ? (
            <Button variant="ghost" disabled={busy} onClick={() => setWithdrawOpen(true)}>
              Withdraw
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted">You can view this listing but not change it.</p>
      )}

      <ConfirmDialog
        open={withdrawOpen}
        title="Withdraw this theme?"
        description="It leaves the marketplace, or the review queue. Orgs that already bought it can still reinstall what they paid for."
        confirmLabel="Withdraw"
        danger
        busy={busy}
        onClose={() => setWithdrawOpen(false)}
        onConfirm={async () => {
          if (!listing) return;
          setBusy(true);
          try {
            await withdrawThemeListing(listing.id);
            setWithdrawOpen(false);
            router.refresh();
          } catch (err) {
            setError(publicErrorMessage(err, "Could not withdraw."));
            setWithdrawOpen(false);
          } finally {
            setBusy(false);
          }
        }}
      />
    </form>
  );
}
