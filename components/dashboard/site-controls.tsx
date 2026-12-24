"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteSite, deploySite, updateSite } from "@/lib/api/sites";
import { EDITING_BLOCKED_COPY } from "@/lib/api/org";
import { removalError } from "@/lib/api/memberships";
import {
  ApiClientError,
  THEME_IDS,
  THEME_LABELS,
  type Site,
  type ThemeId,
} from "@/lib/api/types";
import { THEMES } from "@markii/renderer/themes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Label } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";

export function SiteControls({
  site,
  canEdit,
}: {
  site: Site;
  /** `cms.write`, and no hold on the account. False shows the settings read-only. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(site);
  const [error, setError] = useState<string | null>(null);
  const [hostProblem, setHostProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  async function patch(body: Parameters<typeof updateSite>[1]) {
    setBusy(true);
    setError(null);
    try {
      const next = await updateSite(current.slug, body);
      setCurrent(next);
      if (next.slug !== current.slug) {
        router.replace(`/dashboard/websites/${next.slug}`);
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    setError(null);
    setHostProblem(null);
    try {
      const deployed = await deploySite(current.slug);
      setCurrent((prev) => ({
        ...prev,
        status: deployed.status,
        storefrontUrl: deployed.storefrontUrl,
      }));
      if (!deployed.hostAttached) {
        setHostProblem(
          deployed.hostProblem ??
            "The site is live, but its Markii address is not reachable yet. Try deploying again.",
        );
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Deploy failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset disabled={!canEdit} className="min-w-0 space-y-6">
      {canEdit ? null : <p className="text-sm text-muted">{EDITING_BLOCKED_COPY}</p>}
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
        <Label htmlFor="theme-id">Storefront theme</Label>
        <select
          id="theme-id"
          className="mt-1.5 w-full cursor-pointer rounded-[var(--radius-control)] border border-border bg-surface px-3 py-2.5 text-sm text-foreground disabled:cursor-not-allowed"
          value={current.themeId ?? "studio"}
          disabled={busy}
          onChange={(e) =>
            void patch({ themeId: e.target.value as ThemeId })
          }
        >
          {THEME_IDS.map((id) => (
            <option key={id} value={id}>
              {THEME_LABELS[id]} — {THEMES[id].description}
            </option>
          ))}
        </select>
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-surface px-5">
        <Toggle
          label="Agent discovery"
          description="Serve llms.txt and agent.md for crawlers."
          checked={current.agentDiscovery}
          disabled={busy}
          onChange={(agentDiscovery) => patch({ agentDiscovery })}
        />
        <div className="border-t border-border">
          <Toggle
            label="Purchases"
            description="Allow checkout on this storefront."
            checked={current.purchasesEnabled}
            disabled={busy}
            onChange={(purchasesEnabled) => patch({ purchasesEnabled })}
          />
        </div>
        <div className="border-t border-border">
          <Toggle
            label="Indexed"
            description="Include this site in sitemaps and allow indexing."
            checked={current.indexed}
            disabled={busy}
            onChange={(indexed) => patch({ indexed })}
          />
        </div>
        <div className="border-t border-border">
          <Toggle
            label="Card payments (Stripe)"
            description="Offer card checkout on this storefront when Stripe can accept payments."
            checked={current.paymentProviders.stripe}
            disabled={busy}
            onChange={(stripe) =>
              patch({
                paymentProviders: { ...current.paymentProviders, stripe },
              })
            }
          />
        </div>
        {current.paymentProviders.stripe ? (
          <div className="border-t border-border">
            <Toggle
              label="AI agents can pay by card"
              description="Tell AI agents they may complete card checkout for their customers. When off, your store asks them to send the customer a link to pay instead. This is a request: Markii can’t always tell an agent from a person."
              checked={current.paymentProviders.agentCheckout !== false}
              disabled={busy}
              onChange={(agentCheckout) =>
                patch({
                  paymentProviders: { ...current.paymentProviders, agentCheckout },
                })
              }
            />
          </div>
        ) : null}
        <div className="border-t border-border">
          <Toggle
            label="x402 payments"
            description="Offer USDC checkout when a wallet is connected in Payments. It runs on a test network for now, so no real money is paid."
            checked={current.paymentProviders.x402}
            disabled={busy}
            onChange={(x402) =>
              patch({
                paymentProviders: { ...current.paymentProviders, x402 },
              })
            }
          />
        </div>
        <div className="border-t border-border">
          {/*
            Opt-in, and the copy says whose mail it is. Enabling this sends from
            the merchant's own domain to their customers and lands on their
            sending reputation — so it stays off until they choose it, and the
            description has to make that ownership obvious rather than reading
            like a Markii feature they are switching on.
          */}
          <Toggle
            label="Abandoned cart emails"
            description="Email shoppers once if they leave items behind. Sent from your store, an hour after they stop."
            checked={current.abandonedCartEmails}
            disabled={busy}
            onChange={(abandonedCartEmails) => patch({ abandonedCartEmails })}
          />
        </div>
      </section>

      {/*
        The custom domain used to be a field on this form. It is not one any
        more: it needs proof of ownership before anything routes, which is a
        flow rather than a value. `SiteDomainCard` is rendered by the page,
        beside this, so its DNS read happens on the server.
      */}

      {canEdit ? (
        <section className="flex flex-wrap gap-2">
          {current.status !== "live" ? (
            <Button disabled={busy} onClick={() => void publish()}>
              Deploy live
            </Button>
          ) : (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPauseOpen(true)}
            >
              Pause website
            </Button>
          )}
          {hostProblem ? (
            <Button variant="secondary" disabled={busy} onClick={() => void publish()}>
              Retry host attach
            </Button>
          ) : null}
          {current.status === "paused" ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => patch({ status: "live" })}
            >
              Resume
            </Button>
          ) : null}
          <Button
            variant="ghost"
            className="text-error-text"
            disabled={busy}
            onClick={() => setDeleteOpen(true)}
          >
            Delete
          </Button>
        </section>
      ) : null}

      {hostProblem ? (
        <p className="rounded-[var(--radius-control)] bg-warning-bg px-3 py-2 text-sm leading-6 text-warning-text">
          {hostProblem} The storefront address will fail TLS until this succeeds — do not share it
          yet.
        </p>
      ) : null}

      <FieldError>{error}</FieldError>

      <ConfirmDialog
        open={pauseOpen}
        title="Pause this website?"
        description="The storefront goes offline. Checkout, downloads and membership renewals pause until you resume. Subscriptions are not cancelled."
        confirmLabel="Pause"
        busy={busy}
        onClose={() => setPauseOpen(false)}
        onConfirm={async () => {
          setPauseOpen(false);
          await patch({ status: "paused" });
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this website?"
        description={`Deleting ${current.name} permanently removes its categories, products, traffic and memberships. Recurring subscriptions are cancelled immediately without refunding past payments. Order history is kept.`}
        confirmLabel="Delete"
        danger
        busy={busy}
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          setError(null);
          try {
            await deleteSite(current.slug);
            router.push("/dashboard/websites");
            router.refresh();
          } catch (err) {
            setError(removalError(err, "Delete failed."));
            setBusy(false);
            setDeleteOpen(false);
          }
        }}
      />
    </fieldset>
  );
}
