"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  createDiscount,
  deleteDiscount,
  updateDiscount,
  type Discount,
  type DiscountInput,
} from "@/lib/api/commerce";
import { decimalMinor, formatMinor, parseDecimalToMinor, parsePercent } from "@markii/renderer/money";
import { amountHelp } from "@/lib/amount-help";
import { ApiClientError, type Site } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { useLocalDay } from "@/components/ui/local-date";
import { Toggle } from "@/components/ui/toggle";

function parseMinorInput(value: string, currency: string): number | null {
  return parseDecimalToMinor(value, currency) || null;
}

export function DiscountForm({
  mode,
  discount,
  sites,
  canEdit,
}: {
  mode: "create" | "edit";
  discount?: Discount;
  sites: Site[];
  /** `commerce.write`, and no hold on the account. False shows the discount read-only. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [siteId, setSiteId] = useState(
    String(discount?.siteId ?? sites[0]?.id ?? ""),
  );
  const offered = sites.find((s) => String(s.id) === siteId)?.currencies ?? [];
  const currencies = [...new Set([...(discount ? [discount.currency] : []), ...offered])];
  const [chosen, setCurrency] = useState<string | null>(null);
  // Another store may not sell in what was picked for this one.
  const currency = chosen !== null && currencies.includes(chosen) ? chosen : (currencies[0] ?? "USD");
  const [title, setTitle] = useState(discount?.title ?? "");
  const [code, setCode] = useState(discount?.code ?? "");
  const [type, setType] = useState<Discount["type"]>(discount?.type ?? "percentage");
  const [percent, setPercent] = useState(
    discount?.percentageBps != null ? String(discount.percentageBps / 100) : "",
  );
  const [fixedAmount, setFixedAmount] = useState(
    discount?.valueMinor != null
      ? decimalMinor(discount.valueMinor, discount.currency)
      : "",
  );
  const [enabled, setEnabled] = useState(discount?.enabled ?? true);
  const savedStart = useLocalDay(discount?.startsAt);
  const savedEnd = useLocalDay(discount?.endsAt);
  // Null until the box is changed: the saved day is only known once the browser has loaded.
  const [pickedStart, setStartsAt] = useState<string | null>(null);
  const [pickedEnd, setEndsAt] = useState<string | null>(null);
  const startsAt = pickedStart ?? savedStart;
  const endsAt = pickedEnd ?? savedEnd;
  const [usageLimit, setUsageLimit] = useState(
    discount?.usageLimit != null ? String(discount.usageLimit) : "",
  );
  const [perCustomer, setPerCustomer] = useState(
    discount?.usageLimitPerCustomer != null ? String(discount.usageLimitPerCustomer) : "",
  );
  const [renewingMemberships, setRenewingMemberships] = useState<Discount["renewingMemberships"]>(
    discount?.renewingMemberships ?? "none",
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  function buildBody(): ({ siteId: number } & DiscountInput) | null {
    if (!siteId || !title.trim()) {
      setError("Site and title are required.");
      return null;
    }

    const body: { siteId: number } & DiscountInput = {
      siteId: Number(siteId),
      title: title.trim(),
      type,
      // What it applies to is left out: there is no control for it here, and
      // sending "order" widened a discount made for certain products.
      renewingMemberships: type === "free_shipping" ? "none" : renewingMemberships,
      enabled,
      code: code.trim() ? code.trim().toUpperCase() : null,
      // The same day goes back exactly as it was saved, time of day included.
      startsAt:
        startsAt === savedStart
          ? (discount?.startsAt ?? null)
          : startsAt ? new Date(`${startsAt}T00:00:00`).toISOString() : null,
      endsAt:
        endsAt === savedEnd
          ? (discount?.endsAt ?? null)
          : endsAt ? new Date(`${endsAt}T23:59:59`).toISOString() : null,
      usageLimit: usageLimit.trim() ? Number(usageLimit) : null,
      usageLimitPerCustomer: perCustomer.trim() ? Number(perCustomer) : null,
    };

    if (type === "percentage") {
      const bps = parsePercent(percent, 2);
      if (!bps || bps > 10_000) {
        setError("Enter a percentage between 0 and 100, with no more than two decimals.");
        return null;
      }
      body.percentageBps = bps;
      body.valueMinor = null;
    } else if (type === "fixed") {
      const valueMinor = parseMinorInput(fixedAmount, currency);
      if (valueMinor == null) {
        setError(`Enter a valid fixed amount. ${amountHelp(currency)}`);
        return null;
      }
      body.valueMinor = valueMinor;
      body.currency = currency;
      body.percentageBps = null;
    } else {
      body.percentageBps = null;
      body.valueMinor = null;
    }

    return body;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const body = buildBody();
    if (!body) return;

    setBusy(true);
    try {
      if (mode === "create") {
        const outcome = await createDiscount(body);
        if (!outcome.ok || !outcome.result) {
          setError("Discount could not be created.");
          return;
        }
        router.push(`/dashboard/discounts/${outcome.result.id}`);
        router.refresh();
      } else if (discount) {
        const { siteId: _, ...updates } = body;
        void _;
        const outcome = await updateDiscount({
          discountId: discount.id,
          ...updates,
        });
        if (!outcome.ok) {
          setError("Discount could not be saved.");
          return;
        }
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="max-w-2xl">
      <fieldset disabled={!canEdit} className="min-w-0 space-y-5">
        {mode === "create" ? (
          <div>
            <Label htmlFor="site">Site</Label>
            <Select
              id="site"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              required
            >
              <option value="" disabled>
                Select a site
              </option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        <div>
          <Label htmlFor="title">Title</Label>
          <Input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        <div>
          <Label htmlFor="code">Code</Label>
          <Input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Leave empty for automatic"
            className="font-mono uppercase"
          />
          <p className="mt-1 text-xs text-muted">
            Empty means automatic — applied without the shopper typing a code.
          </p>
        </div>

        <div>
          <Label htmlFor="type">Type</Label>
          <Select
            id="type"
            value={type}
            onChange={(e) => setType(e.target.value as Discount["type"])}
          >
            <option value="percentage">Percentage off</option>
            <option value="fixed">Fixed amount off</option>
            <option value="free_shipping">Free shipping</option>
          </Select>
        </div>

        {type === "percentage" ? (
          <div>
            <Label htmlFor="percent">Percentage</Label>
            <Input
              id="percent"
              inputMode="decimal"
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
              placeholder="15"
              required
            />
          </div>
        ) : null}

        {type === "fixed" ? (
          <div>
            <div className="flex flex-wrap gap-3">
              <div className="min-w-48 flex-1">
                <Label htmlFor="fixed">Amount off ({currency})</Label>
                <Input
                  id="fixed"
                  inputMode="decimal"
                  value={fixedAmount}
                  onChange={(e) => setFixedAmount(e.target.value)}
                  placeholder={formatMinor(1000, currency).replace(/[^\d.,]/g, "")}
                  required
                />
              </div>
              {currencies.length > 1 ? (
                <div className="w-28">
                  <Label htmlFor="currency">Currency</Label>
                  <Select id="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                    {currencies.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}
            </div>
            {currencies.length > 1 ? (
              <p className="mt-1 text-xs text-muted">
                It works only on orders in {currency}. Make another discount for your other currencies.
              </p>
            ) : null}
          </div>
        ) : null}

        {type !== "free_shipping" ? (
          <div>
            <Label htmlFor="renewing">On memberships that renew</Label>
            <Select
              id="renewing"
              value={renewingMemberships}
              onChange={(e) =>
                setRenewingMemberships(e.target.value as Discount["renewingMemberships"])
              }
            >
              <option value="none">Does not apply</option>
              <option value="first">First payment only</option>
              <option value="every">Every payment</option>
            </Select>
            {renewingMemberships === "every" ? (
              <p className="mt-1 text-xs text-muted">
                Members who join with this discount keep it for as long as they stay, even after it
                ends or you delete it.
              </p>
            ) : null}
            {renewingMemberships !== "none" ? (
              <p className="mt-1 text-xs text-muted">
                {renewingMemberships === "first"
                  ? "Take off the whole price for a free first period. The member's card is saved when they join and " +
                    "charged from the second payment, and each person can start free once with this discount. " +
                    "Members who start free or at a lower price are emailed a reminder a week before their first full payment."
                  : "It must leave something to pay: a discount that covers the whole price is refused."}
                {usageLimit.trim() ? " Each member counts once toward the usage limit." : null}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="starts">Starts (optional)</Label>
            <Input
              id="starts"
              type="date"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="ends">Ends (optional)</Label>
            <Input
              id="ends"
              type="date"
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="usage-limit">Usage limit (optional)</Label>
            <Input
              id="usage-limit"
              type="number"
              min={1}
              value={usageLimit}
              onChange={(e) => setUsageLimit(e.target.value)}
              placeholder="Unlimited"
            />
          </div>
          <div>
            <Label htmlFor="per-customer">Uses per customer (optional)</Label>
            <Input
              id="per-customer"
              type="number"
              min={1}
              value={perCustomer}
              onChange={(e) => setPerCustomer(e.target.value)}
              placeholder="Unlimited"
            />
          </div>
        </div>
        {perCustomer.trim() ? (
          <p className="text-xs text-muted">
            Customers are recognised by their account or their email address, so someone who checks out with a different
            address counts as someone new.
          </p>
        ) : null}

        <div className="rounded-[var(--radius-card)] border border-border bg-surface px-5">
          <Toggle
            label="Enabled"
            description="Disabled discounts never apply, regardless of dates."
            checked={enabled}
            onChange={setEnabled}
            disabled={busy}
          />
        </div>

        <FieldError>{error}</FieldError>

        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {busy
                ? "Saving…"
                : mode === "create"
                  ? "Create discount"
                  : "Save changes"}
            </Button>
            {mode === "edit" && discount ? (
              <Button
                type="button"
                variant="ghost"
                className="text-error-text"
                disabled={busy}
                onClick={() => setDeleteOpen(true)}
              >
                Delete
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted">
            Editing discounts is unavailable for your role or while account writes are on hold.
          </p>
        )}

        {discount ? (
          <ConfirmDialog
            open={deleteOpen}
            title="Delete this discount?"
            description="Shoppers with this code in their cart will lose it, and its redemption history is deleted too. To stop it but keep the history, turn off Enabled instead."
            confirmLabel="Delete"
            danger
            busy={busy}
            onClose={() => setDeleteOpen(false)}
            onConfirm={async () => {
              setBusy(true);
              try {
                const outcome = await deleteDiscount({ discountId: discount.id });
                if (!outcome.ok) {
                  setError("Discount could not be deleted.");
                  setBusy(false);
                  setDeleteOpen(false);
                  return;
                }
                router.push("/dashboard/discounts");
                router.refresh();
              } catch (err) {
                setError(
                  err instanceof ApiClientError ? err.message : "Delete failed.",
                );
                setBusy(false);
                setDeleteOpen(false);
              }
            }}
          />
        ) : null}
      </fieldset>
    </form>
  );
}
