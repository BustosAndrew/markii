"use client";

import { loadStripe, type Appearance, type Stripe } from "@stripe/stripe-js";
import type { Theme } from "@/lib/theme";

/**
 * Stripe Elements runs in an iframe and **cannot read this page's CSS variables**.
 * `var(--font-geist-sans)` is invisible there, so the iframe falls back to the
 * browser default — Times New Roman. A concrete system stack is what it can
 * actually render.
 */
const STRIPE_FONT =
  'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The tokens in `app/globals.css`, repeated because Stripe's frames cannot read them. */
export const stripeColors = {
  light: {
    primary: "#C9184A",
    background: "#FFFFFF",
    text: "#16161D",
    danger: "#C9184A",
    secondary: "#6B7280",
    border: "#E7E7EA",
    hover: "#F3F4F6",
  },
  dark: {
    primary: "#D61F52",
    background: "#17171D",
    text: "#F1F1F4",
    danger: "#FF8DA3",
    secondary: "#A3A3B0",
    border: "#2D2D37",
    hover: "#24242D",
  },
} as const;

/** Shared Elements look — matches Operate tokens so the card form is not Stripe's default blue. */
const elementsAppearance = (theme: Theme): Appearance => ({
  theme: theme === "dark" ? "night" : "stripe",
  variables: {
    colorPrimary: stripeColors[theme].primary,
    colorBackground: stripeColors[theme].background,
    colorText: stripeColors[theme].text,
    colorDanger: stripeColors[theme].danger,
    colorTextSecondary: stripeColors[theme].secondary,
    fontFamily: STRIPE_FONT,
    borderRadius: "12px",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": { fontFamily: STRIPE_FONT },
    ".Label": { fontFamily: STRIPE_FONT },
    ".Tab": { fontFamily: STRIPE_FONT },
    ".TabLabel": { fontFamily: STRIPE_FONT },
    ".Error": { fontFamily: STRIPE_FONT },
    ".Block": { fontFamily: STRIPE_FONT },
  },
});

export const markiiStripeAppearance: Record<Theme, Appearance> = {
  light: elementsAppearance("light"),
  dark: elementsAppearance("dark"),
};

const stripeCache = new Map<string, Promise<Stripe | null>>();

/**
 * Stripe.js keyed by the **server-returned** publishable key.
 *
 * Never read `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` here — the billing and
 * checkout APIs refuse when that key is in a different mode from the secret,
 * and handing back the key they validated is how they tell the browser which
 * one is safe to mount.
 */
export function stripePromiseFor(publishableKey: string) {
  if (!publishableKey.startsWith("pk_")) {
    return Promise.resolve(null);
  }
  let cached = stripeCache.get(publishableKey);
  if (!cached) {
    cached = loadStripe(publishableKey);
    stripeCache.set(publishableKey, cached);
  }
  return cached;
}
