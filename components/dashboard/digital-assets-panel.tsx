"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  deleteAsset,
  replaceAsset,
  type DigitalAsset,
  type DigitalAssetList,
  type StorageQuotaExceeded,
  uploadDigitalAsset,
} from "@/lib/api/delivery";
import { ApiClientError } from "@/lib/api/types";
import { isConfigurationRequired } from "@/lib/api/planned";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { MAX_FILE_BYTES, limitLabel } from "@/lib/upload-limits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldError, Input, Label } from "@/components/ui/field";
import { LocalDate } from "@/components/ui/local-date";

type SiteOption = { id: number; name: string };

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

function UsageCard({
  label,
  used,
  limit,
  note,
}: {
  label: string;
  used: number;
  limit: number | null;
  note: string;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
      <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted">{label}</p>
      <p className="mt-2 text-lg font-semibold tracking-tight text-foreground">
        {formatBytes(used)}
      </p>
      <p className="mt-1 text-sm text-muted">
        {limit == null ? "No allowance on record" : `of ${formatBytes(limit)}`}
      </p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </div>
  );
}

export function DigitalAssetsPanel({
  initial,
  sites,
  selectedSiteId,
  reachesAllStores = true,
  canEdit,
}: {
  initial: DigitalAssetList;
  sites: SiteOption[];
  selectedSiteId: number | null;
  reachesAllStores?: boolean;
  /** `catalog.write`, and no hold on the account. False lists the files without upload or delete. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial.items);
  const [usage, setUsage] = useState(initial.usage);
  const [label, setLabel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  /** 0–100 while a file is being sent, null otherwise. */
  const [progress, setProgress] = useState<number | null>(null);
  const sending = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DigitalAsset | null>(null);
  /** The file being replaced, and the newer one once it is picked. */
  const [replaceTarget, setReplaceTarget] = useState<DigitalAsset | null>(null);
  const [replacement, setReplacement] = useState<File | null>(null);
  const [configurationRequired, setConfigurationRequired] = useState(false);

  const siteNameById = useMemo(() => new Map(sites.map((site) => [site.id, site.name])), [sites]);
  const uploadSiteId =
    selectedSiteId ?? (!reachesAllStores && sites.length === 1 ? (sites[0]?.id ?? null) : null);
  const canUpload = reachesAllStores || uploadSiteId != null;
  const uploading = progress !== null;

  // Closing the page ends an upload, and a large one may be an hour in.
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);
  useEffect(() => () => sending.current?.abort(), []);

  /** Sends one file with the progress bar showing. Null when it was canceled or refused, and says why. */
  async function sendFile(picked: File, opts: { siteId?: number; label?: string }) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setConfigurationRequired(false);
    setProgress(0);
    const controller = new AbortController();
    sending.current = controller;
    try {
      const uploaded = await uploadDigitalAsset(picked, { ...opts, onProgress: setProgress, signal: controller.signal });
      setUsage(uploaded.usage);
      return uploaded;
    } catch (uploadError) {
      if (controller.signal.aborted) {
        setNotice("Upload canceled.");
        return null;
      }
      setConfigurationRequired(isConfigurationRequired(uploadError));
      const message = publicErrorMessage(uploadError, "Upload failed.");
      // A storage-quota refusal says what to do about it; show that too.
      const resolution =
        uploadError instanceof ApiClientError && uploadError.code === "QUOTA_EXCEEDED"
          ? (uploadError.details as StorageQuotaExceeded | undefined)?.resolution
          : undefined;
      setError(resolution ? `${message} ${resolution}` : message);
      return null;
    } finally {
      setProgress(null);
      setBusy(false);
    }
  }

  async function replaceWith(target: DigitalAsset, picked: File) {
    setReplaceTarget(null);
    setReplacement(null);
    const uploaded = await sendFile(picked, { siteId: target.siteId ?? undefined });
    if (!uploaded) return;
    setBusy(true);
    try {
      const { activeGrants, ...now } = (await replaceAsset({ assetId: target.id, newAssetId: uploaded.id })).result!;
      setItems((prev) => prev.map((a) => (a.id === target.id ? { ...a, ...now } : a)));
      setUsage((u) => ({ ...u, storageBytes: Math.max(0, u.storageBytes - target.sizeBytes) }));
      setNotice(
        `${target.fileName} replaced with ${now.fileName}.` +
          (activeGrants > 0 ? ` ${activeGrants === 1 ? "1 past purchase now downloads" : `${activeGrants} past purchases now download`} the new file.` : ""),
      );
      router.refresh();
    } catch (replaceError) {
      // It is uploaded, so it is listed as the separate file it still is.
      setItems((prev) => [...prev, uploaded]);
      setError(`${publicErrorMessage(replaceError, "The file could not be replaced.")} The new file was uploaded as a separate one.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-foreground">Upload files</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Files stay private and are delivered from per-purchase download grants. This screen
              never shows a durable URL.
            </p>
          </div>
          {canEdit ? (
            <Badge variant="info">
              {uploadSiteId != null
                ? "Filtered to one storefront"
                : reachesAllStores
                  ? "Org-level scope"
                  : "Pick a storefront"}
            </Badge>
          ) : null}
        </div>

        {!canEdit ? (
          <p className="mt-5 text-sm text-muted">
            Uploading and deleting files is unavailable for your role or while account writes are on hold.
          </p>
        ) : canUpload ? (
        <>
        <form
          className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!file) {
              setError("Choose a file to upload.");
              return;
            }
            const uploaded = await sendFile(file, { siteId: uploadSiteId ?? undefined, label: label.trim() || undefined });
            if (!uploaded) return;
            setItems((prev) => [...prev, uploaded]);
            setLabel("");
            setFile(null);
            if (fileInput.current) fileInput.current.value = "";
            setNotice(`${uploaded.fileName} uploaded.`);
            router.refresh();
          }}
        >
          <div className="min-w-0 flex-1">
            <Label htmlFor="digital-asset-file">File</Label>
            <Input
              id="digital-asset-file"
              ref={fileInput}
              type="file"
              disabled={busy}
              aria-describedby="digital-asset-limits"
              onChange={(event) => {
                const picked = event.target.files?.[0] ?? null;
                setFile(picked);
                setError(
                  picked && picked.size > MAX_FILE_BYTES
                    ? `Files can be up to ${limitLabel(MAX_FILE_BYTES)} each. This one is ${formatBytes(picked.size)}.`
                    : null,
                );
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <Label htmlFor="digital-asset-label">Label (optional)</Label>
            <Input
              id="digital-asset-label"
              value={label}
              disabled={busy}
              placeholder="Workbook, ZIP, source files…"
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy || !file || file.size > MAX_FILE_BYTES}>
            {busy ? "Uploading…" : "Upload asset"}
          </Button>
        </form>

        {uploading ? (
          <div className="mt-4 flex items-center gap-3">
            <div
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.floor(progress)}
              className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-hover"
            >
              <div className="h-2 rounded-full bg-brand" style={{ width: `${progress}%` }} />
            </div>
            <span className="w-10 text-right text-sm tabular-nums text-foreground">{Math.floor(progress)}%</span>
            <Button type="button" variant="ghost" onClick={() => sending.current?.abort()}>
              Cancel
            </Button>
          </div>
        ) : null}

        <p id="digital-asset-limits" className="mt-3 text-sm leading-6 text-foreground">
          Any file type, up to {limitLabel(MAX_FILE_BYTES)} each.
          {usage.quota
            ? ` Your plan stores ${limitLabel(usage.quota.storageBytes)} in all, with ${formatBytes(
                Math.max(0, usage.quota.storageBytes - usage.storageBytes),
              )} left.`
            : null}{" "}
          Large files take a while, so keep this page open until the upload finishes.
        </p>
        <p className="mt-1 text-xs leading-5 text-muted">
          {reachesAllStores
            ? "Uploads use the current site filter. With no site selected, the asset is stored at the organization level and can be attached across storefronts."
            : "Uploads attach to the selected storefront."}
        </p>
        </>
        ) : (
          <p className="mt-5 text-sm leading-6 text-muted">
            Uploading without a storefront shares the file with every store. Pick a storefront
            above, or ask someone with access to all stores.
          </p>
        )}
        {configurationRequired ? (
          <p className="mt-3 rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-sm text-warning-text">
            This deployment needs additional platform configuration before files can be stored.
          </p>
        ) : null}
        {notice ? <p className="mt-3 text-sm text-success-text">{notice}</p> : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <UsageCard
          label="Storage"
          used={usage.storageBytes}
          limit={usage.quota?.storageBytes ?? null}
          note="Uploads that would go over your plan's allowance are refused. Stored files keep serving."
        />
        <UsageCard
          label="Delivery this month"
          used={usage.deliveryBytes}
          limit={usage.quota?.deliveryBytes ?? null}
          note="Shown for reference. Downloads are never blocked or billed on this figure."
        />
      </section>
      <p className="text-xs text-muted">
        Delivery counts bytes authorised for download in the current calendar month, not bytes
        proved delivered. Each download link has a daily fair-use limit, so a link shared publicly
        cannot be downloaded without end.
      </p>

      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-foreground">Uploaded assets</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Storage counts against your plan&apos;s allowance. Nothing here reveals a file URL.
            </p>
          </div>
          <Badge variant="neutral">
            {items.length === 1 ? "1 asset" : `${items.length} assets`}
          </Badge>
        </div>

        {items.length === 0 ? (
          <EmptyState
            className="mt-4"
            title="No digital assets yet"
            description="Upload the files you sell here, then attach them to products from the product editor."
          />
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-border">
                  <th className="px-4 py-3 font-medium">File</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Size</th>
                  <th className="px-4 py-3 font-medium">Scope</th>
                  <th className="px-4 py-3 font-medium">Uploaded</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {items.map((asset) => (
                  <tr key={asset.id} className="border-b border-border last:border-0">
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
                      {asset.siteId == null
                        ? "All storefronts"
                        : (siteNameById.get(asset.siteId) ?? `Store #${asset.siteId}`)}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      <LocalDate value={asset.createdAt} short />
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!canEdit ? null : asset.siteId != null || reachesAllStores ? (
                        <>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          aria-label={`Replace ${asset.fileName}`}
                          onClick={() => {
                            setReplaceTarget(asset);
                            setReplacement(null);
                            setError(null);
                            setNotice(null);
                          }}
                        >
                          Replace
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-error-text"
                          disabled={busy}
                          onClick={() => {
                            setDeleteTarget(asset);
                            setError(null);
                            setNotice(null);
                          }}
                        >
                          Delete
                        </Button>
                        </>
                      ) : (
                        <span className="text-xs text-muted">
                          Shared — detach it from a product instead
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={replaceTarget !== null}
        title={`Replace ${replaceTarget?.fileName ?? "this file"}?`}
        description="Products keep selling it, and everyone who already bought it gets the new version from the link they have. We do not email them. The old file is deleted, and this cannot be undone."
        confirmLabel="Upload and replace"
        busy={busy}
        confirmDisabled={!replacement || replacement.size > MAX_FILE_BYTES}
        onClose={() => setReplaceTarget(null)}
        onConfirm={() => {
          if (replaceTarget && replacement) void replaceWith(replaceTarget, replacement);
        }}
      >
        <div className="mt-4">
          <Label htmlFor="replacement-file">New file</Label>
          <Input
            id="replacement-file"
            type="file"
            aria-describedby="replacement-limits"
            onChange={(event) => setReplacement(event.target.files?.[0] ?? null)}
          />
          <p id="replacement-limits" className="mt-2 text-xs leading-5 text-muted">
            Any file type, up to {limitLabel(MAX_FILE_BYTES)}. Your plan needs room for both files until the old one is deleted.
          </p>
          {replacement && replacement.size > MAX_FILE_BYTES ? (
            <FieldError>{`Files can be up to ${limitLabel(MAX_FILE_BYTES)} each. This one is ${formatBytes(replacement.size)}.`}</FieldError>
          ) : null}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this file?"
        description="Anyone who bought it can no longer download it. To give them a newer version, replace the file instead. To only stop selling it, detach it from the product. This cannot be undone."
        confirmLabel="Delete file"
        danger
        busy={busy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setBusy(true);
          setError(null);
          setNotice(null);
          try {
            await deleteAsset({ assetId: deleteTarget.id });
            setItems((prev) => prev.filter((asset) => asset.id !== deleteTarget.id));
            setNotice(`${deleteTarget.fileName} deleted.`);
            setDeleteTarget(null);
            router.refresh();
          } catch (deleteError) {
            setError(publicErrorMessage(deleteError, "Delete failed."));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
