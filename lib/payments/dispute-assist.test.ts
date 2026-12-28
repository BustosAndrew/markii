import { describe, expect, it } from "vitest";
import { reminderDue } from "./dispute-reminder-times";
import { disputeResults, winRate, type DisputeCount } from "./dispute-results";

/** Chargeback Assist's two rules (D166): when to remind, and how to count what happened. */

const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 11, day, hour));

describe("reminderDue", () => {
  const d = { evidenceDueAt: at(20), openedAt: at(10), remindedAt: null as Date | null };

  it("comes 3 days and 1 day before, once each, and never after the deadline", () => {
    expect(reminderDue(d, at(17, 11))).toBeNull();
    expect(reminderDue(d, at(17))).toBe(3);
    expect(reminderDue({ ...d, remindedAt: at(17) }, at(18))).toBeNull();
    expect(reminderDue({ ...d, remindedAt: at(17) }, at(19))).toBe(1);
    expect(reminderDue({ ...d, remindedAt: at(19) }, at(19, 23))).toBeNull();
    expect(reminderDue(d, at(20))).toBeNull();
  });

  it("sends one, not two, to someone who bought it on the last day", () => {
    expect(reminderDue(d, at(19, 20))).toBe(1);
  });

  it("starts again when the bank moves the deadline", () => {
    expect(reminderDue({ ...d, evidenceDueAt: at(28), remindedAt: at(19) }, at(20))).toBeNull();
    expect(reminderDue({ ...d, evidenceDueAt: at(28), remindedAt: at(19) }, at(25))).toBe(3);
  });

  it("does not follow the email that said the dispute was opened", () => {
    const late = { ...d, openedAt: at(18) };
    expect(reminderDue(late, at(18, 13))).toBeNull();
    expect(reminderDue(late, at(19))).toBe(1);
  });

  it("says nothing without a deadline", () => {
    expect(reminderDue({ ...d, evidenceDueAt: null }, at(19))).toBeNull();
  });
});

describe("disputeResults", () => {
  const row = (over: Partial<DisputeCount>): DisputeCount => ({
    status: "won", reason: "fraudulent", currency: "USD", replied: true, count: 1, amountMinor: 1000, ...over,
  });

  it("counts what was decided, and keeps the rest apart", () => {
    const r = disputeResults([
      row({ count: 3, amountMinor: 9000 }),
      row({ status: "lost" }),
      row({ status: "lost", replied: false, reason: "product_not_received", currency: "EUR", amountMinor: 500 }),
      row({ status: "lost", replied: null }),
      row({ status: "needs_response", replied: false }),
      row({ status: "under_review" }),
      row({ status: "warning_closed" }),
    ]);
    expect(r).toMatchObject({ won: 3, lost: 3, replied: { won: 3, lost: 1 }, unanswered: 1, open: 2, closed: 1 });
    expect(r.reasons.map((x) => [x.won, x.lost, x.unanswered])).toEqual([[3, 2, 0], [0, 1, 1]]);
    expect(r.money).toEqual([
      { currency: "EUR", keptMinor: 0, lostMinor: 500 },
      { currency: "USD", keptMinor: 9000, lostMinor: 2000 },
    ]);
  });

  it("has no rate until something is decided", () => {
    expect(winRate({ won: 0, lost: 0 })).toBeNull();
    expect(winRate({ won: 2, lost: 1 })).toBe(67);
  });
});
