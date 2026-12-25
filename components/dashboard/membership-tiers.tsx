"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { listCustomers, type Customer } from "@/lib/api/commerce";
import {
  createMembershipTier,
  deleteMembershipTier,
  grantMembership,
  previewTierDeletion,
  removalError,
  revokeMembership,
  updateMembershipTier,
  type MembershipTier,
  type TierDeletion,
} from "@/lib/api/memberships";
import { ApiClientError } from "@/lib/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldError, Input, Label, Select } from "@/components/ui/field";

type SiteOption = { id: number; name: string };

const validGrace = (days: string) => /^\d{1,2}$/.test(days) && Number(days) <= 30;

function storeName(sites: SiteOption[], siteId: number) {
  return sites.find((site) => site.id === siteId)?.name ?? `Store ${siteId}`;
}

function tierGatesContentMessage(err: unknown, name: string): string {
  if (!(err instanceof ApiClientError)) return "That did not work.";
  const details = err.details;
  if (!details || typeof details !== "object" || Array.isArray(details)) return err.message;
  if ((details as { reason?: string }).reason !== "tier_gates_content")
    return removalError(err, err.message);
  const posts = Number((details as { posts?: unknown }).posts) || 0;
  const pages = Number((details as { pages?: unknown }).pages) || 0;
  const bits: string[] = [];
  if (posts > 0) bits.push(`${posts} post${posts === 1 ? "" : "s"}`);
  if (pages > 0) bits.push(`${pages} page${pages === 1 ? "" : "s"}`);
  if (bits.length === 0) return err.message;
  return `${name} still gates ${bits.join(" and ")}. Make them public or move them first.`;
}

export function MembershipTiers({
  tiers,
  sites,
  selectedSiteId,
  canEdit,
}: {
  tiers: MembershipTier[];
  sites: SiteOption[];
  selectedSiteId: number | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<(TierDeletion & { name: string; siteId: number }) | null>(null);
  const [editing, setEditing] = useState<{ id: number; name: string; description: string; graceDays: string } | null>(
    null,
  );

  const [name, setName] = useState("");
  const [siteId, setSiteId] = useState<number | null>(selectedSiteId ?? sites[0]?.id ?? null);

  async function reviewDeletion(tier: MembershipTier) {
    setBusy(`review-${tier.id}`);
    setError(null);
    try {
      const { ok, dryRun, result } = await previewTierDeletion(tier.id);
      if (!ok || !dryRun || result?.id !== tier.id || !Number.isInteger(result.renewalsEnded)) {
        throw new Error("Missing tier preview");
      }
      setRemoving({ ...result, name: tier.name, siteId: tier.siteId });
    } catch (err) {
      setError(tierGatesContentMessage(err, tier.name));
    } finally {
      setBusy(null);
    }
  }

  async function run(key: string, fn: () => Promise<unknown>, fail?: (err: unknown) => string) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError(
        fail ? fail(err) : err instanceof ApiClientError ? err.message : "That did not work.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-base font-medium text-foreground">Tiers</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          A tier can unlock products, posts and pages. Sell access through a product or grant it
          manually. Active members include people with paid time left, even if they’ve stopped renewing.
        </p>
        <details className="mt-2 text-sm leading-6 text-muted">
          <summary className="cursor-pointer font-medium text-foreground">
            What if a member subscribes again?
          </summary>
          <p className="mt-2 max-w-prose">
            Checkout checks Stripe before starting another subscription for the same tier.
            If the current one still renews, checkout blocks a second subscription. If it’s
            set to end, a new purchase adds access after the remaining paid time.
          </p>
        </details>

        {tiers.length === 0 ? (
          <EmptyState
            className="mt-4"
            title="No membership tiers yet"
            description={
              canEdit
                ? "Create a tier, then set a product to require it or to grant it."
                : "This store has no membership tiers."
            }
          />
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-border">
                  <th className="py-2 pr-4 font-medium">Tier</th>
                  <th className="py-2 pr-4 font-medium">Active members</th>
                  <th className="py-2 pr-4 font-medium">Ever held</th>
                  <th className="py-2 pr-4 font-medium">Gated products</th>
                  <th className="py-2 pr-4 font-medium">Sold by</th>
                  {canEdit ? <th className="py-2 font-medium" /> : null}
                </tr>
              </thead>
              <tbody>
                {tiers.map((t) => (
                  <tr key={t.id} className="border-b border-border last:border-0">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-foreground">{t.name}</div>
                      <div className="text-xs text-muted">
                        {storeName(sites, t.siteId)} · {t.handle} ·{" "}
                        {t.graceDays === 0
                          ? "no grace period"
                          : `${t.graceDays} day${t.graceDays === 1 ? "" : "s"}’ grace`}
                      </div>
                    </td>
                    <td className="py-3 pr-4 tabular-nums text-foreground">
                      {t.activeMemberCount}
                    </td>
                    <td className="py-3 pr-4 tabular-nums text-muted">{t.totalMemberCount}</td>
                    <td className="py-3 pr-4 tabular-nums text-foreground">
                      {t.gatedProductCount}
                    </td>
                    <td className="py-3 pr-4">
                      {/*
                        A tier nothing sells can only be granted by hand. Worth
                        showing, because it usually means a product is missing
                        its "grants" setting rather than that it was intended.
                      */}
                      {t.grantingProductCount > 0 ? (
                        <span className="tabular-nums text-foreground">
                          {t.grantingProductCount} product
                          {t.grantingProductCount === 1 ? "" : "s"}
                        </span>
                      ) : (
                        <Badge variant="neutral">Manual only</Badge>
                      )}
                    </td>
                    {canEdit ? (
                      <td className="whitespace-nowrap py-3 text-right">
                        <Button
                          variant="ghost"
                          disabled={busy !== null}
                          aria-label={`Edit ${t.name}`}
                          onClick={() =>
                            setEditing({
                              id: t.id,
                              name: t.name,
                              description: t.description ?? "",
                              graceDays: String(t.graceDays),
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() => void reviewDeletion(t)}
                        >
                          {busy === `review-${t.id}` ? "Checking…" : "Delete"}
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {canEdit && editing ? (
          <form
            className="mt-5 flex flex-wrap items-end gap-2 border-t border-border pt-5"
            onSubmit={(e) => {
              e.preventDefault();
              const value = editing.name.trim();
              if (!value || !validGrace(editing.graceDays)) return;
              void run("edit", async () => {
                await updateMembershipTier({
                  tierId: editing.id,
                  name: value,
                  description: editing.description.trim() || null,
                  graceDays: Number(editing.graceDays),
                });
                setEditing(null);
              });
            }}
          >
            <div>
              <Label htmlFor="tier-edit-name">Tier name</Label>
              <Input
                id="tier-edit-name"
                value={editing.name}
                maxLength={120}
                disabled={busy !== null}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="mt-1.5 w-56"
              />
            </div>
            <div className="min-w-0">
              <Label htmlFor="tier-edit-description">Description (optional)</Label>
              <Input
                id="tier-edit-description"
                value={editing.description}
                maxLength={2000}
                disabled={busy !== null}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="mt-1.5 w-80 max-w-full"
              />
            </div>
            <div>
              <Label htmlFor="tier-edit-grace">Grace period (days)</Label>
              <Input
                id="tier-edit-grace"
                type="number"
                min={0}
                max={30}
                step={1}
                required
                aria-describedby="tier-edit-grace-hint"
                value={editing.graceDays}
                disabled={busy !== null}
                onChange={(e) => setEditing({ ...editing, graceDays: e.target.value })}
                className="mt-1.5 w-28"
              />
            </div>
            <Button
              type="submit"
              disabled={busy !== null || !editing.name.trim() || !validGrace(editing.graceDays)}
            >
              {busy === "edit" ? "Saving…" : "Save tier"}
            </Button>
            <Button variant="ghost" disabled={busy !== null} onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <p id="tier-edit-grace-hint" className="w-full max-w-prose text-xs leading-5 text-muted">
              How long a member keeps access when a renewal payment fails, from 0 to 30 days after the period
              they paid for. It ends sooner if the member cancels, or if Stripe gives up on the payment and ends the
              subscription. With 0, access stops as soon as the payment fails. A change applies to everyone in the
              tier straight away.
            </p>
          </form>
        ) : null}

        {canEdit ? (
          <form
            className="mt-5 flex flex-wrap items-end gap-2 border-t border-border pt-5"
            onSubmit={(e) => {
              e.preventDefault();
              const value = name.trim();
              if (!value || siteId === null) return;
              void run("create", async () => {
                await createMembershipTier({ siteId, name: value });
                setName("");
              });
            }}
          >
            <div>
              <Label htmlFor="tier-name">New tier</Label>
              <Input
                id="tier-name"
                value={name}
                placeholder="Gold"
                disabled={busy !== null}
                onChange={(e) => setName(e.target.value)}
                className="mt-1.5 w-56"
              />
            </div>
            <div>
              <Label htmlFor="tier-site">Store</Label>
              <Select
                id="tier-site"
                className="mt-1.5 w-56"
                value={siteId ?? ""}
                disabled={busy !== null}
                onChange={(e) => setSiteId(Number(e.target.value))}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" disabled={busy !== null || !name.trim() || siteId === null}>
              {busy === "create" ? "Creating…" : "Create tier"}
            </Button>
          </form>
        ) : null}

        {error ? <FieldError>{error}</FieldError> : null}
      </section>

      {canEdit && tiers.length > 0 ? (
        <GrantPanel
          key={tiers.map((t) => t.id).join(",")}
          tiers={tiers}
          sites={sites}
          onDone={() => router.refresh()}
        />
      ) : null}

      <ConfirmDialog
        open={canEdit && removing !== null}
        danger
        busy={busy?.startsWith("delete-") ?? false}
        title={removing ? `Delete ${removing.name} from ${storeName(sites, removing.siteId)}?` : ""}
        /*
          The consequence people do not expect: `requires_tier_id` is
          `on delete set null`, so deleting a tier makes every product behind it
          public. Nothing errors, and paid-for content is simply open.
        */
        description={
          removing
            ? `Membership records to remove: ${removing.membershipsRemoved}. Stripe subscriptions to cancel immediately: ${removing.renewalsEnded}. Past payments are not refunded. ` +
              (removing.productsUngated > 0
                ? `${removing.productsUngated} product${removing.productsUngated === 1 ? "" : "s"} will no longer require membership to buy.`
                : "No products require this tier.")
            : ""
        }
        confirmLabel="Delete tier"
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target) {
            void run(
              `delete-${target.id}`,
              async () => {
                await deleteMembershipTier({ tierId: target.id });
                if (editing?.id === target.id) setEditing(null);
              },
              (err) => tierGatesContentMessage(err, target.name),
            );
          }
        }}
      />
    </div>
  );
}

/**
 * Grant or revoke by hand — comping a member, fixing a guest checkout that could
 * not receive the membership it paid for, or ending one early.
 */
function GrantPanel({
  tiers,
  sites,
  onDone,
}: {
  tiers: MembershipTier[];
  sites: SiteOption[];
  onDone: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Customer[] | null>(null);
  const [tierId, setTierId] = useState<number>(tiers[0]?.id ?? 0);
  const [days, setDays] = useState("365");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Customer | null>(null);
  const tier = tiers.find((item) => item.id === tierId) ?? tiers[0];
  // A non-number becomes null in JSON, which would grant access without expiry.
  const durationDays = days.trim() === "" ? null : Number(days);
  const invalidDays =
    durationDays !== null && (!/^\d+$/.test(days.trim()) || durationDays < 1 || durationDays > 3650);

  async function act(key: string, fn: () => Promise<string | void>) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const done = await fn();
      if (done) {
        setNotice(done);
        onDone();
      }
    } catch (err) {
      setError(removalError(err, "That did not work."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <h2 className="text-base font-medium text-foreground">Grant or revoke</h2>
      <p className="mt-1 text-sm leading-6 text-muted">
        Choose a tier, then search its store for a customer. Extending starts from their current
        expiry, so renewing early never costs them unused time. Leave the duration empty for a
        membership that does not expire.
      </p>

      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act("search", async () => {
            setResults(null);
            const res = await listCustomers({
              siteId: tier.siteId,
              q: query.trim() || undefined,
              limit: 10,
            });
            setResults(res.items.filter((c) => c.siteId === tier.siteId));
          });
        }}
      >
        <div className="min-w-0">
          <Label htmlFor="grant-tier">Tier and store</Label>
          <Select
            id="grant-tier"
            className="mt-1.5 w-64 max-w-full"
            value={tier.id}
            disabled={busy !== null}
            onChange={(e) => {
              setTierId(Number(e.target.value));
              setResults(null);
              setNotice(null);
              setError(null);
            }}
          >
            {tiers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {storeName(sites, t.siteId)}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-0">
          <Label htmlFor="cust-q">Customer email</Label>
          <Input
            id="cust-q"
            value={query}
            placeholder="buyer@example.com"
            disabled={busy !== null}
            onChange={(e) => setQuery(e.target.value)}
            className="mt-1.5 w-64 max-w-full"
          />
        </div>
        <Button type="submit" variant="secondary" disabled={busy !== null}>
          {busy === "search" ? "Searching…" : "Search"}
        </Button>
      </form>

      {results !== null ? (
        results.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            No customer matched. A shopper only has a record once they have ordered or created an
            account at this store.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label htmlFor="grant-days">Days (blank = no expiry)</Label>
                <Input
                  id="grant-days"
                  value={days}
                  inputMode="numeric"
                  aria-invalid={invalidDays}
                  aria-describedby={invalidDays ? "grant-days-error" : undefined}
                  disabled={busy !== null}
                  onChange={(e) => setDays(e.target.value)}
                  className="mt-1.5 w-40"
                />
                {invalidDays ? (
                  <FieldError>
                    <span id="grant-days-error">Enter a whole number from 1 to 3,650 or leave blank.</span>
                  </FieldError>
                ) : null}
              </div>
            </div>

            <ul className="divide-y divide-border">
              {results.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{c.email}</p>
                    <p className="text-xs text-muted">
                      {c.ordersCount} order{c.ordersCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      disabled={busy !== null || invalidDays}
                      onClick={() =>
                        void act(`grant-${c.id}`, async () => {
                          await grantMembership({
                            customerId: c.id,
                            tierId: tier.id,
                            durationDays,
                          });
                          return `Granted to ${c.email}.`;
                        })
                      }
                    >
                      {busy === `grant-${c.id}` ? "Granting…" : "Grant"}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() => setRevoking(c)}
                    >
                      {busy === `revoke-${c.id}` ? "Revoking…" : "Revoke"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}

      {notice ? <p className="mt-3 text-sm text-success-text">{notice}</p> : null}
      {error ? <FieldError>{error}</FieldError> : null}

      <ConfirmDialog
        open={revoking !== null}
        danger
        title="Revoke this membership?"
        description={
          revoking
            ? `${revoking.email} loses ${tier.name} now. ` +
              "If it renews, the subscription is cancelled so they are not charged again. Nothing already " +
              "paid is refunded, and granting it back does not restart the subscription."
            : ""
        }
        confirmLabel="Revoke"
        onClose={() => setRevoking(null)}
        onConfirm={() => {
          const target = revoking;
          setRevoking(null);
          if (target) {
            void act(`revoke-${target.id}`, async () => {
              const { result } = await revokeMembership({ customerId: target.id, tierId: tier.id });
              if (!result) throw new Error("Missing membership result");
              const access = result.alreadyRevoked
                ? "Access was already revoked"
                : "Access revoked";
              return `${access} for ${target.email}.${result.renewalCanceledAt ? " This subscription will not renew." : ""}`;
            });
          }
        }}
      />
    </section>
  );
}
