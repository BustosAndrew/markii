import { formatMinor } from "@markii/renderer/money";
import type { SalesTotal } from "@/lib/api/types";

/** Sales after refunds, one amount per currency: two currencies have no sum (D83). */
export function SalesText({ sales }: { sales: SalesTotal[] }) {
  return (
    <span className="tabular-nums">
      {sales.length === 0 ? "—" : sales.map((s) => formatMinor(s.netMinor, s.currency)).join(" · ")}
    </span>
  );
}

/** Refunds already taken off, in the currencies that had any. */
export function RefundedText({ sales }: { sales: SalesTotal[] }) {
  const refunded = sales.filter((s) => s.refundedMinor > 0);
  return (
    <span className="tabular-nums">
      {refunded.length === 0 ? "—" : refunded.map((s) => formatMinor(s.refundedMinor, s.currency)).join(" · ")}
    </span>
  );
}

/** Says what was left out, so a merchant who sees the orders does not think they went missing. */
export function testOrdersNote(n: number): string | null {
  if (n === 0) return null;
  return `${n.toLocaleString("en-US")} x402 test ${n === 1 ? "order" : "orders"} not included`;
}
