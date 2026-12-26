"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addLicenceKeys,
  attachAsset,
  detachAsset,
  setDownloadPolicy,
  type DigitalAsset,
} from "@/lib/api/delivery";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { MAX_FILE_BYTES, limitLabel } from "@/lib/upload-limits";
import type { Product } from "@/lib/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/field";

/** The most one `delivery.addLicenceKeys` call takes, and the longest key. */
const MAX_KEYS = 10_000;
const MAX_KEY_LENGTH = 500;

/**
 * The product's pool of licence keys. Its own component so its message sits
 * beside its button, not under the file section's.
 */
function LicenceKeysSection({
  product,
  variants,
  canEdit,
}: {
  product: Product;
  variants: { id: number; title: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [variantId, setVariantId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keys = text.split(/\r?\n/).map((k) => k.trim()).filter(Boolean);
  const pool = product.licenceKeys;

  async function onAdd() {
    setError(null);
    setNotice(null);
    if (keys.length > MAX_KEYS) {
      setError(`Add at most ${MAX_KEYS.toLocaleString()} keys at a time — this list has ${keys.length.toLocaleString()}.`);
      return;
    }
    const long = keys.findIndex((k) => k.length > MAX_KEY_LENGTH);
    if (long !== -1) {
      setError(`Key ${long + 1} in the list is longer than ${MAX_KEY_LENGTH} characters. Put one key on each line.`);
      return;
    }
    setBusy(true);
    try {
      const outcome = await addLicenceKeys({
        productId: product.id,
        variantId: variantId ? Number(variantId) : null,
        keys,
      });
      if (!outcome.ok || !outcome.result) {
        setError("The keys could not be added.");
        return;
      }
      const { added, duplicatesIgnored, available, ordersGivenKeys } = outcome.result;
      setText("");
      setNotice(
        `${added} added, ${available} left to sell.` +
          (duplicatesIgnored > 0 ? ` ${duplicatesIgnored} skipped — already loaded.` : "") +
          (ordersGivenKeys.length > 0
            ? ` ${ordersGivenKeys.length} waiting ${ordersGivenKeys.length === 1 ? "order was" : "orders were"} given theirs.`
            : ""),
      );
      router.refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "The keys could not be added."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-foreground">Licence keys</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            Load keys your own system issued — Markii never makes them up. Each unit sold takes one,
            and a refund takes one back for each unit. A key taken back is not sold again unless you say
            so on the order.
          </p>
        </div>
        {pool ? (
          pool.total === 0 ? (
            <Badge variant="neutral">No keys loaded</Badge>
          ) : (
            <Badge variant={pool.available === 0 ? "error" : "neutral"}>
              {pool.available === 0 ? "Out of keys" : `${pool.available} left to sell`}
            </Badge>
          )
        ) : null}
      </div>

      {pool && pool.total > 0 && pool.available === 0 ? (
        <p className="mt-3 rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-sm leading-6 text-warning-text">
          This product still sells, but buyers get no key until you add more.
          {pool.owed > 0
            ? ` Customers are waiting for ${pool.owed}. Keys you add go to them first, oldest order first, and Markii emails them.`
            : " Keys you add then go to those buyers first, and Markii emails them."}
        </p>
      ) : pool && pool.owed > 0 ? (
        <p className="mt-3 rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-sm leading-6 text-warning-text">
          Customers are waiting for {pool.owed} {pool.owed === 1 ? "key" : "keys"} that none of these fit. Add keys for
          the variant they bought.
        </p>
      ) : null}

      {canEdit ? (
        <div className="mt-5 space-y-4">
          <div>
            <Label htmlFor="licence-keys">Keys, one per line</Label>
            <Textarea
              id="licence-keys"
              rows={5}
              value={text}
              disabled={busy}
              spellCheck={false}
              autoComplete="off"
              className="font-mono"
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          {variants.length > 1 ? (
            <div>
              <Label htmlFor="licence-variant">Sold with</Label>
              <Select
                id="licence-variant"
                value={variantId}
                disabled={busy}
                onChange={(event) => setVariantId(event.target.value)}
              >
                <option value="">Any variant</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy || keys.length === 0} onClick={() => void onAdd()}>
              {busy ? "Adding…" : keys.length > 0 ? `Add ${keys.length.toLocaleString()} ${keys.length === 1 ? "key" : "keys"}` : "Add keys"}
            </Button>
            <p className="text-sm text-muted">Keys cannot be removed once added, so check the list first.</p>
          </div>
        </div>
      ) : null}

      {notice ? <p className="mt-4 text-sm text-success-text">{notice}</p> : null}
      {error ? <FieldError>{error}</FieldError> : null}
    </section>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0]!;
  for (let index = 1; index < units.length && value >= 1024; index++) {
    value /= 1024;
    unit = units[index]!;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${unit}`;
}

export function ProductDeliveryPanel({
  product,
  library,
  variants = [],
  canEdit,
}: {
  product: Product;
  /** The product's variants, for keys sold with one of them. */
  variants?: { id: number; title: string }[];
  /** Org/site assets from the server — avoids a client fetch on mount. */
  library: DigitalAsset[];
  /** `catalog.write`, and no hold on the account. False shows everything read-only. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [limitMode, setLimitMode] = useState<"unlimited" | "limited">(
    product.downloadLimit == null ? "unlimited" : "limited",
  );
  const [expiryMode, setExpiryMode] = useState<"unlimited" | "limited">(
    product.downloadExpiryDays == null ? "unlimited" : "limited",
  );
  const [limitValue, setLimitValue] = useState(
    product.downloadLimit == null ? "3" : String(product.downloadLimit),
  );
  const [expiryValue, setExpiryValue] = useState(
    product.downloadExpiryDays == null ? "30" : String(product.downloadExpiryDays),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [detachTarget, setDetachTarget] = useState<
    NonNullable<Product["digitalAssets"]>[number] | null
  >(null);

  const attachedAssets = useMemo(
    () => product.digitalAssets ?? [],
    [product.digitalAssets],
  );
  const attachedAssetIds = useMemo(
    () => new Set(attachedAssets.map((asset) => asset.assetId)),
    [attachedAssets],
  );
  const availableAssets = useMemo(
    () => library.filter((asset) => !attachedAssetIds.has(asset.id)),
    [library, attachedAssetIds],
  );

  async function refreshWithNotice(message: string) {
    setNotice(message);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-foreground">Download policy</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Unlimited means the field is intentionally null on the product, not missing.
            </p>
          </div>
          <Badge variant="info">Files stay private</Badge>
        </div>

        <fieldset disabled={!canEdit} className="min-w-0">
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="download-limit-mode">Download limit</Label>
              <Select
                id="download-limit-mode"
                value={limitMode}
                disabled={busy}
                onChange={(event) =>
                  setLimitMode(event.target.value as "unlimited" | "limited")
                }
              >
                <option value="unlimited">Unlimited downloads</option>
                <option value="limited">Set a download limit</option>
              </Select>
              {limitMode === "limited" ? (
                <Input
                  className="mt-2"
                  inputMode="numeric"
                  min={1}
                  value={limitValue}
                  disabled={busy}
                  onChange={(event) => setLimitValue(event.target.value)}
                />
              ) : (
                <p className="mt-2 text-sm text-muted">
                  Buyers can download this file any number of times.
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="download-expiry-mode">Expiry</Label>
              <Select
                id="download-expiry-mode"
                value={expiryMode}
                disabled={busy}
                onChange={(event) =>
                  setExpiryMode(event.target.value as "unlimited" | "limited")
                }
              >
                <option value="unlimited">Never expires</option>
                <option value="limited">Expire after a number of days</option>
              </Select>
              {expiryMode === "limited" ? (
                <Input
                  className="mt-2"
                  inputMode="numeric"
                  min={1}
                  value={expiryValue}
                  disabled={busy}
                  onChange={(event) => setExpiryValue(event.target.value)}
                />
              ) : (
                <p className="mt-2 text-sm text-muted">
                  Downloads stay redeemable until you revoke them.
                </p>
              )}
            </div>
          </div>
        </fieldset>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-5">
          {canEdit ? (
            <Button
              disabled={busy}
              onClick={() =>
                void (async () => {
                  const downloadLimit =
                    limitMode === "unlimited" ? null : Number(limitValue.trim());
                  const downloadExpiryDays =
                    expiryMode === "unlimited" ? null : Number(expiryValue.trim());
                  if (
                    limitMode === "limited" &&
                    (!Number.isInteger(downloadLimit) || (downloadLimit ?? 0) <= 0)
                  ) {
                    setError("Download limit must be a whole number.");
                    return;
                  }
                  if (
                    expiryMode === "limited" &&
                    (!Number.isInteger(downloadExpiryDays) || (downloadExpiryDays ?? 0) <= 0)
                  ) {
                    setError("Expiry must be a whole number of days.");
                    return;
                  }
                  setBusy(true);
                  setError(null);
                  setNotice(null);
                  try {
                    await setDownloadPolicy({
                      productId: product.id,
                      downloadLimit,
                      downloadExpiryDays,
                    });
                    await refreshWithNotice("Download policy saved.");
                  } catch (policyError) {
                    setError(publicErrorMessage(policyError, "Policy update failed."));
                  } finally {
                    setBusy(false);
                  }
                })()
              }
            >
              {busy ? "Saving…" : "Save delivery policy"}
            </Button>
          ) : (
            <p className="text-sm text-muted">
              Editing delivery is unavailable for your role or while account writes are on hold.
            </p>
          )}
          <Link
            href="/dashboard/delivery"
            className="text-sm font-medium text-brand hover:text-brand-hover"
          >
            Manage uploaded files
          </Link>
        </div>
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-foreground">Attached files</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Detach removes this product’s link to the file. It does not delete the asset from
              your library or other products.
            </p>
          </div>
          <Badge variant="neutral">
            {attachedAssets.length === 1
              ? "1 attachment"
              : `${attachedAssets.length} attachments`}
          </Badge>
        </div>

        {attachedAssets.length === 0 ? (
          <EmptyState
            className="mt-4"
            title="No files attached"
            description="Attach a file from your delivery library so paid buyers receive something to download."
          />
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-border">
                  <th className="px-4 py-3 font-medium">File</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Size</th>
                  <th className="px-4 py-3 font-medium">Applies to</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {attachedAssets.map((asset) => (
                  <tr key={asset.attachmentId} className="border-b border-border last:border-0">
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">
                        {asset.label?.trim() || asset.fileName}
                      </div>
                      {asset.label?.trim() ? (
                        <div className="text-xs text-muted">{asset.fileName}</div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-muted">{asset.contentType}</td>
                    <td className="px-4 py-3 tabular-nums text-foreground">
                      {formatBytes(asset.sizeBytes)}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {asset.variantId == null ? "All variants" : `Variant #${asset.variantId}`}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canEdit ? (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setDetachTarget(asset)}
                        >
                          Detach
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canEdit ? (
        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
          <h2 className="text-base font-medium text-foreground">Attach from library</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            Library files are filtered to this product’s storefront (plus org-level uploads). Each file can be up to {limitLabel(MAX_FILE_BYTES)}.
          </p>

          {availableAssets.length === 0 ? (
            <EmptyState
              className="mt-4"
              title="No unattached files available"
              description="Upload a new file on the Delivery page, or detach one from another product if it should move here."
            />
          ) : (
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1">
                <Label htmlFor="attach-asset">Library file</Label>
                <Select
                  id="attach-asset"
                  value={selectedAssetId}
                  disabled={busy}
                  onChange={(event) => setSelectedAssetId(event.target.value)}
                >
                  <option value="">Choose a file</option>
                  {availableAssets.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {(asset.label?.trim() || asset.fileName) +
                        " · " +
                        formatBytes(asset.sizeBytes)}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                disabled={busy || !selectedAssetId}
                onClick={() =>
                  void (async () => {
                    if (!selectedAssetId) return;
                    setBusy(true);
                    setError(null);
                    setNotice(null);
                    try {
                      await attachAsset({
                        productId: product.id,
                        assetId: Number(selectedAssetId),
                      });
                      setSelectedAssetId("");
                      await refreshWithNotice("File attached.");
                    } catch (attachError) {
                      setError(publicErrorMessage(attachError, "Attach failed."));
                    } finally {
                      setBusy(false);
                    }
                  })()
                }
              >
                {busy ? "Working…" : "Attach file"}
              </Button>
            </div>
          )}

          {notice ? <p className="mt-4 text-sm text-success-text">{notice}</p> : null}
          {error ? <FieldError>{error}</FieldError> : null}
        </section>
      ) : null}

      <LicenceKeysSection product={product} variants={variants} canEdit={canEdit} />

      <ConfirmDialog
        open={detachTarget !== null}
        title="Detach this file from the product?"
        description="This only removes the product attachment. The uploaded file stays in your delivery library and any other products that use it keep their copy."
        confirmLabel="Detach file"
        busy={busy}
        onClose={() => setDetachTarget(null)}
        onConfirm={async () => {
          if (!detachTarget) return;
          setBusy(true);
          setError(null);
          setNotice(null);
          try {
            await detachAsset({ attachmentId: detachTarget.attachmentId });
            setDetachTarget(null);
            await refreshWithNotice("File detached.");
          } catch (detachError) {
            setError(publicErrorMessage(detachError, "Detach failed."));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
