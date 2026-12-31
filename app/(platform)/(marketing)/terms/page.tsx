import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, SupportEmail, type LegalSection } from "@/components/marketing/legal-page";
import { DUNNING_LADDER } from "@/lib/billing/dunning";
import { CLOSED_FOR_DAYS } from "@/lib/billing/standing";

export const metadata: Metadata = {
  title: "Terms of Service — Markii",
  description: "The agreement between you and Markii when you build and run a store: your account, payments, fees, content and what isn’t allowed.",
};

const day = (step: (typeof DUNNING_LADDER)[number]["step"]) => DUNNING_LADDER.find((d) => d.step === step)!.day;

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "This agreement",
    body: (
      <>
        <p>These terms are an agreement between you and Markii (“we”, “us”). They apply when you create an account, run a store or use anything else at markii.shop. By creating an account you agree to them. If you don’t agree, don’t use Markii.</p>
        <p>You must be at least 18 and able to enter into a contract. If you use Markii for a business, you’re agreeing for that business and confirm that you’re allowed to.</p>
        <p>Our <Link href="/privacy">Privacy Policy</Link> explains how we handle personal information, and our <Link href="/refunds">Refund Policy</Link> is part of these terms.</p>
      </>
    ),
  },
  {
    id: "account",
    title: "Your account",
    body: (
      <ul>
        <li>Give accurate details and keep your email address up to date. It’s how we reach you.</li>
        <li>Keep your password, authenticator, recovery codes and API tokens safe. You’re responsible for what’s done with them. If you think someone else has access, tell us straight away.</li>
        <li>Each account has one owner, who controls it and can pass it to someone else on the team. You’re responsible for what the people you invite do.</li>
      </ul>
    ),
  },
  {
    id: "store",
    title: "Your store and your customers",
    body: (
      <>
        <p><strong>You are the seller. Markii is not.</strong> We provide the software your store runs on. The sale is between you and your customer, and you’re responsible for:</p>
        <ul>
          <li>what you sell, how you describe it, and whether it’s legal and safe where you sell it;</li>
          <li>your prices, delivery, refunds and customer service;</li>
          <li>working out, collecting, reporting and paying the taxes on your sales, even if you use Markii’s tax tools;</li>
          <li>your own store’s terms, refund policy and privacy policy, and following consumer and privacy law;</li>
          <li>any custom code or outside service you add to your store.</li>
        </ul>
      </>
    ),
  },
  {
    id: "payments",
    title: "Payments from your customers",
    body: (
      <>
        <p>Your customers pay you through Stripe, on a Stripe account that is yours, whether you connect one you already have or open one through Markii Payments. You must accept and follow Stripe’s own terms. Stripe can decline a business, hold a payout or close an account, and those decisions are Stripe’s.</p>
        <p>Markii never holds your money. The only thing we take from a sale is our sales fee, described below. Stripe’s processing fees, refunds, disputes and chargebacks are yours to cover.</p>
      </>
    ),
  },
  {
    id: "fees",
    title: "Plans, fees and renewal",
    body: (
      <>
        <p>Your first month is free and doesn’t need a card. If you haven’t chosen a plan when it ends, we don’t charge you: your store goes offline until you choose one.</p>
        <p><strong>Paid plans renew automatically.</strong> We charge your card at the start of each month or year, at the price of your plan, until you cancel. You can cancel at any time on the Billing page, and your plan then runs to the end of the period you’ve paid for.</p>
        <p>Each plan also has a sales fee. It applies only to the part of your sales above your plan’s yearly threshold, and it’s normally taken out of each card payment. Current prices, thresholds and rates are on the <Link href="/pricing">pricing page</Link>. An Enterprise plan follows the terms agreed with you.</p>
        <p>Tax may be added to what you pay us. If a renewal payment fails, we’ll email you, and Stripe will try again. If it stays unpaid, some changes are paused after {day("restricted_growth")} days, all changes after {day("restricted_writes")} days, and your store goes offline after {day("suspended")} days. Paying brings everything back.</p>
        <p>If we raise a price or fee for a plan you’re already on, we’ll email you at least 30 days before it applies to you, so you can change plan or cancel first.</p>
      </>
    ),
  },
  {
    id: "not-allowed",
    title: "What isn’t allowed",
    body: (
      <>
        <p>Don’t use Markii to:</p>
        <ul>
          <li>break the law, or sell anything illegal, stolen or counterfeit;</li>
          <li>sell something Stripe doesn’t allow, or hide from Stripe what you sell;</li>
          <li>deceive people, take payment for things you don’t intend to supply, or pretend to be someone else;</li>
          <li>publish material that sexually exploits children, promotes violence or hatred against people, or harasses anyone;</li>
          <li>use someone else’s work, brand or personal information without the right to;</li>
          <li>send spam, or email people who’ve asked you to stop;</li>
          <li>spread malware, collect passwords or card details, or attack, overload or get around the limits and security of Markii or anyone else’s store.</li>
        </ul>
        <p>To report a store, or work of yours that’s being used without permission, email <SupportEmail /> with a link to the page and an explanation.</p>
      </>
    ),
  },
  {
    id: "content",
    title: "Your content",
    body: (
      <>
        <p><strong>What you put into Markii stays yours</strong>: your products, designs, files, writing and customer list. You allow us to store, copy, display and send it only as needed to run Markii for you, such as showing your products to shoppers and to the search engines, shopping sites and AI assistants that read public stores.</p>
        <p>You confirm that you have the rights to it. We don’t use your content or your customers’ details to train AI models.</p>
        <p>You can export your store, orders and customers from the dashboard. Please keep your own copies of anything important.</p>
      </>
    ),
  },
  {
    id: "ai",
    title: "Markii’s AI agents",
    body: (
      <>
        <p>Markii includes AI agents that can design pages, suggest products and answer questions. They’re in beta and can be wrong. Check what they make before you publish it, including prices, claims about products, and anything about law or tax. Nothing they write is professional advice.</p>
        <p>You’re responsible for what you approve and publish, as if you’d written it yourself. Each plan has a monthly limit on AI use.</p>
      </>
    ),
  },
  {
    id: "markii",
    title: "Markii’s software and themes",
    body: (
      <>
        <p>We own Markii, its name and its logo. While your account is open you may use the service to run your stores. Markii’s source code is also published under its own licences, and those decide what you may do with the code.</p>
        <p>Themes in the marketplace belong to their designers and come with a separate licence, which you see before you get one.</p>
      </>
    ),
  },
  {
    id: "ending",
    title: "Closing or suspending an account",
    body: (
      <>
        <p>The account’s owner can close it at any time in Settings. Your stores go offline at once. For {CLOSED_FOR_DAYS} days you can still export your data or reopen the account, and after that it’s deleted. The Privacy Policy lists the few records we keep.</p>
        <p>We may suspend an account, take down content or end this agreement if you break these terms, if your store puts customers, other sellers or Markii at risk, or if the law requires it. We’ll tell you why unless the law or someone’s safety prevents it. Where we can, we’ll let you put it right first. While an account is suspended you can still read your data. If you think we got it wrong, write to <SupportEmail />.</p>
      </>
    ),
  },
  {
    id: "service",
    title: "Changes and interruptions",
    body: <p>We add, change and remove features as Markii develops, and parts of it depend on other companies such as Stripe. We work to keep it running, but we can’t promise it will always be available or free of errors.</p>,
  },
  {
    id: "liability",
    title: "Limits on our responsibility",
    body: (
      <>
        <p>Markii is provided “as is” and “as available”. As far as the law allows, we make no other promises about it, including that it will be fit for a particular purpose or bring you sales.</p>
        <p>As far as the law allows, we aren’t liable for lost profits, sales, data or goodwill, or for indirect or consequential losses. The most we can owe you in total for everything connected with Markii is the larger of what you paid us in the 12 months before the claim arose and US$100.</p>
        <p>These limits don’t apply to anything the law doesn’t let us limit, such as fraud.</p>
        <p>If someone makes a claim against us because of what you sell, your content, or your breaking these terms or the law, you’ll cover our reasonable costs and losses from it.</p>
      </>
    ),
  },
  {
    id: "law",
    title: "Which law applies",
    body: (
      <>
        <p>The law of the State of California, United States, applies to these terms, leaving out its rules on conflicts of law. Disputes go to the state or federal courts in California. If you’re a consumer, you keep any protection the law where you live gives you.</p>
        <p>Please write to us first at <SupportEmail />. Most problems can be sorted out that way.</p>
      </>
    ),
  },
  {
    id: "changes",
    title: "Changes to these terms",
    body: (
      <>
        <p>We may update these terms. The date at the top shows when they last changed. If a change matters to you, we’ll email the account’s owner before it applies. If you keep using Markii after that, you accept the new terms.</p>
        <p>If a court finds that part of these terms can’t be enforced, the rest still applies. You can’t transfer this agreement to someone else without our permission, except by transferring your account in Settings.</p>
      </>
    ),
  },
  { id: "contact", title: "Contact", body: <p>Write to <SupportEmail /> or use the <Link href="/contact">contact form</Link>.</p> },
];

export default function TermsPage() {
  return (
    <LegalPage
      href="/terms"
      intro={<p>These are the rules for using Markii to run a store. In short: you own your store and what’s in it, you’re the seller, and Markii provides the software.</p>}
      sections={sections}
    />
  );
}
