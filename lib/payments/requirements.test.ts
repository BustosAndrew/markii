import { describe, expect, it } from "vitest";
import { describeRequirements } from "./requirements";

describe("describeRequirements", () => {
  /** What Stripe really returned for a new US account, 2026-12-18. */
  it("words a new account's list, once per thing to provide", () => {
    expect(
      describeRequirements([
        "business_profile.mcc",
        "business_profile.product_description",
        "business_profile.support_phone",
        "business_profile.url",
        "business_type",
        "external_account",
        "representative.dob.day",
        "representative.dob.month",
        "representative.dob.year",
        "representative.email",
        "representative.first_name",
        "representative.last_name",
        "tos_acceptance.date",
        "tos_acceptance.ip",
      ]),
    ).toEqual([
      "your business category",
      "a description of what you sell",
      "your customer support contact details",
      "your website address",
      "your business type",
      "a bank account or debit card for payouts",
      "your acceptance of Stripe's terms",
      "the account representative's date of birth, email and name",
    ]);
  });

  it("tells proof of address from photo ID, and keeps people apart", () => {
    expect(
      describeRequirements([
        "individual.verification.document",
        "person_1AbC.verification.additional_document",
        "owners.address.line1",
        "company.verification.document",
      ]),
    ).toEqual([
      "a document that proves the business exists",
      "the account representative's photo ID",
      "a listed person's proof of address",
      "each owner's home address",
    ]);
  });

  it("keeps a code it does not know as one item, without showing it", () => {
    expect(describeRequirements(["brand_new.field", "representative.brand_new", "another_one"])).toEqual([
      "other details listed in the Stripe account",
    ]);
    expect(describeRequirements([])).toEqual([]);
  });
});
