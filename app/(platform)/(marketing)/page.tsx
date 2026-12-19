import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Download, Package, Users } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { NextStep } from "@/components/marketing/next-step";
import { StoreExample } from "@/components/marketing/store-example";
import { ButtonLink } from "@/components/ui/button";
import { planPricing } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Markii — Build an online store for shoppers and AI agents",
  description: "Sell physical goods, downloads and memberships. Design your storefront, manage orders and take payments through your own Stripe account or Markii Payments.",
};

const examples = [
  { icon: Package, title: "Physical goods", body: "Sell a lamp in three finishes. Set a price and track stock for each one, then let shoppers choose gift wrap in the cart." },
  { icon: Download, title: "Digital downloads", body: "Sell the plans to build it. Deliver a private download link after payment and set how long it stays valid." },
  { icon: Users, title: "Memberships", body: "Teach a design workshop. Give members access to private lessons with a one-time purchase or a recurring subscription." },
];

export default function Home() {
  const starter = planPricing("starter");
  return (
    <>
      <section className="mx-auto grid max-w-5xl items-center gap-8 px-6 pt-12 pb-16 md:grid-cols-2 md:gap-7 md:py-20 lg:gap-14 lg:py-24">
        <div className="max-md:mx-auto max-md:max-w-xl max-md:text-center">
          <h1 className="text-[clamp(2.65rem,6.15vw,4.25rem)] leading-[1.04] font-semibold tracking-[-0.04em] text-balance">
            One store for shoppers and{" "}
            <span className="relative inline-block whitespace-nowrap">
              AI agents.
              <svg aria-hidden="true" viewBox="0 0 285 14" className="absolute inset-x-0 -bottom-[0.21em] w-full fill-brand">
                <path d="M2 10Q120 -8 282 8Q286 9 283 12Q133 3 4 14Q0 14 2 10Z" />
              </svg>
            </span>
          </h1>
          <p className="mt-7 max-w-md text-base leading-7 text-pretty text-foreground/75 max-md:mx-auto sm:text-lg sm:leading-8">
            Sell products, downloads and memberships online. Markii turns your catalog into a storefront AI shopping agents can read.
          </p>
          <div className="mt-7 flex flex-wrap gap-3 max-md:justify-center">
            <ButtonLink href="/sign-up" className="px-5 py-3">Start free <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/pricing" variant="secondary" className="px-5 py-3">View pricing</ButtonLink>
          </div>
          <p className="mt-3 text-sm text-foreground/70">One month free. No credit card required.</p>
        </div>
        <div className="mx-auto w-full max-w-lg">
          <StoreExample />
          <p className="mt-3 text-center text-sm text-foreground/70">Choose a finish, then switch views to compare.</p>
        </div>
      </section>

      <section id="capabilities" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
          <h2 className="max-w-2xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            Sell the lamp, the plans, or the class.
          </h2>
          <div className="mt-9 grid gap-8 md:grid-cols-3">
            {examples.map(({ icon: Icon, title, body }) => (
              <article key={title}>
                <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                  <Icon size={20} strokeWidth={1.7} /> {title}
                </h3>
                <p className="mt-2 leading-7 text-pretty text-foreground/75">{body}</p>
              </article>
            ))}
          </div>
          <Link href="/features" className="mt-8 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Explore all features <ArrowRight size={17} />
          </Link>
        </div>
      </section>

      <section id="how" className="mx-auto grid max-w-5xl scroll-mt-24 gap-9 px-6 py-16 md:grid-cols-2 md:py-20">
        <div>
          <h2 className="max-w-sm text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            From your first listing to opening day
          </h2>
          <Link href="/overview" className="mt-5 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            Take the product tour <ArrowRight size={17} />
          </Link>
        </div>
        <ol className="divide-y divide-border">
          {[
            ["Bring your catalog", "Add products by hand or import them from a CSV file, Shopify or WooCommerce."],
            ["Make the store yours", "Start with a theme, customize the layout and preview your changes before publishing."],
            ["Connect payments and go live", "Set up payments, taxes and shipping where needed. Check your store’s readiness before sharing the link."],
          ].map(([title, body], i) => (
            <li key={title} className="flex gap-4 py-5 first:pt-0 last:pb-0">
              <span className="text-lg font-semibold text-foreground/60">{i + 1}.</span>
              <div>
                <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
                <p className="mt-1 leading-7 text-foreground/75">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-border-nav bg-surface">
        <div className="mx-auto grid max-w-5xl gap-8 px-6 py-14 md:grid-cols-2 md:py-20">
          <div>
            <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
              Bring your Stripe account, or let us open one.
            </h2>
            <p className="mt-4 max-w-sm leading-7 text-foreground/75">
              No Stripe account? Set up Markii Payments from your dashboard. Either way, Stripe pays you directly and charges its usual fees. Markii never holds your money, and our price is the same.
            </p>
          </div>
          <div>
            <h3 className="text-xl font-semibold tracking-tight">
              Starter is {formatMinor(starter.annualPerMonthMinor, "USD")}/month billed yearly
            </h3>
            <p className="mt-3 leading-7 text-foreground/75">
              Beyond the subscription, Markii charges a sales fee only on the amount above your plan’s annual threshold. Physical and digital sales each get a separate threshold.
            </p>
            <Link className="mt-5 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover" href="/pricing">
              Compare plans and fees <ArrowRight size={17} />
            </Link>
          </div>
        </div>
      </section>
      <NextStep />
    </>
  );
}
