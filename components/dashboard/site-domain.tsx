"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  connectDomain,
  disconnectDomain,
  verifyDomain,
  type DomainRecord,
  type SiteDomain,
} from "@/lib/api/domains";
import { EDITING_BLOCKED_COPY } from "@/lib/api/org";
import { ApiClientError, type Site } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label } from "@/components/ui/field";
import { LocalDate } from "@/components/ui/local-date";

/**
 * Custom domain settings for one storefront.
 *
 * The one thing this screen must never do is imply the domain is serving traffic
 * when it is not. Three states are shown separately because they fail
 * separately: **claimed** (typed, nothing routes), **verified** (ownership
 * proved, Markii will route it), and **pointing** (the merchant's DNS actually
 * sends traffic here). Only the last two together mean the storefront answers.
 */
export function SiteDomainCard({
  site,
  state,
  loadError,
  canEdit,
}: {
  site: Site;
  /** Fetched on the server, like every other panel here — see `lib/api/server.ts`. */
  state: SiteDomain | null;
  /** Non-null when the status could not be read. Never rendered as "no domain". */
  loadError?: string | null;
  /** `cms.write`, and no hold on the account. False shows the domain without its controls. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [input, setInput] = useState(state?.domain ?? site.customDomain ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      // The server re-reads DNS on refresh, so the panel reflects a fresh lookup
      // rather than the optimistic outcome of the call just made.
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
        <Label htmlFor="custom-domain">Custom domain</Label>
        <p className="mt-1.5 text-sm text-muted">
          Domain status could not be loaded, so nothing here is shown rather than shown wrong.{" "}
          {loadError}
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
      <div>
        <Label htmlFor="custom-domain">Custom domain</Label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <Input
            id="custom-domain"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="shop.example.com"
            disabled={!canEdit || busy || state?.status === "verified"}
          />
          {!canEdit ? null : state?.status === "verified" ? (
            <Button
              variant="ghost"
              className="shrink-0 whitespace-nowrap text-error-text"
              disabled={busy}
              onClick={() => setRemoveOpen(true)}
            >
              Remove
            </Button>
          ) : (
            <Button
              variant="secondary"
              className="shrink-0 whitespace-nowrap"
              disabled={busy || !input.trim()}
              onClick={() => run(() => connectDomain({ siteId: site.id, domain: input.trim() }))}
            >
              {state?.domain ? "Change domain" : "Connect domain"}
            </Button>
          )}
        </div>
      </div>

      {state && state.status === "none" ? (
        <p className="text-sm text-muted">
          This storefront is served at{" "}
          <span className="text-foreground">{site.storefrontUrl}</span>. Connect a domain you own to
          serve it from your own address.
        </p>
      ) : null}

      {state && state.status !== "none" ? (
        <>
          <DomainState state={state} />
          <RecordTable records={state.records} />
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => run(() => verifyDomain({ siteId: site.id }))}
              >
                {busy ? "Checking…" : "Check DNS"}
              </Button>
              {state.status !== "verified" ? (
                <Button
                  variant="ghost"
                  className="text-error-text"
                  disabled={busy}
                  onClick={() => setRemoveOpen(true)}
                >
                  Remove
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {canEdit ? null : <p className="text-sm text-muted">{EDITING_BLOCKED_COPY}</p>}
      <FieldError>{error}</FieldError>

      <ConfirmDialog
        open={removeOpen}
        title="Remove this domain?"
        description={
          state?.status === "verified"
            ? "Traffic to this domain will stop reaching your storefront immediately. Existing links, search results, and agent citations pointing at it will break. The store stays reachable on its Markii address."
            : "This claim has not verified, so nothing is currently serving on it."
        }
        confirmLabel="Remove"
        danger
        busy={busy}
        onClose={() => setRemoveOpen(false)}
        onConfirm={async () => {
          setRemoveOpen(false);
          await run(() => disconnectDomain({ siteId: site.id }));
        }}
      />
    </section>
  );
}

/**
 * Ownership and pointing are reported as two lines, never merged into one tick.
 * A merchant who published the TXT record but not the CNAME has done half the
 * job, and a single "not working" would not tell them which half.
 */
function DomainState({ state }: { state: SiteDomain }) {
  const verified = state.status === "verified";
  return (
    <div className="space-y-1.5 text-sm">
      <p>
        <span className={verified ? "text-foreground" : "text-muted"}>
          {verified ? "✓" : "○"} Ownership
        </span>{" "}
        <span className="text-muted">
          {!verified ? (
            "not verified yet — publish the TXT record below, then check again"
          ) : state.verifiedAt ? (
            <>
              verified on <LocalDate value={state.verifiedAt} short />
            </>
          ) : (
            "verified"
          )}
        </span>
      </p>
      <p>
        <span className={state.pointsToMarkii ? "text-foreground" : "text-muted"}>
          {state.pointsToMarkii ? "✓" : "○"} DNS
        </span>{" "}
        <span className="text-muted">
          {state.pointsToMarkii
            ? "pointing to Markii"
            : "not pointing to Markii yet — traffic will not arrive until it does"}
        </span>
      </p>
      {/*
        The third line, and the one that actually decides whether the storefront
        answers. Only shown once ownership is proved, because Markii does not
        register a hostname with the platform before then — showing "not
        attached" on a pending claim would read as a failure when it is correct.
      */}
      {state.platform ? (
        <p>
          <span className={platformOk(state.platform) ? "text-foreground" : "text-muted"}>
            {platformOk(state.platform) ? "✓" : "○"} Serving
          </span>{" "}
          <span className="text-muted">{platformNote(state.platform)}</span>
        </p>
      ) : null}
      {state.inUseElsewhere ? (
        <p className="text-warning-text">
          Another Markii store uses this domain today. Once your TXT record is found, the domain moves here and
          that store is disconnected from it.
        </p>
      ) : null}
      {state.problem ? <p className="text-muted">{state.problem}</p> : null}
      {state.lookupProblem ? (
        <p className="text-muted">
          DNS could not be read just now, so this may be out of date. {state.lookupProblem}
        </p>
      ) : null}
    </div>
  );
}

/** Only a domain the platform has accepted *and* is not flagging can serve. */
function platformOk(p: NonNullable<SiteDomain["platform"]>): boolean {
  return p.configured && p.registered === true && p.misconfigured !== true;
}

/**
 * Whose problem it is, in the merchant's terms.
 *
 * `configured: false` is **Markii's** — the merchant has done everything right
 * and cannot fix a missing platform credential, so it must not read as a task
 * for them. That distinction is the same one `customerEmail.code` draws on the
 * email screen, and for the same reason.
 */
function platformNote(p: NonNullable<SiteDomain["platform"]>): string {
  if (!p.configured) {
    return "Markii has not finished connecting this domain on its side. Nothing for you to do — we are on it.";
  }
  if (p.registered === false) return p.problem ?? "not attached to Markii's hosting yet";
  if (p.registered === null) return p.problem ?? "could not be checked just now";
  if (p.misconfigured === true) {
    return "attached, but the hosting platform still cannot see your DNS — this usually clears within the hour";
  }
  return "your storefront answers on this domain, over HTTPS";
}

function RecordTable({ records }: { records: DomainRecord[] }) {
  if (records.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-[var(--radius-control)] border border-border">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            <th className="px-3 py-2 font-normal">Type</th>
            <th className="px-3 py-2 font-normal">Name</th>
            <th className="px-3 py-2 font-normal">Value</th>
            <th className="px-3 py-2 font-normal">Purpose</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={`${r.type}:${r.name}:${r.value}`} className="border-t border-border">
              <td className="px-3 py-2">{r.type}</td>
              <td className="break-all px-3 py-2 font-mono text-xs">{r.name}</td>
              <td className="break-all px-3 py-2 font-mono text-xs">{r.value}</td>
              <td className="px-3 py-2 text-muted">
                {r.purpose === "ownership" ? "Proves you own it" : "Sends traffic here"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
