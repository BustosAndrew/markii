"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ShoppingBag } from "lucide-react";
import {
  disconnectIntegration,
  putGoogle,
  syncGoogle,
  type GoogleSyncPage,
  type IntegrationsResponse,
} from "@/lib/api/integrations";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Textarea } from "@/components/ui/field";
import { LocalDateTime } from "@/components/ui/local-date";

/** What a sync has done so far, added up across its pages. */
type SyncRun = Omit<GoogleSyncPage, "nextCursor"> & { nextCursor: number | null; done: boolean };

const PROBLEMS_SHOWN = 10;

function addPage(run: SyncRun | null, page: GoogleSyncPage): SyncRun {
  const skipped = new Map((run?.skipped ?? []).map((s) => [s.reason, s.count]));
  for (const s of page.skipped) skipped.set(s.reason, (skipped.get(s.reason) ?? 0) + s.count);
  return {
    synced: (run?.synced ?? 0) + page.synced,
    failed: (run?.failed ?? 0) + page.failed,
    skipped: [...skipped].map(([reason, count]) => ({ reason, count })),
    problems: [...(run?.problems ?? []), ...page.problems].slice(0, PROBLEMS_SHOWN),
    stopped: page.stopped,
    total: page.total,
    nextCursor: page.nextCursor,
    done: page.nextCursor === null,
  };
}

export function IntegrationsPanel({
  initial,
  defaultCountry,
  blocked,
}: {
  initial: IntegrationsResponse;
  /** The organization's own country, offered until one is chosen here. */
  defaultCountry: string;
  /** Why this person cannot change it, shown in place of the controls. Null when they can. */
  blocked: string | null;
}) {
  const canEdit = blocked === null;
  const router = useRouter();
  const [google, setGoogle] = useState(initial.google);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [run, setRun] = useState<SyncRun | null>(null);
  const [syncing, setSyncing] = useState(false);

  const googleJsonRef = useRef<HTMLTextAreaElement>(null);

  async function refresh() {
    router.refresh();
  }

  const connected = google.status === "connected";
  /** A run that stopped part way carries on from there; anything else starts again. */
  const resumable = run !== null && !run.done;

  async function sync() {
    setBusy(true);
    setSyncing(true);
    setError(null);
    let current = resumable ? run : null;
    setRun(current);
    try {
      do {
        const page = await syncGoogle(current?.nextCursor ?? undefined);
        current = addPage(current, page);
        setRun(current);
      } while (!current.done && !current.stopped);
      await refresh();
    } catch (err) {
      setError(publicErrorMessage(err, "Sync failed."));
    } finally {
      setBusy(false);
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-6">
      <p className="text-sm leading-6 text-muted">
        Catalog and product feeds. Card payments (Stripe) are under{" "}
        <Link href="/dashboard/payments" className="font-medium text-brand hover:text-brand-hover">
          Payments
        </Link>
        .
      </p>

      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 gap-3">
            <span
              aria-hidden
              className={`flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] ${
                connected ? "bg-brand/10 text-brand" : "bg-hover text-muted"
              }`}
            >
              <ShoppingBag className="size-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Google Merchant Center
              </h2>
              <p className="mt-1 text-sm text-muted">
                Lists products from all your live stores on Google. Press Sync products once, and
                Markii sends them again every day so prices and stock stay right.
              </p>
              {google.message ? (
                <p className={`mt-2 text-sm ${google.status === "error" ? "text-error-text" : "text-foreground"}`}>
                  {google.message}
                </p>
              ) : null}
            </div>
          </div>
          <Badge
            variant={
              google.status === "connected"
                ? "success"
                : google.status === "error"
                  ? "error"
                  : "neutral"
            }
          >
            {google.status === "connected"
              ? "Connected"
              : google.status === "error"
                ? "Error"
                : "Not connected"}
          </Badge>
        </div>

        {google.status === "connected" && google.merchantId ? (
          <p className="mb-3 text-sm text-muted">
            Merchant ID {google.merchantId}
            {google.country ? ` · selling in ${google.country}` : ""}
            {google.lastSyncAt ? (
              <>
                {" "}
                · last sync <LocalDateTime value={google.lastSyncAt} short />
              </>
            ) : null}
          </p>
        ) : null}

        {canEdit ? (
        <>
        <GoogleForm
          jsonRef={googleJsonRef}
          busy={busy}
          connected={connected}
          initialMerchantId={google.merchantId ?? ""}
          initialCountry={google.country ?? defaultCountry}
          onSave={async (body) => {
            setBusy(true);
            setError(null);
            setRun(null);
            try {
              const next = await putGoogle(body);
              setGoogle(next);
              await refresh();
            } catch (err) {
              setError(publicErrorMessage(err, "Save failed."));
            } finally {
              if (googleJsonRef.current) googleJsonRef.current.value = "";
              setBusy(false);
            }
          }}
        />

        <div className="mt-3 flex flex-wrap gap-2">
          {google.status === "connected" ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => void sync()}
              >
                {syncing ? "Syncing…" : resumable ? "Continue sync" : "Sync products"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="text-error-text"
                disabled={busy}
                onClick={() => setDisconnectOpen(true)}
              >
                Disconnect
              </Button>
            </>
          ) : null}
        </div>
        {run ? <SyncReport run={run} syncing={syncing} /> : null}
        </>
        ) : (
          <p className="text-sm text-muted">{blocked}</p>
        )}
      </section>

      <FieldError>{error}</FieldError>

      <ConfirmDialog
        open={disconnectOpen}
        title="Disconnect Google Merchant Center?"
        description="You can’t sync until you reconnect. The daily sync stops, and products already on Google leave within 14 days. Nothing in Markii changes."
        confirmLabel="Disconnect"
        danger
        busy={busy}
        onClose={() => setDisconnectOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          setError(null);
          try {
            await disconnectIntegration("google");
            setGoogle({
              status: "not_connected",
              merchantId: null,
              country: null,
              lastSyncAt: null,
            });
            setDisconnectOpen(false);
            await refresh();
          } catch (err) {
            setError(publicErrorMessage(err, "Disconnect failed."));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

function SyncReport({ run, syncing }: { run: SyncRun; syncing: boolean }) {
  const skipped = run.skipped.reduce((n, s) => n + s.count, 0);
  const handled = run.synced + run.failed + skipped;
  return (
    <div role="status" className="mt-3 space-y-2 text-sm text-muted">
      <p className="text-foreground">
        {run.done
          ? run.total === 0
            ? "Nothing to send: no live store has a product switched on."
            : `Finished. ${run.synced} of ${run.total} products sent to Google.`
          : `${syncing ? "Sending" : "Stopped after"} ${handled} of ${run.total} products.`}
      </p>
      {run.stopped ? <p className="text-error-text">{run.stopped}</p> : null}
      {run.done && run.synced > 0 ? <p>Google reviews products before showing them. Check their status in Merchant Center.</p> : null}
      {skipped > 0 ? (
        <div>
          <p>Left out:</p>
          <ul className="list-disc pl-5">
            {run.skipped.map((s) => (
              <li key={s.reason}>
                {s.reason}: {s.count}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {run.failed > 0 ? (
        <div>
          <p className="text-error-text">Google refused {run.failed}:</p>
          <ul className="list-disc pl-5">
            {run.problems.map((p) => (
              <li key={p.productId}>
                {p.name}: {p.message}
              </li>
            ))}
            {run.failed > run.problems.length ? <li>and {run.failed - run.problems.length} more</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function GoogleForm({
  busy,
  connected,
  initialMerchantId,
  initialCountry,
  onSave,
  jsonRef,
}: {
  busy: boolean;
  connected: boolean;
  initialMerchantId: string;
  initialCountry: string;
  onSave: (body: Parameters<typeof putGoogle>[0]) => Promise<void>;
  jsonRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const [merchantId, setMerchantId] = useState(initialMerchantId);
  const [country, setCountry] = useState(initialCountry);
  const [developerEmail, setDeveloperEmail] = useState("");
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        const serviceAccountJson = jsonRef.current?.value?.trim() ?? "";
        void onSave({
          merchantId: merchantId.trim(),
          country: country.trim().toUpperCase(),
          ...(developerEmail.trim() ? { developerEmail: developerEmail.trim() } : {}),
          ...(serviceAccountJson ? { serviceAccountJson } : {}),
        });
      }}
    >
      <div>
        <Label htmlFor="merchant-id">Merchant ID</Label>
        <Input
          id="merchant-id"
          value={merchantId}
          onChange={(e) => setMerchantId(e.target.value)}
          placeholder="123456"
          inputMode="numeric"
          autoComplete="off"
          required
        />
      </div>
      <div>
        <Label htmlFor="google-country">Country you sell in (two letters, like US)</Label>
        <Input
          id="google-country"
          value={country}
          maxLength={2}
          onChange={(e) => setCountry(e.target.value.toUpperCase())}
          autoComplete="off"
          required
        />
        <p className="mt-1.5 text-sm text-muted">
          Google shows your products to shoppers there. Each store’s products are sent in that store’s
          own language and currency.
        </p>
      </div>
      <div>
        <Label htmlFor="google-developer-email">Google account email</Label>
        <Input
          id="google-developer-email"
          type="email"
          value={developerEmail}
          onChange={(e) => setDeveloperEmail(e.target.value)}
          autoComplete="off"
          required={!connected}
        />
        <p className="mt-1.5 text-sm text-muted">
          Google asks for this once, to register your project. It sends notices about the connection
          there and may email an invitation to accept.
        </p>
      </div>
      <div>
        <Label htmlFor="sa-json">Service account JSON</Label>
        <Textarea
          id="sa-json"
          ref={jsonRef}
          rows={5}
          placeholder={connected ? "Leave empty to keep the current key" : '{"type":"service_account",…}'}
          autoComplete="off"
          spellCheck={false}
          required={!connected}
          className="font-mono text-xs"
        />
        <p className="mt-1.5 text-sm text-muted">
          From a Google Cloud project with the Merchant API switched on. Give the service account admin
          access in Merchant Center, where your website must be verified.
        </p>
      </div>
      <Button type="submit" disabled={busy}>
        {connected ? "Update connection" : "Connect Google"}
      </Button>
    </form>
  );
}
