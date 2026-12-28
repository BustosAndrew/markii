import { disputeReason, disputeState } from "./dispute-state";

/**
 * How a merchant's disputes ended (§20, D166). What happened, never what will: no
 * screen may turn this into a chance of winning.
 *
 * Counted by when the dispute was opened. A bank's question that closed took no money
 * and was not decided, so it is neither won nor lost.
 */
export type DisputeCount = {
  status: string;
  reason: string;
  currency: string;
  /** Null: it ended before Markii recorded it. */
  replied: boolean | null;
  count: number;
  amountMinor: number;
};

type Tally = { won: number; lost: number };
export type DisputeResults = Tally & {
  /** The decided ones a reply was sent to. */
  replied: Tally;
  /** Lost with no reply sent. */
  unanswered: number;
  /** Not decided yet. */
  open: number;
  closed: number;
  /** Most decided first. `reason` is null where the bank gave none. */
  reasons: (Tally & { reason: string | null; unanswered: number })[];
  /** What the disputes were worth, a currency each. */
  money: { currency: string; keptMinor: number; lostMinor: number }[];
};

export function disputeResults(rows: DisputeCount[]): DisputeResults {
  const out: DisputeResults = { won: 0, lost: 0, replied: { won: 0, lost: 0 }, unanswered: 0, open: 0, closed: 0, reasons: [], money: [] };
  const reasons = new Map<string | null, DisputeResults["reasons"][number]>();
  const money = new Map<string, DisputeResults["money"][number]>();
  for (const r of rows) {
    const state = disputeState(r.status);
    if (state !== "won" && state !== "lost") {
      out[state === "closed" ? "closed" : "open"] += r.count;
      continue;
    }
    const words = disputeReason(r.reason);
    const reason = reasons.get(words) ?? { reason: words, won: 0, lost: 0, unanswered: 0 };
    reasons.set(words, reason);
    const sum = money.get(r.currency) ?? { currency: r.currency, keptMinor: 0, lostMinor: 0 };
    money.set(r.currency, sum);

    out[state] += r.count;
    reason[state] += r.count;
    sum[state === "won" ? "keptMinor" : "lostMinor"] += r.amountMinor;
    if (r.replied) out.replied[state] += r.count;
    if (r.replied === false && state === "lost") {
      out.unanswered += r.count;
      reason.unanswered += r.count;
    }
  }
  const size = (t: Tally) => t.won + t.lost;
  out.reasons = [...reasons.values()].sort((a, b) => size(b) - size(a));
  out.money = [...money.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  return out;
}

/** Whole percent, or null with nothing decided. */
export const winRate = ({ won, lost }: Tally) => (won + lost === 0 ? null : Math.round((won / (won + lost)) * 100));
