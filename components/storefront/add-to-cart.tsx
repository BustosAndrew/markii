"use client";

import { useMemo, useState } from "react";
import { ensureCart } from "@/lib/api/storefront-cart";
import { fill, fillNodes, labelsFor } from "@markii/renderer/i18n";
import { AddOnOptionSelect, firstOption, type AddOnOption } from "./add-on-option";
import type { AddToCartLabels } from "./island-labels";
import { formatMinor, regularPriceOf } from "@markii/renderer/money";
import { isSellable } from "@markii/renderer/stock";
import "./cart-island.css";

export type StorefrontVariantOption = {
  name: string;
  position: number;
  values: string[];
  /** The name in the shopper's language, when translated (D55). Display only. */
  label?: string;
  /** `values[i]` in the shopper's language. Display only — a variant is matched on `values`. */
  valueLabels?: string[];
};

export type StorefrontVariant = {
  id: number;
  title: string;
  optionValues: Record<string, string>;
  priceMinor: number;
  /** Its price before a sale. Shown while it is above the price. */
  compareAtMinor?: number | null;
  /** Null: no count is kept, or the merchant keeps it private. `inStock` answers instead. */
  available: number | null;
  inStock?: boolean;
  /**
   * The merchant sells this variant past zero (inventory policy `continue`).
   * Then `available` at or below zero is not "out of stock": the cart and
   * checkout accept it, so the picker must too.
   */
  continueSelling: boolean;
};

/** Whether a variant can be added now — what the cart itself will accept. */
export function variantSellable(v: Pick<StorefrontVariant, "available" | "continueSelling" | "inStock">): boolean {
  return isSellable({ stock: v.available, continueSelling: v.continueSelling, inStock: v.inStock });
}

/**
 * Sanctioned storefront island: variant choice + add to cart.
 * Product chrome stays SSR; only this interactive strip is client-side.
 */
export function AddToCart({
  productId,
  currency,
  basePriceMinor,
  basePriceMaxMinor = null,
  baseCompareAtMinor = null,
  initialVariantId = null,
  options,
  variants,
  cartHref,
  locked = false,
  blocked = null,
  labels: l = labelsFor(undefined).product,
  locale,
  optionalAddOns = [],
  requiredAddOns = [],
}: {
  productId: number;
  currency: string;
  basePriceMinor: number;
  /** The dearest variant's price when they differ — the range shows until one is chosen. */
  basePriceMaxMinor?: number | null;
  /** A product without variants: its price before a sale. */
  baseCompareAtMinor?: number | null;
  /** The variant a link asked for (`?variant=`): chosen to start with. */
  initialVariantId?: number | null;
  options: StorefrontVariantOption[];
  variants: StorefrontVariant[];
  cartHref: string;
  locked?: boolean;
  /** Why it cannot be bought now, in the shopper's words (D128). Shown in place of the button. */
  blocked?: string | null;
  /** The storefront's language (`@markii/renderer/i18n`) — the page passes its own. */
  labels?: AddToCartLabels;
  /** The page language's `Intl` locale, so the price reads as the product page's does. */
  locale?: string;
  /**
   * Add-ons the shopper may tick, each at its own price per unit. Ticked ones
   * go to the cart as `addOnIds`, and the same item with a different choice is
   * a separate line. Required add-ons are not here: the page states them, and
   * the cart adds them without being asked.
   */
  optionalAddOns?: { productId: number; name: string; priceMinor: number; variants?: AddOnOption[] }[];
  /** Required add-ons that come in several options: one must be picked. The page states the rest itself. */
  requiredAddOns?: { productId: number; name: string; variants: AddOnOption[] }[];
}) {
  const [selected, setSelected] = useState<Record<string, string>>(() => {
    const asked = variants.find((v) => v.id === initialVariantId);
    if (asked) return asked.optionValues;
    const init: Record<string, string> = {};
    for (const opt of options) {
      if (opt.values[0]) init[opt.name] = opt.values[0];
    }
    return init;
  });
  const [qty, setQty] = useState(1);
  const [chosenAddOns, setChosenAddOns] = useState<number[]>([]);
  /** Option picked per add-on, by product. Absent: its first that can be bought. */
  const [addOnOptions, setAddOnOptions] = useState<Record<number, number>>({});
  const optionOf = (a: { productId: number; variants: AddOnOption[] }) => addOnOptions[a.productId] ?? firstOption(a.variants);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const variant = useMemo(() => {
    if (variants.length === 0) return null;
    return (
      variants.find((v) =>
        options.every((o) => v.optionValues[o.name] === selected[o.name]),
      ) ?? null
    );
  }, [variants, options, selected]);

  const priceMinor = variant?.priceMinor ?? basePriceMinor;
  const regularMinor = regularPriceOf(priceMinor, variants.length > 0 ? variant?.compareAtMinor : baseCompareAtMinor);
  const available = variant ? variant.available : null;
  const needsVariant = variants.length > 0;
  const canBuy = !locked && (!needsVariant || variant != null) && (variant == null || variantSellable(variant));

  async function onAdd() {
    setBusy(true);
    setError(null);
    setMessage(null);
    const addOnVariantIds = [
      ...requiredAddOns.map(optionOf),
      ...optionalAddOns.flatMap((a) =>
        a.variants && chosenAddOns.includes(a.productId) ? [optionOf({ ...a, variants: a.variants })] : [],
      ),
    ];
    try {
      await ensureCart({
        productId,
        variantId: variant?.id ?? null,
        quantity: qty,
        addOnIds: chosenAddOns,
        ...(addOnVariantIds.length ? { addOnVariantIds } : {}),
      });
      setMessage(l.added);
    } catch (err) {
      setError(err instanceof Error ? err.message : l.addFailed);
    } finally {
      setBusy(false);
    }
  }

  if (locked) return null;
  if (blocked) return <p className="sf-cart-island">{blocked}</p>;

  return (
    <div className="sf-cart-island">
      {options.map((opt) => (
        <div key={opt.name} className="sf-field">
          <label htmlFor={`opt-${opt.name}`}>{opt.label ?? opt.name}</label>
          <select
            id={`opt-${opt.name}`}
            value={selected[opt.name] ?? ""}
            onChange={(e) =>
              setSelected((prev) => ({ ...prev, [opt.name]: e.target.value }))
            }
          >
            {opt.values.map((v, i) => (
              <option key={v} value={v}>
                {opt.valueLabels?.[i] ?? v}
              </option>
            ))}
          </select>
        </div>
      ))}

      <p className="sf-price">
        {variant == null && basePriceMaxMinor != null && basePriceMaxMinor > basePriceMinor
          ? `${formatMinor(basePriceMinor, currency, locale)} – ${formatMinor(basePriceMaxMinor, currency, locale)}`
          : formatMinor(priceMinor, currency, locale)}
        {regularMinor === null ? null : (
          <span className="sf-muted"> {fillNodes(l.regularPrice, { price: <s>{formatMinor(regularMinor, currency, locale)}</s> })}</span>
        )}
      </p>
      {/* A variant sold past zero says nothing about stock: "out of stock" would be false, and a count below one meaningless. */}
      {available != null && (available > 0 || !variant?.continueSelling) ? (
        <p className="sf-muted">
          {available > 0 ? fill(l.inStock, { count: available }) : l.outOfStock}
        </p>
      ) : null}

      {requiredAddOns.map((a) => (
        <div key={a.productId} className="sf-field">
          <label>
            {a.name}{" "}
            <AddOnOptionSelect
              name={a.name}
              options={a.variants}
              value={optionOf(a)}
              onChange={(id) => setAddOnOptions((prev) => ({ ...prev, [a.productId]: id }))}
              currency={currency}
              locale={locale}
              outOfStock={l.outOfStock}
            />
          </label>
        </div>
      ))}

      {optionalAddOns.map((a) => (
        <div key={a.productId} className="sf-addon-choice">
          <label>
            <input
              type="checkbox"
              checked={chosenAddOns.includes(a.productId)}
              onChange={(e) =>
                setChosenAddOns((prev) =>
                  e.target.checked ? [...prev, a.productId] : prev.filter((id) => id !== a.productId),
                )
              }
            />{" "}
            {fill(l.optionalAddOn, {
              name: a.name,
              price: formatMinor(
                a.variants?.find((o) => o.id === optionOf({ ...a, variants: a.variants ?? [] }))?.priceMinor ?? a.priceMinor,
                currency,
                locale,
              ),
            })}
          </label>
          {a.variants && chosenAddOns.includes(a.productId) ? (
            <AddOnOptionSelect
              name={a.name}
              options={a.variants}
              value={optionOf({ ...a, variants: a.variants })}
              onChange={(id) => setAddOnOptions((prev) => ({ ...prev, [a.productId]: id }))}
              currency={currency}
              locale={locale}
              outOfStock={l.outOfStock}
            />
          ) : null}
        </div>
      ))}

      <div className="sf-field">
        <label htmlFor="qty">{l.quantity}</label>
        <input
          id="qty"
          type="number"
          min={1}
          max={999}
          value={qty}
          onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
        />
      </div>

      <div className="sf-actions">
        <button
          type="button"
          className="sf-btn"
          disabled={!canBuy || busy}
          onClick={() => void onAdd()}
        >
          {busy ? l.adding : l.addToCart}
        </button>
        <a className="sf-link" href={cartHref}>
          {l.viewCart}
        </a>
      </div>

      {error ? <p className="sf-error">{error}</p> : null}
      {message ? (
        <p className="sf-ok">
          {message}{" "}
          <a href={cartHref}>{l.checkout}</a>
        </p>
      ) : null}
      {needsVariant && !variant ? (
        <p className="sf-muted">{l.unavailable}</p>
      ) : null}
    </div>
  );
}
