import { describe, expect, it } from "vitest";
import { MAIL_CATALOGUES } from "./i18n";
import { chargedWithoutAccessNotice, firstChargeMail, membershipEndedMail, membershipJoinedMail, renewalFailedMail, renewalProblemNotice } from "./membership";

/** What a member and a merchant are told when a renewal is not paid (D73). */

const member = {
  storeName: "Harbor <b>Goods</b>",
  tier: "Gold",
  amountMinor: 1900,
  currency: "USD",
  accessUntil: "January 4, 2027",
  payUrl: "https://invoice.stripe.com/i/abc?s=ap",
  lang: null,
};

describe("the member's mail", () => {
  it("says what was owed, what they still have, and where to pay", () => {
    const mail = renewalFailedMail(member);
    expect(mail.text).toContain("$19.00");
    expect(mail.text).toContain("until January 4, 2027");
    expect(mail.text).toContain(`Pay now: ${member.payUrl}`);
    expect(mail.html).toContain(member.payUrl);
    expect(mail.html).not.toContain("<b>Goods</b>");
  });

  /** What Visa and Mastercard ask a reminder to hold (D116). */
  it("says how much, when, and how to stop before a first charge", () => {
    const first = { ...member, date: "January 4, 2027", interval: "month" as const, free: true, accountUrl: "https://x.example/account" };
    const mail = firstChargeMail(first);
    expect(mail.subject).toContain("January 4, 2027");
    expect(mail.text).toContain("ends on January 4, 2027. We will then charge $19.00 to the card you saved");
    expect(mail.text).toContain("renews every month until you cancel");
    expect(mail.text).toContain("cancel before January 4, 2027 and you will not be charged");
    expect(mail.text).toContain("Manage or cancel your membership: https://x.example/account");
    expect(firstChargeMail({ ...first, interval: "year" }).text).toContain("renews every year");

    const lower = firstChargeMail({ ...first, free: false });
    expect(lower.text).toContain("ends on January 4, 2027. We will then charge you $19.00");
    expect(`${lower.subject}${lower.text}`).not.toMatch(/free|first/i);
  });

  it("confirms on joining what was paid, what comes next, and how to stop", () => {
    const joined = {
      ...member, joinedOn: "December 4, 2026", paidMinor: 950, date: "January 4, 2027",
      interval: "month" as const, free: false, accountUrl: "https://x.example/account",
    };
    const { text } = membershipJoinedMail(joined);
    expect(text).toContain("on December 4, 2026. It renews by itself until you cancel");
    expect(text).toContain("You paid $9.50 when you joined");
    expect(text).toContain("On January 4, 2027 we will charge you $19.00, and then again every month");
    expect(text).toContain("cancel online at any time");
    expect(text).toContain("https://x.example/account");
    const free = membershipJoinedMail({ ...joined, free: true, paidMinor: 0, interval: "year" }).text;
    expect(free).toContain("You paid nothing when you joined. Your free time runs until January 4, 2027");
    expect(free).toContain("every year");
  });

  it("does not promise access that has already run out", () => {
    expect(renewalFailedMail({ ...member, accessUntil: null }).text).toContain("on hold until the payment goes through");
    const over = membershipEndedMail({ ...member, accessUntil: null, storeUrl: "https://x.example" });
    expect(over.text).toContain("no longer have access");
    expect(over.text).not.toContain("still have access");
  });

  it("fills every placeholder in every language", () => {
    for (const lang of Object.keys(MAIL_CATALOGUES)) {
      for (const accessUntil of ["X", null]) {
        const mails = [
          renewalFailedMail({ ...member, lang, accessUntil }),
          membershipEndedMail({ ...member, lang, accessUntil, storeUrl: "https://x.example" }),
          firstChargeMail({ ...member, lang, date: "X", interval: accessUntil ? "month" : "year", free: accessUntil !== null, accountUrl: "https://x.example" }),
          membershipJoinedMail({
            ...member, lang, date: "X", joinedOn: "X", paidMinor: 0, interval: accessUntil ? "month" : "year", free: accessUntil !== null,
            accountUrl: "https://x.example",
          }),
        ];
        for (const m of mails) expect(`${m.subject}${m.text}`, lang).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("keeps a store's name from adding a line to the subject", () => {
    expect(renewalFailedMail({ ...member, storeName: "A\r\nBcc: x@y.z" }).subject).not.toMatch(/[\r\n]/);
  });
});

describe("the merchant's mail", () => {
  const base = {
    storeName: "Harbor Goods",
    tier: "Gold",
    memberEmail: "ana@example.com",
    accessUntil: null,
    url: "https://markii.shop/dashboard/customers/1",
  };

  it("says the member was emailed only when they were", () => {
    const failed = { ...base, kind: "failed", amountMinor: 1900, currency: "USD", retryAt: null } as const;
    expect(renewalProblemNotice({ ...failed, memberTold: true }).text).toContain("We emailed them a link to pay");
    expect(renewalProblemNotice({ ...failed, memberTold: false }).text).toContain("could not email them");
  });

  it("asks them to write when a reminder could not be sent", () => {
    const late = {
      ...base, kind: "not_reminded", memberTold: false, amountMinor: 1900, currency: "USD", chargeAt: new Date("2027-01-04T10:00:00Z"),
    } as const;
    const text = renewalProblemNotice({ ...late, free: true }).text;
    expect(text).toContain("joined Gold on Harbor Goods free. They will be charged $19.00 on January 4, 2027 at 10:00 AM UTC");
    expect(text).toContain("please write to them yourself");
    expect(text).not.toContain("ended");
    expect(renewalProblemNotice({ ...late, free: false }).text).toContain("at a lower first price");
    expect(renewalProblemNotice({ ...base, kind: "not_confirmed", memberTold: false }).text).toContain("could not send them the email that confirms it");
  });

  it("gives a retry date only when Stripe gave one", () => {
    const failed = { ...base, kind: "failed", memberTold: true, amountMinor: 1900, currency: "USD" } as const;
    expect(renewalProblemNotice({ ...failed, retryAt: new Date("2027-01-04T10:00:00Z") }).text).toContain("again on January 4, 2027 at 10:00 AM UTC");
    expect(renewalProblemNotice({ ...failed, retryAt: null }).text).toContain("depends on the retry settings");
  });
});

describe("a payment that gave the member nothing (D130)", () => {
  const ctx = {
    storeName: "Harbor <b>Goods</b>", tier: "Gold", memberEmail: "sam@example.com", amountMinor: 1900, currency: "USD",
    why: "offline" as const, renewal: false, invoiceId: "in_123", url: "https://x.example/c/1",
  };

  it("asks for the refund, and for the subscription to be stopped when nothing here can", () => {
    const first = chargedWithoutAccessNotice(ctx);
    expect(first.text).toContain("sam@example.com was charged $19.00 to join the Gold membership");
    expect(first.text).toContain("Your store was offline");
    expect(first.text).toContain("refund it there");
    expect(first.text).toContain("will charge them again");
    expect(first.text).toContain("in_123");
    expect(first.html).not.toContain("<b>Goods</b>");
    expect(chargedWithoutAccessNotice({ ...ctx, renewal: true }).text).not.toContain("will charge them again");
  });

  it("does not speak of a refund to somebody who paid nothing", () => {
    const free = chargedWithoutAccessNotice({ ...ctx, amountMinor: 0, tier: null, why: "not_sold" });
    expect(`${free.subject}${free.text}`).not.toMatch(/refund|charged \$|paid/i);
    expect(free.text).toContain("no longer gives a membership");
  });
});
