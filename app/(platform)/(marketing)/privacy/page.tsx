import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, SupportEmail, type LegalSection } from "@/components/marketing/legal-page";
import { CLOSED_FOR_DAYS } from "@/lib/billing/standing";
import { DOCUMENT_KEEP_DAYS, MIN_CART_DAYS, PAGE_VIEW_MONTHS, STRIPE_CONTENT_DAYS } from "@/lib/retention";

export const metadata: Metadata = {
  title: "Privacy Policy — Markii",
  description: "What personal information Markii collects from sellers, visitors and shoppers, why, who it’s shared with, and how long it’s kept.",
};

/** The companies that handle personal information for Markii. **A new one is added here in the change that starts using it.** */
const providers = [
  ["Vercel", "Runs the site and stores’ pages, and keeps uploaded files."],
  ["Supabase", "Keeps our database and handles sign-in."],
  ["Stripe", "Takes payments, for your plan and for sales in stores, and pays sellers."],
  ["Amazon Web Services", "Sends the emails stores send, such as receipts."],
  ["Resend", "Sends Markii’s own emails, such as sign-in codes and billing notices, and delivers contact form messages to us."],
  ["Anthropic", "Provides the AI model behind Markii’s agents and Test Lab. It receives what the agent needs for the task, only when someone uses them."],
];

const sections: LegalSection[] = [
  {
    id: "who",
    title: "Who this covers",
    body: (
      <>
        <p>This policy covers people who visit markii.shop, people who have a Markii account, and people who shop at a store built with Markii.</p>
        <p><strong>If you’re a shopper</strong>, the store you use decides what it collects from you and why. Markii handles that information for the store. Read the store’s own privacy policy and send it your questions and requests first.</p>
      </>
    ),
  },
  {
    id: "sellers",
    title: "What we collect from sellers",
    body: (
      <ul>
        <li><strong>Account details:</strong> your name or company, email address, password (kept scrambled, never readable) and two-factor sign-in details.</li>
        <li><strong>Billing details:</strong> your billing address and your payment history with us. You give your card to Stripe. We don’t receive its full number.</li>
        <li><strong>What you put in your store:</strong> products, pages, files, orders, customers and settings.</li>
        <li><strong>Activity:</strong> the changes made in your account and who made them, with the IP address and browser used, and the devices you’re signed in on. This helps you and us spot someone who shouldn’t be there.</li>
        <li><strong>AI agents:</strong> your messages to them, their replies, and pictures or documents you add.</li>
        <li><strong>Messages to us:</strong> what you send by email or the contact form.</li>
      </ul>
    ),
  },
  {
    id: "shoppers",
    title: "What stores collect from shoppers",
    body: (
      <>
        <ul>
          <li><strong>Orders:</strong> your email address, what you bought and, if something is delivered, your name, address and phone number if you give it.</li>
          <li><strong>Payment:</strong> your card details go straight to Stripe. Markii and the store don’t see the full number.</li>
          <li><strong>An account, if you make one:</strong> your email address, password (kept scrambled), saved addresses and memberships.</li>
          <li><strong>Downloads:</strong> when a file you bought is downloaded, with the IP address and browser used. This enforces download limits and settles disputes.</li>
          <li><strong>Forms:</strong> what you write in a store’s contact form.</li>
          <li><strong>Visits:</strong> which page was opened, the type of browser or AI assistant, and the site it came from if known. We don’t keep your IP address with a visit or follow you from page to page.</li>
        </ul>
        <p>A store can add its own code, such as advertising or analytics tools, which may collect more. That is the store’s choice, and its privacy policy should say so.</p>
      </>
    ),
  },
  {
    id: "use",
    title: "How we use it",
    body: (
      <>
        <ul>
          <li>to run Markii and the stores on it, take payment and send the emails they need;</li>
          <li>to answer you and help when something goes wrong;</li>
          <li>to keep accounts safe and to stop fraud, spam and attacks;</li>
          <li>to work out our fees, keep our accounts and follow the law;</li>
          <li>to find and fix faults and improve Markii.</li>
        </ul>
        <p><strong>We don’t sell personal information, share it for advertising, or use it to train AI models.</strong></p>
        <p>Where UK or EU law applies, our reasons are that we need it for our agreement with you, that the law requires it, or that we have a legitimate interest, such as keeping Markii secure. Where we rely on your consent, you can withdraw it.</p>
      </>
    ),
  },
  {
    id: "sharing",
    title: "Who we share it with",
    body: (
      <>
        <p>These companies handle information for us so that Markii works:</p>
        <dl className="divide-y divide-border border-y border-border">
          {providers.map(([name, purpose]) => (
            <div key={name} className="grid gap-x-6 py-3 sm:grid-cols-[11rem_1fr]">
              <dt>{name}</dt>
              <dd>{purpose}</dd>
            </div>
          ))}
        </dl>
        <p>If a seller connects another service, such as Google Merchant Center, we send it what that connection needs. Stripe also uses payment information under its own privacy policy.</p>
        <p>We may also share information when the law requires it, to protect someone’s safety or rights, or with a new owner if Markii is sold, who would have to follow this policy.</p>
        <p>We and these companies may handle information in the United States and other countries, whose privacy laws may differ from yours.</p>
      </>
    ),
  },
  {
    id: "keeping",
    title: "How long we keep it",
    body: (
      <>
        <ul>
          <li><strong>Account and store information:</strong> while the account is open. When its owner closes it, everything is deleted after {CLOSED_FOR_DAYS} days, except our own records of sales amounts and fees, and themes other sellers got from that account.</li>
          <li><strong>Carts nobody bought:</strong> deleted after a period each store chooses, at least {MIN_CART_DAYS} days after the cart stops working.</li>
          <li><strong>Store visits:</strong> {PAGE_VIEW_MONTHS} months.</li>
          <li><strong>What Stripe tells us about payments:</strong> the full details for {STRIPE_CONTENT_DAYS} days. The order itself stays with the store.</li>
          <li><strong>Documents given to an AI agent:</strong> {DOCUMENT_KEEP_DAYS} days.</li>
          <li><strong>Messages to us:</strong> for as long as we need them to help you and keep a record.</li>
        </ul>
        <p>If you’ve asked not to be emailed, we keep your address on that list so we can respect it. Deleted information can remain in backups for a while before it’s gone from those too.</p>
      </>
    ),
  },
  {
    id: "cookies",
    title: "Cookies",
    body: (
      <>
        <p>We use only cookies and browser storage that make Markii work. There are no advertising or tracking cookies, so there’s no cookie banner.</p>
        <ul>
          <li><strong>On markii.shop:</strong> keeping you signed in, and remembering the organization you’re working in, your time zone, light or dark mode, and notices you’ve closed.</li>
          <li><strong>In a store:</strong> keeping your cart and keeping you signed in. Stripe may set its own cookies at checkout to prevent fraud.</li>
        </ul>
        <p>You can delete or block cookies in your browser, but you won’t stay signed in and carts won’t work. Because we don’t track you across sites, we treat everyone the same whether or not their browser sends a “Do Not Track” signal.</p>
      </>
    ),
  },
  {
    id: "choices",
    title: "Your choices and rights",
    body: (
      <>
        <p>Depending on where you live, including California, the UK and the EU, you may have the right to see the personal information we hold about you, get a copy, correct it, delete it, or object to how it’s used. We won’t treat you differently for asking.</p>
        <ul>
          <li><strong>If you have a Markii account,</strong> you can export your store and close the account yourself in the dashboard. For anything else, email <SupportEmail />.</li>
          <li><strong>If you’re a shopper,</strong> ask the store. It can correct your details and erase them. If you can’t reach it, write to us and we’ll help.</li>
        </ul>
        <p>We’ll check that it’s really you before we act, usually by replying to the address we have. Someone else can ask for you if you’ve given them permission. If you’re unhappy with our answer, you can complain to your local privacy regulator.</p>
      </>
    ),
  },
  {
    id: "security",
    title: "Security",
    body: <p>Connections to Markii are encrypted, everyone who runs a store has to use two-factor sign-in, and files for sale are kept private. No system is perfectly safe. If something happens that puts your information at risk, we’ll tell you as the law requires.</p>,
  },
  {
    id: "children",
    title: "Children",
    body: <p>Markii accounts are for adults. We don’t knowingly collect information from children under 13. If you think a child has given us some, email us and we’ll delete it.</p>,
  },
  {
    id: "changes",
    title: "Changes and contact",
    body: (
      <>
        <p>If we change this policy, we’ll update the date at the top. If a change matters to you, we’ll email account owners before it applies.</p>
        <p>For any question about privacy, write to <SupportEmail /> or use the <Link href="/contact">contact form</Link>.</p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      href="/privacy"
      intro={<p>This explains what personal information Markii collects, what we do with it, and what you can ask us to do.</p>}
      sections={sections}
    />
  );
}
