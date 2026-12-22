import { formatMinor } from "@markii/renderer/money";

/** A published plan amount. They are whole dollars, so the cents only add noise; a stray cent still shows. */
export function planPrice(minor: number): string {
  return formatMinor(minor, "USD").replace(/\.00$/, "");
}

export const feePercent = (bps: number) =>
  new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 }).format(bps / 10_000);

export const planNames = { starter: "Starter", growth: "Growth", scale: "Scale" };
