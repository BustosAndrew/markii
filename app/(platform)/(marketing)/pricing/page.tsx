import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { FeeEstimate } from "@/components/marketing/fee-estimate";
import { NextStep } from "@/components/marketing/next-step";
import { planNames, planPrice } from "@/components/marketing/price";
import { PlanComparison } from "@/components/marketing/plan-comparison";
import { tokenAmount } from "@/lib/ops-agents/config";
import { planCatalog } from "@/lib/plans";
import { MAX_FILE_BYTES, MAX_PHOTO_BYTES, limitLabel } from "@/lib/upload-limits";

export const metadata: Metadata = {
  title: "Pricing — Markii",
  description: "Compare monthly and yearly plans, storefront limits and fees on physical and digital sales. Try Markii for one month without a credit card.",
};

const included = [
  "Unlimited staff seats",
  "API and MCP access",
  "Digital delivery and memberships",
  "Product listings AI agents can read",
  `Files for sale up to ${limitLabel(MAX_FILE_BYTES)} each`,
  "Visual store builder with optional AI (beta, monthly usage limits)",
];

const storage = planCatalog().map((plan) => `${plan.media.storageGb} GB on ${planNames[plan.planId]}`);

const aiUse = planCatalog().map((plan) => `${tokenAmount(plan.aiTokensPerMonth.sonnet)} on ${planNames[plan.planId]}`);

const questions = [
  ["What happens when my free month ends?", "You won’t be charged automatically if you haven’t subscribed. Your storefront stops taking orders and goes offline. You can still sign in, read your data and choose a plan to reopen it."],
  ["Do I pay more to use my own Stripe account?", "No. Stripe charges its processing fees whether you connect your own account or open one through Markii Payments. Markii’s plans and sales fee are the same either way."],
  ["Who pays the sales fee?", "You do, out of the payout. Shoppers pay your normal price. When a card sale goes above your threshold, Stripe sends Markii its fee and pays you the rest. If you refund the order, Markii returns the same share of its fee."],
  ["What counts toward the threshold?", "Everything you sell, after discounts and refunds and without shipping and taxes. Physical goods, downloads, memberships and membership renewals are added together, across all the stores on your account."],
  ["What if I sell in another currency?", "The threshold is in US dollars. Each sale is converted at the European Central Bank’s latest daily rate, and that amount never changes afterwards. Any fee comes out in the currency the shopper paid."],
  ["Does crossing the threshold change my plan?", "No. Only the part of your sales above it carries a fee, and the count starts again from zero every January 1 (UTC)."],
  ["How large can my uploads be?", `Each file you sell can be up to ${limitLabel(MAX_FILE_BYTES)}. Together your files can use ${storage.slice(0, -1).join(", ")} and ${storage.at(-1)}. Product photos can be up to ${limitLabel(MAX_PHOTO_BYTES)} each and don’t use up that storage.`],
  ["How much AI use is included?", `Every plan includes Markii’s AI agents, which are in beta. Each month your whole team shares one allowance. In tokens with Sonnet, that is ${aiUse.slice(0, -1).join(", ")} and ${aiUse.at(-1)}. The free month includes the Starter amount, and Enterprise the Scale amount. You choose the model for each message: the same allowance covers 20 times as many tokens with Haiku, or half as many with Opus. Tokens are the pieces of text an agent reads and writes, including its instructions and the store details it looks up. When the allowance runs out, the agents stop until the 1st of the next month. You aren’t charged extra.`],
  ["What does Enterprise include?", "A price, sales threshold, fee rates and store limit agreed for your business. You can also pay the sales fee on a monthly invoice instead of from each sale. Enterprise is billed monthly."],
];

export default function PricingPage() {
  const physicalMinor = 106_800;
  const digitalMinor = 50_000;
  const starterThresholdMinor = planCatalog()[0].gmvThresholdMinor;
  return (
    <>
      <section className="mx-auto max-w-5xl px-6 pt-14 pb-16 sm:pt-20">
        <div className="mx-auto max-w-2xl text-center">
          <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-6xl">
            Start with a{" "}
            <span className="whitespace-nowrap">free month.</span>
          </h1>
          <p className="mx-auto mt-7 max-w-xl text-lg leading-8 text-pretty text-foreground/75">
            No card required. Choose a paid plan to stay online after your trial. Every plan includes unlimited staff.
          </p>
        </div>
        <PlanComparison />
        <p className="mx-auto mt-5 max-w-2xl text-center text-sm leading-6 text-pretty text-foreground/75">
          Prices in USD before tax. Stripe processing fees are separate. Markii charges no extra fee for connecting your own Stripe account.
        </p>
        <div className="mt-3 text-center">
          <Link href="#sales-fee" className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Estimate your sales fee <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      <section id="sales-fee" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto grid max-w-5xl items-center gap-8 px-6 py-14 md:grid-cols-2 md:py-20 lg:gap-20">
          <div>
            <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
              When does Markii charge a sales fee?
            </h2>
            <p className="mt-5 leading-7 text-foreground/75">
              Imagine an artist earns {planPrice(physicalMinor)} from framed prints and {planPrice(digitalMinor)} from digital artwork in their first month. Starter has no sales fee on the first {planPrice(starterThresholdMinor)} of sales each year, so the fee applies to {planPrice(physicalMinor + digitalMinor - starterThresholdMinor)}. That part is split between prints and downloads by how much of each was sold, because their rates differ.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              That limit is called the threshold. Physical and digital sales count toward it together, starting from zero every January 1. The fee comes out of your payout from each card sale. Shoppers pay your normal price.
            </p>
            <p className="mt-4 leading-7 text-foreground/75">
              Try your own monthly sales after discounts and refunds, excluding tax and shipping. Switch plans to compare the fees.
            </p>
          </div>
          <FeeEstimate physicalMinor={physicalMinor} digitalMinor={digitalMinor} />
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-7 border-b border-border px-6 py-14 sm:py-20 lg:grid-cols-[1fr_2fr]">
        <div>
          <h2 className="text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">On every plan</h2>
          <Link href="/features" className="mt-4 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Explore all features <ArrowRight size={16} />
          </Link>
        </div>
        <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:pt-1.5">
          {included.map((item) => (
            <li key={item} className="flex items-start gap-2.5 leading-6 text-foreground/75">
              <Check size={17} aria-hidden="true" className="mt-1 shrink-0 text-brand" />
              {item}
            </li>
          ))}
        </ul>
      </section>
      <section className="mx-auto grid max-w-5xl gap-7 border-b border-border px-6 py-14 sm:py-20 md:grid-cols-[2fr_3fr]">
        <h2 className="text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">Pricing questions</h2>
        <div className="divide-y divide-border">
          {questions.map(([question, answer]) => (
            <details key={question} className="group">
              <summary className="flex items-center justify-between gap-3 py-4 font-medium hover:text-brand">
                {question}
                <ChevronDown size={18} className="shrink-0 group-open:rotate-180 motion-safe:transition-transform" />
              </summary>
              <p className="pb-5 leading-7 text-foreground/75">{answer}</p>
            </details>
          ))}
        </div>
      </section>
      <NextStep title="Try it free, then pick a plan." />
    </>
  );
}
