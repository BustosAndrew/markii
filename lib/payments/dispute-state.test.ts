import { describe, expect, it } from "vitest";
import { disputeNotice, type DisputeNotice } from "../email/templates/dispute";
import { deadlineWords, disputeIsOver, disputeReason, disputeState, OVER_STATUSES, replyBlock } from "./dispute-state";

describe("what a dispute's status means", () => {
  it.each([
    ["needs_response", "needs_reply"],
    ["warning_needs_response", "needs_reply"],
    ["appeal_needs_response", "needs_reply"],
    ["under_review", "waiting"],
    ["warning_under_review", "waiting"],
    ["appeal_under_review", "waiting"],
    ["won", "won"],
    ["lost", "lost"],
    ["warning_closed", "closed"],
    ["prevented", "closed"],
    ["something_new", "open"],
  ])("%s is %s", (status, state) => {
    expect(disputeState(status)).toBe(state);
    expect(OVER_STATUSES.includes(status)).toBe(disputeIsOver(status));
  });

  it("takes a reply here only while the bank is waiting for one, and never where a fee is charged first (D165)", () => {
    const due = new Date("2027-01-09T23:59:59Z");
    const block = (status: string, reason = "fraudulent", evidenceDueAt: Date | null = due) => replyBlock({ status, reason, evidenceDueAt });
    expect(block("needs_response")).toBeNull();
    expect(block("warning_needs_response")).toBeNull();
    expect(block("under_review")).toBe("waiting");
    expect(block("lost")).toBe("over");
    expect(block("appeal_needs_response")).toBe("appeal");
    expect(block("needs_response", "noncompliant")).toBe("network_fee");
    expect(block("needs_response", "fraudulent", null)).toBe("no_reply_taken");
    expect(block("something_new")).toBe("unknown");
  });

  it("says a deadline to the minute, in UTC", () => {
    expect(deadlineWords(new Date("2027-01-09T23:59:59Z"))).toBe("9 January 2027, 23:59 UTC");
  });

  it("does not repeat a reason that says nothing", () => {
    expect(disputeReason("general")).toBeNull();
    expect(disputeReason("a_new_one")).toBeNull();
  });
});

describe("the email to the merchant", () => {
  const notice = (over: Partial<DisputeNotice> = {}) =>
    disputeNotice({
      storeName: "Atelier <b>",
      orderNumber: 42,
      amountMinor: 1500,
      currency: "JPY",
      status: "needs_response",
      reason: disputeReason("product_not_received"),
      replyBy: new Date("2027-01-09T23:59:59Z"),
      livemode: true,
      button: "Reply to the dispute",
      replyUrl: "https://markii.shop/dashboard/orders/disputes/dp_1",
      orderUrl: "https://markii.shop/dashboard/orders/42",
      ...over,
    });

  it("puts the amount and the deadline in the subject", () => {
    const mail = notice();
    expect(mail.subject).toBe("A customer disputed ¥1,500: reply by 9 January 2027");
    expect(mail.text).toContain("order #42 on Atelier <b>");
    expect(mail.text).toContain("did not receive what they bought");
    expect(mail.text).toContain("Reply by 9 January 2027, 23:59 UTC. If you do not, you lose the dispute and the money.");
    expect(mail.text).toContain("https://markii.shop/dashboard/orders/disputes/dp_1");
    expect(mail.text).toContain("You cannot refund this payment");
    expect(mail.html).not.toContain("Atelier <b>");
    expect(mail.text).not.toContain("test payment");
  });

  it("does not say money was taken when the bank is only asking", () => {
    const mail = notice({ status: "warning_needs_response" });
    expect(mail.text).toContain("No money has been taken.");
    expect(mail.text).not.toContain("out of your balance");
    expect(mail.text).not.toContain("You cannot refund");
  });

  it("invents no deadline, and warns that an appeal costs", () => {
    expect(notice({ replyBy: null }).text).not.toMatch(/by \d/);
    expect(notice({ status: "appeal_needs_response" }).text).toContain("fees that you do not get back");
  });

  it("covers a membership payment and a test payment", () => {
    const mail = notice({ orderNumber: null, orderUrl: null, storeName: null, livemode: false });
    expect(mail.text).toContain("paid for a membership.");
    expect(mail.text).toContain("No real money is involved.");
    expect(mail.text).not.toContain("See the order");
  });
});
