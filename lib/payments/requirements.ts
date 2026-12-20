/**
 * Stripe's requirement codes (`external_account`, `representative.dob.day`) in
 * words a merchant can act on. Pure, and safe to import from a client component.
 *
 * Stripe publishes no complete list, so an unknown code becomes one generic item
 * that says where to look. It is never shown raw and never dropped: dropping it
 * would tell a merchant they were finished while Stripe was still waiting.
 */

const ACCOUNT: [RegExp, string][] = [
  [/^external_account/, "a bank account or debit card for payouts"],
  [/^tos_acceptance/, "your acceptance of Stripe's terms"],
  [/^business_type/, "your business type"],
  [/^business_profile\.mcc/, "your business category"],
  [/^business_profile\.url/, "your website address"],
  [/^business_profile\.product_description/, "a description of what you sell"],
  [/^business_profile\.support_/, "your customer support contact details"],
  [/^business_profile\.annual_revenue/, "your yearly revenue"],
  [/^business_profile\.estimated_worker_count/, "how many people work in the business"],
  [/^settings\..*statement_descriptor/, "the name shown on customers' card statements"],
  [/^company\.name/, "the business's legal name"],
  [/^company\.address/, "the business address"],
  [/^company\.phone/, "the business phone number"],
  [/^company\.(tax_id|registration_number|id_number)/, "the business tax or registration number"],
  [/^company\.structure/, "the business's legal structure"],
  [/^(company\.verification|company_license|company_memorandum)/, "a document that proves the business exists"],
  [/^bank_account_ownership_verification/, "proof that you own the bank account"],
  [/^(company\.)?(owners|directors|executives)_provided/, "confirmation that every owner, director and executive is listed"],
  [/^interv_/, "a reply to a review Stripe has open on the account"],
];

const PEOPLE: [RegExp, string][] = [
  [/^(individual|representative)\./, "the account representative's"],
  [/^owners?\./, "each owner's"],
  [/^directors?\./, "each director's"],
  [/^executives?\./, "each executive's"],
  [/^legal_guardian\./, "the legal guardian's"],
  [/^person_[^.]+\./, "a listed person's"],
];

const PERSON: [RegExp, string][] = [
  [/^(first_name|last_name|full_name)/, "name"],
  [/^dob/, "date of birth"],
  [/^(address|registered_address)/, "home address"],
  [/^email/, "email"],
  [/^phone/, "phone number"],
  [/^(id_number|ssn_last_4)/, "tax or national ID number"],
  [/^verification\.additional_document/, "proof of address"],
  [/^(verification|passport)/, "photo ID"],
  [/^proof_of_liveness/, "identity check"],
  [/^relationship\.title/, "job title"],
  [/^relationship/, "role in the business"],
  [/^nationality/, "nationality"],
];

const OTHER = "other details listed in the Stripe account";

const match = (rules: [RegExp, string][], code: string) => rules.find(([rule]) => rule.test(code))?.[1];

/** One phrase per thing to provide; three `dob` codes are one date of birth. */
export function describeRequirements(codes: string[]): string[] {
  const account = new Set<string>();
  const people = new Map<string, Set<string>>();
  let other = false;

  for (const code of codes) {
    const person = PEOPLE.find(([rule]) => rule.test(code));
    if (!person) {
      const phrase = match(ACCOUNT, code);
      if (phrase) account.add(phrase);
      else other = true;
      continue;
    }
    const detail = match(PERSON, code.replace(person[0], ""));
    if (!detail) other = true;
    else people.set(person[1], (people.get(person[1]) ?? new Set()).add(detail));
  }

  return [
    ...account,
    ...[...people].map(([who, details]) => {
      const list = [...details];
      const last = list.pop();
      return `${who} ${list.length ? `${list.join(", ")} and ${last}` : last}`;
    }),
    ...(other ? [OTHER] : []),
  ];
}
