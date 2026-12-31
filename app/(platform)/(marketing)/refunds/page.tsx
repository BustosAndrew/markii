import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, SupportEmail, type LegalSection } from "@/components/marketing/legal-page";

export const metadata: Metadata = {
  title: "Refund Policy — Markii",
  description: "When Markii refunds a plan, what happens when you cancel, and who to ask about something you bought from a store.",
};

const sections: LegalSection[] = [
  {
    id: "plans",
    title: "Markii plans",
    body: (
      <>
        <p>Every account starts with one free month, and we don’t ask for a card, so you can try Markii before you pay for it.</p>
        <p>
          <strong>Once you’ve paid for a plan, we don’t refund it</strong>, whether it’s monthly or yearly and whether or not you used all of it. That includes add-ons such as Chargeback Assist.
        </p>
      </>
    ),
  },
  {
    id: "exceptions",
    title: "When we do refund",
    body: (
      <>
        <p>We’ll refund a payment to Markii if:</p>
        <ul>
          <li>you were charged by mistake, such as after you had already cancelled;</li>
          <li>you were charged twice for the same thing, or the wrong amount;</li>
          <li>the law where you live says you’re owed a refund.</li>
        </ul>
        <p>Nothing here takes away rights the law gives you.</p>
      </>
    ),
  },
  {
    id: "cancelling",
    title: "Cancelling or changing your plan",
    body: (
      <>
        <p>You can cancel at any time on the Billing page of your dashboard. Your plan keeps working until the end of the period you’ve paid for, and you aren’t charged again.</p>
        <p>If you move to a cheaper plan partway through a period, the difference for the days left is taken off your next invoices. Before you confirm a change, the Billing page shows what you’ll pay. Credit from a change isn’t paid out as cash.</p>
      </>
    ),
  },
  {
    id: "sales-fee",
    title: "Markii’s sales fee",
    body: (
      <p>
        If you refund an order that Markii took a <Link href="/pricing">sales fee</Link> from, we return the same share of the fee. Refund half the order and you get half the fee back. The same happens if you lose a customer’s payment dispute. Stripe’s own processing fees are Stripe’s, and its terms decide whether they’re returned.
      </p>
    ),
  },
  {
    id: "stores",
    title: "Something you bought from a store",
    body: (
      <>
        <p>Stores built with Markii are run by independent sellers. The seller takes your payment, sets their own refund policy and makes any refund, so <strong>contact the store you bought from</strong>. Your order email comes from the store and you can reply to it.</p>
        <p>Markii doesn’t hold the money and can’t refund the order for them. If a store seems to be fraudulent, tell us at <SupportEmail />.</p>
      </>
    ),
  },
  {
    id: "themes",
    title: "Themes",
    body: <p>Themes in the marketplace are sold by their designers, who are paid directly. A purchase is final unless the designer agrees to a refund. If they refund it in full, your licence ends and you have to stop using the theme.</p>,
  },
  {
    id: "ask",
    title: "How to ask",
    body: (
      <p>
        Email <SupportEmail /> from the address you use for Markii. Tell us the date and amount of the charge and what went wrong. If we agree a refund, it goes back to the card you paid with. How long it takes to appear depends on your bank.
      </p>
    ),
  },
];

export default function RefundsPage() {
  return (
    <LegalPage
      href="/refunds"
      intro={<p>This covers what you pay Markii for your store. If you bought something from a store that uses Markii, <a href="#stores" className="font-medium text-brand hover:text-brand-hover">ask that store</a>.</p>}
      sections={sections}
    />
  );
}
