"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { decimalMinor, parseDecimalToMinor } from "@markii/renderer/money";
import { amountHelp } from "@/lib/amount-help";
import { smallPriceNote } from "@/lib/minimum-charge";
import {
  createThemeListing,
  submitThemeListing,
  updateThemeListing,
  withdrawThemeListing,
  type LicenceOption,
  type ThemeListing,
} from "@/lib/api/marketplace";
import { conflictDetails, conflictReason, validationIssueMessage } from "@/lib/api/conflict";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { uploadProductImage } from "@/lib/api/uploads";
import { PHOTO_LIMIT_TEXT } from "@/lib/upload-limits";
import { ApiClientError } from "@/lib/api/types";
import {
  canSubmit,
  canWithdraw,
  isFree,
  LICENCE_OPTIONS_MAX,
  LICENCE_STORES_MAX,
  LISTING_DESCRIPTION_MAX,
  LISTING_NAME_MAX,
  LISTING_PREVIEW_IMAGES_MAX,
  LISTING_SUMMARY_MAX,
} from "@/lib/marketplace/rules";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, Label, Select, Textarea } from "@/components/ui/field";
import { isStaleTerms, MarketplaceTermsAgreement } from "./marketplace-terms";

type SiteOption = { id: number; name: string };

/** One editable tier: `stores` blank means all of the buyer's stores. */
type TierDraft = { stores: string; price: string };

function tiersFrom(options: LicenceOption[] | undefined, currency: string): TierDraft[] {
  if (!options || isFree(options)) return [{ stores: "1", price: "" }];
  return options.map((o) => ({ stores: o.stores === null ? "" : String(o.stores), price: decimalMinor(o.priceMinor, currency) }));
}

/** The tiers as the API takes them, or a message saying what to fix. */
export function parseTiers(tiers: TierDraft[], currency: string): LicenceOption[] | string {
  const out: LicenceOption[] = [];
  for (const t of tiers) {
    const storesText = t.stores.trim();
    let stores: number | null = null;
    if (storesText) {
      if (!/^\d+$/.test(storesText) || Number(storesText) < 1 || Number(storesText) > LICENCE_STORES_MAX) {
        return `Stores is a whole number from 1 to ${LICENCE_STORES_MAX}, or blank for all stores.`;
      }
      stores = Number(storesText);
    }
    const priceMinor = parseDecimalToMinor(t.price.trim(), currency);
    if (priceMinor === null && t.price.trim()) return `Give every licence a valid price. ${amountHelp(currency)}`;
    if (!priceMinor) return "Give every licence a price, or make the theme free.";
    out.push({ stores, priceMinor });
  }
  return out;
}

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
  blocked,
}: {
  listing?: ThemeListing;
  sites: SiteOption[];
  currency: string;
  /** Why this listing cannot be changed, or null when it can. */
  blocked: string | null;
}) {
  const router = useRouter();
  const canWrite = blocked === null;
  const editing = Boolean(listing);
  const locked = listing?.status === "delisted";
  const [name, setName] = useState(listing?.name ?? "");
  const [summary, setSummary] = useState(listing?.summary ?? "");
  const [description, setDescription] = useState(listing?.description ?? "");
  const [siteId, setSiteId] = useState<number | "">(listing?.sourceSiteId ?? sites[0]?.id ?? "");
  const [images, setImages] = useState<string[]>(listing?.previewImages ?? []);
  const [free, setFree] = useState(listing ? isFree(listing.licenceOptions) : true);
  const [tiers, setTiers] = useState<TierDraft[]>(() => tiersFrom(listing?.licenceOptions, listing?.currency ?? currency));
  const [acceptTerms, setAcceptTerms] = useState<string | null>(null);
  const [termsKey, setTermsKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  async function save() {
    if (!name.trim() || typeof siteId !== "number") {
      setError("Name and store are required.");
      return false;
    }
    const licenceOptions: LicenceOption[] | string = free ? [{ stores: null, priceMinor: 0 }] : parseTiers(tiers, currency);
    if (typeof licenceOptions === "string") {
      setError(licenceOptions);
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
          licenceOptions,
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
        licenceOptions,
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
        setError("Set up card payments in Settings → Payments before setting a price, or list the theme free.");
        return false;
      }
      setError(validationIssueMessage(err) ?? (err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Save failed.")));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!listing || !acceptTerms) return;
    const ok = locked ? true : await save();
    if (!ok && !locked) return;
    setBusy(true);
    setError(null);
    try {
      await submitThemeListing(listing.id, acceptTerms);
      router.refresh();
    } catch (err) {
      if (isStaleTerms(err)) {
        setAcceptTerms(null);
        setTermsKey((k) => k + 1);
        setError("The terms have changed. Read them again and agree.");
        return;
      }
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
        setError("Set up card payments in Settings → Payments before setting a price, or list the theme free.");
      } else if (reason === "nothing_published") {
        setError("Publish that store first — a listing sells the published design.");
      } else {
        setError(validationIssueMessage(err) ?? (err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not submit for review.")));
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
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-foreground">Licences</legend>
        <div className="flex flex-wrap gap-4 text-sm text-foreground">
          <label className="flex items-center gap-2">
            <input type="radio" name="listing-pricing" checked={free} disabled={!canWrite || locked} onChange={() => setFree(true)} />
            Free, on any number of stores
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="listing-pricing" checked={!free} disabled={!canWrite || locked} onChange={() => setFree(false)} />
            Paid
          </label>
        </div>
        {!free ? (
          <div className="space-y-2">
            {tiers.map((tier, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <div>
                  <Label htmlFor={`tier-stores-${i}`}>Stores</Label>
                  <Input
                    id={`tier-stores-${i}`}
                    className="w-28"
                    inputMode="numeric"
                    placeholder="All"
                    value={tier.stores}
                    disabled={!canWrite || locked}
                    onChange={(e) => setTiers((prev) => prev.map((t, j) => (j === i ? { ...t, stores: e.target.value } : t)))}
                  />
                </div>
                <div>
                  <Label htmlFor={`tier-price-${i}`}>Price ({currency})</Label>
                  <Input
                    id={`tier-price-${i}`}
                    className="w-32"
                    inputMode="decimal"
                    value={tier.price}
                    disabled={!canWrite || locked}
                    onChange={(e) => setTiers((prev) => prev.map((t, j) => (j === i ? { ...t, price: e.target.value } : t)))}
                  />
                </div>
                {canWrite && !locked && tiers.length > 1 ? (
                  <Button type="button" variant="ghost" onClick={() => setTiers((prev) => prev.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                ) : null}
                {smallPriceNote(parseDecimalToMinor(tier.price.trim(), currency), currency) ? (
                  <p className="w-full text-xs leading-5 text-muted">
                    {smallPriceNote(parseDecimalToMinor(tier.price.trim(), currency), currency)}
                  </p>
                ) : null}
              </div>
            ))}
            {canWrite && !locked && tiers.length < LICENCE_OPTIONS_MAX ? (
              <Button type="button" variant="secondary" onClick={() => setTiers((prev) => [...prev, { stores: "", price: "" }])}>
                Add a licence option
              </Button>
            ) : null}
            <p className="text-xs text-muted">
              Up to {LICENCE_OPTIONS_MAX} options, each covering a number of the buyer&apos;s stores (blank for all of them) at
              a price you choose. Paid to your Stripe account — Markii takes nothing. New prices apply to new purchases only.
            </p>
          </div>
        ) : null}
      </fieldset>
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
        <p className="mt-1 text-xs text-muted">Your own uploads only, up to {LISTING_PREVIEW_IMAGES_MAX} images. {PHOTO_LIMIT_TEXT}</p>
      </div>

      {canWrite && listing && canSubmit(listing.status) ? (
        <MarketplaceTermsAgreement key={termsKey} which="seller" disabled={busy} onChange={setAcceptTerms} />
      ) : null}

      {canWrite ? (
        <div className="flex flex-wrap items-center gap-2">
          {!locked ? (
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : editing ? "Save" : "Create listing"}
            </Button>
          ) : null}
          {listing && canSubmit(listing.status) ? (
            <Button variant="secondary" disabled={busy || !acceptTerms} onClick={() => void submit()}>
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
        <p className="text-sm text-muted">{blocked}</p>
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
