"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  deleteSite,
  deploySite,
  siteDeletionImpact,
  updateSite,
  type SiteDeletionImpact,
} from "@/lib/api/sites";
import { EDITING_BLOCKED_COPY } from "@/lib/api/org";
import { removalError } from "@/lib/api/memberships";
import {
  ApiClientError,
  THEME_IDS,
  THEME_LABELS,
  type Site,
  type ThemeId,
} from "@/lib/api/types";
import { DEFAULT_LOW_STOCK, MAX_LOW_STOCK } from "@/lib/low-stock";
import { MAX_ALERT_STAFF } from "@/lib/store-mail";
import { cartDaysKept, CART_LIFE_DAYS, MAX_CART_DAYS, MIN_CART_DAYS } from "@/lib/retention";
import { THEMES } from "@markii/renderer/themes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";

export function SiteControls({
  site,
  canEdit,
  orderEmail,
  canChangeOrderEmail = false,
  offerX402 = false,
  maxCartDays,
  people = null,
}: {
  site: Site;
  /** `cms.write`, and no hold on the account. False shows the settings read-only. */
  canEdit: boolean;
  /** The organization's billing email, where this store's emails go while nobody is chosen. Null when it could not be read. */
  orderEmail: string | null;
  /** Owner or administrator with every store: the ones Billing shows the field to. */
  canChangeOrderEmail?: boolean;
  /** False while x402 is on hold (D87), which is every real deployment. */
  offerX402?: boolean;
  /** The longest the plan lets abandoned carts be kept. Null when it could not be read. */
  maxCartDays: number | null;
  /** Team members who can get this store's emails (`canGetStoreMail`). Null when they could not be read. */
  people?: Person[] | null;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(site);
  const [error, setError] = useState<string | null>(null);
  const [hostProblem, setHostProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  /** What deleting would remove. Null while counting, "failed" when it could not be counted. */
  const [impact, setImpact] = useState<SiteDeletionImpact | "failed" | null>(null);

  const chosen = (people ?? []).filter((p) => current.alertStaffIds.includes(p.id));
  const billing = orderEmail ?? "your organization’s billing email";
  // Somebody chosen and no team to look them up in: say neither address.
  const unknown = people === null && current.alertStaffIds.length > 0;
  const inboxes = unknown ? "the people you chose" : chosen.length > 0 ? new Intl.ListFormat("en-US").format(chosen.map((p) => p.email)) : billing;

  function openDelete() {
    setDeleteOpen(true);
    setImpact(null);
    siteDeletionImpact(current.id).then(setImpact, () => setImpact("failed"));
  }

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
        <Select
          id="theme-id"
          className="mt-1.5"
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
        </Select>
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
        {offerX402 ? (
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
        ) : null}
        <div className="border-t border-border">
          <Toggle
            label="New order emails"
            description={
              <>
                Email {inboxes} each time an order comes in.
                {canChangeOrderEmail && inboxes === billing ? (
                  <>
                    {" "}
                    <Link href="/dashboard/billing#billing-email" className="underline hover:text-foreground">
                      Change this email in Billing
                    </Link>
                    , for all your stores.
                  </>
                ) : null}
              </>
            }
            checked={current.newOrderEmails}
            disabled={busy}
            onChange={(newOrderEmails) => patch({ newOrderEmails })}
          />
        </div>
        <div className="border-t border-border">
          <Toggle
            label="Low stock emails"
            description="Email the same people when something you sell runs low or sells out. Checked once an hour, for products whose stock you count."
            checked={current.lowStockEmailAt !== null}
            disabled={busy}
            onChange={(on) => patch({ lowStockEmailAt: on ? DEFAULT_LOW_STOCK : null })}
          />
          {current.lowStockEmailAt !== null ? (
            <LowStockAt
              key={current.lowStockEmailAt}
              chosen={current.lowStockEmailAt}
              busy={busy}
              onSave={(lowStockEmailAt) => void patch({ lowStockEmailAt })}
            />
          ) : null}
        </div>
        <div className="border-t border-border">
          <StoreEmailPeople
            key={current.alertStaffIds.join()}
            people={people}
            chosen={chosen.map((p) => p.id)}
            billing={billing}
            busy={busy}
            onSave={(alertStaffIds) => void patch({ alertStaffIds })}
          />
        </div>
        <div className="border-t border-border">
          <ContactEmail
            key={current.contactEmail}
            chosen={current.contactEmail}
            billingEmail={orderEmail}
            busy={busy}
            onSave={(contactEmail) => void patch({ contactEmail })}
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
            description="Email shoppers once if they leave items behind. Sent from your store, an hour after they stop. Each email has a link to stop them."
            checked={current.abandonedCartEmails}
            disabled={busy}
            onChange={(abandonedCartEmails) => patch({ abandonedCartEmails })}
          />
        </div>
        <div className="border-t border-border">
          <CartDays
            key={`${current.abandonedCartDays}/${maxCartDays}`}
            chosen={current.abandonedCartDays}
            max={maxCartDays}
            busy={busy}
            onSave={(abandonedCartDays) => void patch({ abandonedCartDays })}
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
            onClick={openDelete}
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
        description={`${current.name} and everything in it will be gone for good. To take it offline and keep everything, pause it instead.`}
        confirmLabel="Delete for good"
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
      >
        <DeletionImpact impact={impact} />
      </ConfirmDialog>
    </fieldset>
  );
}

/** How few left counts as running low (D81). */
function LowStockAt({ chosen, busy, onSave }: { chosen: number; busy: boolean; onSave: (left: number) => void }) {
  const [typed, setTyped] = useState(String(chosen));
  const left = /^\d+$/.test(typed.trim()) ? Number(typed) : null;
  const allowed = left !== null && left <= MAX_LOW_STOCK;
  return (
    <form
      className="pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (allowed && left !== chosen) onSave(left);
      }}
    >
      <Label htmlFor="low-stock-at">Running low means this many left, or fewer</Label>
      <div className="mt-2 flex items-center gap-2">
        <Input
          id="low-stock-at"
          className="w-24"
          inputMode="numeric"
          value={typed}
          disabled={busy}
          aria-describedby="low-stock-range"
          aria-invalid={!allowed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={busy || !allowed || left === chosen}>
          Save
        </Button>
      </div>
      <p id="low-stock-range" className={`mt-2 text-sm leading-6 ${allowed ? "text-muted" : "text-error-text"}`}>
        From 0 to {MAX_LOW_STOCK.toLocaleString("en-US")}. With 0, you hear only when something sells out.
      </p>
    </form>
  );
}

type Person = { id: string; name: string; email: string };

/** Which of the team get the store's own emails (D168). Only the team: they carry customers' details. */
function StoreEmailPeople({
  people,
  chosen,
  billing,
  busy,
  onSave,
}: {
  people: Person[] | null;
  chosen: string[];
  billing: string;
  busy: boolean;
  onSave: (ids: string[]) => void;
}) {
  const [picked, setPicked] = useState(chosen);
  const changed = picked.length !== chosen.length || picked.some((id) => !chosen.includes(id));
  return (
    <form
      className="py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) onSave(picked);
      }}
    >
      <fieldset disabled={busy} aria-describedby="store-email-help">
        <legend className="text-sm font-medium text-foreground">Who gets these emails</legend>
        <p id="store-email-help" className="mt-1 text-sm leading-6 text-muted">
          Emails about new orders, low stock, bank payments and order emails that did not reach a customer. Choose up to{" "}
          {MAX_ALERT_STAFF} people from your team. With nobody chosen, they go to {billing}. Disputes, refunds and your Markii bills
          always go there.
        </p>
        {people === null ? (
          <p className="mt-2 text-sm text-error-text">Your team could not be loaded. Refresh the page to try again.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {people.map((p) => (
              <li key={p.id}>
                <label className="flex items-start gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    className="mt-1 accent-brand"
                    checked={picked.includes(p.id)}
                    disabled={!picked.includes(p.id) && picked.length >= MAX_ALERT_STAFF}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((id) => id !== p.id))}
                  />
                  <span className="wrap-anywhere">
                    {p.name} <span className="text-muted">{p.email}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <Button type="submit" variant="secondary" className="mt-3" disabled={busy || people === null || !changed}>
          Save
        </Button>
      </fieldset>
    </form>
  );
}

/** Where customers' replies go (D106). Blank says plainly which address they see instead, as it can be a private one. */
function ContactEmail({
  chosen,
  billingEmail,
  busy,
  onSave,
}: {
  chosen: string | null;
  billingEmail: string | null;
  busy: boolean;
  onSave: (email: string | null) => void;
}) {
  const [typed, setTyped] = useState(chosen ?? "");
  const email = typed.trim() || null;
  return (
    <form
      className="py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (email !== chosen) onSave(email);
      }}
    >
      <Label htmlFor="contact-email">Email for customer replies</Label>
      <div className="mt-2 flex items-center gap-2">
        <Input
          id="contact-email"
          type="email"
          className="max-w-xs"
          maxLength={320}
          value={typed}
          placeholder="help@yourstore.com"
          disabled={busy}
          aria-describedby="contact-email-help"
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={busy || email === chosen}>
          Save
        </Button>
      </div>
      <p id="contact-email-help" className="mt-2 text-sm leading-6 text-muted">
        Customers see this address on their order emails, and their replies go to it. Left empty, replies go to{" "}
        {billingEmail ?? "your organization’s billing email"}, which customers can then see, or to your own domain once
        you verify one for email.
      </p>
    </form>
  );
}

/** How long a cart nobody bought is kept (D80). Shows what applies, which a smaller plan can make less than was chosen. */
function CartDays({
  chosen,
  max,
  busy,
  onSave,
}: {
  chosen: number;
  max: number | null;
  busy: boolean;
  onSave: (days: number) => void;
}) {
  const applies = max === null ? chosen : cartDaysKept(chosen, max);
  const [typed, setTyped] = useState(String(applies));
  const most = max ?? MAX_CART_DAYS;
  const days = /^\d+$/.test(typed.trim()) ? Number(typed) : null;
  const allowed = days !== null && days >= MIN_CART_DAYS && days <= most;
  return (
    <form
      className="py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (allowed && days !== applies) onSave(days);
      }}
    >
      <Label htmlFor="cart-days">Delete abandoned carts</Label>
      <p id="cart-days-help" className="mt-1 text-sm leading-6 text-muted">
        Shoppers can come back to a cart for {CART_LIFE_DAYS} days. After that, it is kept for this many more days, then
        deleted for good with any email and address in it. Orders are not affected.
      </p>
      <div className="mt-2 flex items-center gap-2">
        <Input
          id="cart-days"
          className="w-24"
          inputMode="numeric"
          value={typed}
          disabled={busy}
          aria-describedby="cart-days-help cart-days-range"
          aria-invalid={!allowed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <span className="text-sm text-foreground">days</span>
        <Button type="submit" variant="secondary" disabled={busy || !allowed || days === applies}>
          Save
        </Button>
      </div>
      <p id="cart-days-range" className={`mt-2 text-sm leading-6 ${allowed ? "text-muted" : "text-error-text"}`}>
        {max === null
          ? `${MIN_CART_DAYS} days or more, up to your plan’s limit.`
          : `From ${MIN_CART_DAYS} to ${max} days on your plan.`}
        {applies < chosen ? ` You chose ${chosen}, which is more than your plan allows now.` : ""}
      </p>
    </form>
  );
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What goes with the store, in numbers, so nobody finds out afterwards. */
function DeletionImpact({ impact }: { impact: SiteDeletionImpact | "failed" | null }) {
  if (impact === null) {
    return (
      <p role="status" className="mt-3 text-sm text-muted">
        Counting what this website holds…
      </p>
    );
  }
  if (impact === "failed") {
    return (
      <p className="mt-3 text-sm leading-6 text-warning-text">
        We couldn’t count what this website holds. Deleting it removes its products, customers, memberships, blog
        posts, form messages and licence keys, and its orders can no longer be opened or refunded here.
      </p>
    );
  }
  const removed = [
    impact.products > 0 && count(impact.products, "product"),
    impact.customers > 0 && count(impact.customers, "customer"),
    impact.blogPosts > 0 && count(impact.blogPosts, "blog post"),
    impact.formSubmissions > 0 && count(impact.formSubmissions, "form message"),
    impact.soldLicenceKeys > 0 && `${count(impact.soldLicenceKeys, "licence key")} customers have bought`,
  ].filter((line): line is string => Boolean(line));
  return (
    <div className="mt-3 space-y-3 text-sm leading-6 text-foreground">
      {removed.length > 0 ? (
        <div>
          <p className="font-medium">This removes:</p>
          <ul className="list-disc pl-5">
            {removed.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {impact.renewingMemberships > 0 ? (
        <p>
          {count(impact.renewingMemberships, "renewing membership")} will be cancelled now. Past payments are not
          refunded.
        </p>
      ) : null}
      {impact.orders > 0 ? (
        <p>
          You will no longer be able to open or refund {impact.orders === 1 ? "its" : "any of its"}{" "}
          {count(impact.orders, "order")} here, and customers lose any download links. Export your orders first if
          you need them.
        </p>
      ) : null}
    </div>
  );
}
