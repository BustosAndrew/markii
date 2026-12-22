import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, FileDown, LockKeyhole } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { BuilderExample } from "@/components/marketing/builder-example";
import { Lamp } from "@/components/marketing/lamp";
import { NextStep } from "@/components/marketing/next-step";
import { CandlePhoto, CandleThemes, exampleCandle, exampleLamp, LampThemes } from "@/components/marketing/store-example";
import {
  candleSale, ChecklistVisual, DiscoveryVisual, FirstProductVisual, ImportVisual, lampSale, OldLinksVisual, PaymentVisual, ShippingVisual, VariantsVisual,
} from "@/components/marketing/store-visuals";
import { TourSwitch, TourView } from "@/components/marketing/tour-switch";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "How to launch and run a store with Markii",
  description: "Starting your first online store or moving one you already run? Follow an example shop from setup to its first shipped order on Markii.",
};

type Step = { title: string; visual: ReactNode; body: string; detail: string; link: string; href: string };

const [cherry, olive, ink] = exampleLamp.variants;
const price = (minor: number) => formatMinor(minor, "USD");

const firstStore: Step[] = [
  {
    title: "Add your first product",
    visual: <FirstProductVisual />,
    body: `Elm Street Candles has only sold to friends and neighbors. The owner adds one candle with a photo, a short description and a price of ${price(exampleCandle.priceMinor)}.`,
    detail: "One product is enough to open. Add sizes or scents later, each with its own price and stock count.",
    link: "Products and inventory",
    href: "/features#selling",
  },
  {
    title: "Choose how your store looks",
    visual: <BuilderExample variant="candles" />,
    body: "Pick a theme, add your photos and drag blocks into order. You don’t need to know any code. If a blank page is hard to start from, ask the optional AI builder for a first draft and edit it yourself.",
    detail: "Preview it on a phone and a desktop. Nothing changes for shoppers until you publish. AI assistance is in beta with monthly usage limits.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Get set up to be paid",
    visual: <PaymentVisual {...candleSale} />,
    body: "Never taken cards before? Open a Stripe account through Markii Payments. Stripe asks you to verify your identity and add a bank account before you can take payments.",
    detail: "Stripe charges its own processing fee on each payment and sends you the rest. Markii bills your plan separately, and any sales fee comes out of the payout once you pass your plan’s threshold.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Work through the checklist and open",
    visual: (
      <ChecklistVisual
        caption={`Example setup checklist · ${exampleCandle.store}`}
        done={["Add products", "Set up payments", "Set up shipping", "Decide on tax"]}
        next="Put the store live"
      />
    ),
    body: "The setup checklist shows what’s left before you can take an order. Choose where you ship and what you charge for it, then decide how to handle tax.",
    detail: "Your store gets its own web address, so you can open before buying a domain. Tax rules depend on where you live and sell. Ask an accountant if you’re not sure.",
    link: "Checkout and payments",
    href: "/features#checkout",
  },
  {
    title: "Help your first shoppers find you",
    visual: (
      <DiscoveryVisual query="Find a soy candle under $30." name={exampleCandle.name} option={exampleCandle.option} priceMinor={exampleCandle.priceMinor} photo={<CandlePhoto thumbnail />} />
    ),
    body: "A new store doesn’t come with visitors. Start by sharing the link with people who already like your work. Clear names, photos and descriptions also help search engines and AI shopping assistants understand what you sell.",
    detail: "The readiness report points out missing product details. Each search engine or assistant decides what to show, so no store is guaranteed a recommendation.",
    link: "Shopping agents and search",
    href: "/features#agents",
  },
  {
    title: "Ship your first order",
    visual: <ShippingVisual store={exampleCandle.store} priceMinor={exampleCandle.priceMinor} />,
    body: "The order appears in your dashboard and the customer gets a receipt by email. Pack the candle, buy a label from your carrier, then add the tracking number so the customer can follow it.",
    detail: "Need to refund someone? Do it from the same order page. You can download your orders as a CSV for your records.",
    link: "Order management",
    href: "/features#orders",
  },
];

const movingStore: Step[] = [
  {
    title: "Bring your products over",
    visual: <ImportVisual />,
    body: "Milo Studio already sells lamps online. The owner can paste a Shopify or WooCommerce store URL or upload a CSV, then review the listings before saving them.",
    detail: "Product photos are copied to Markii too. A store URL brings in up to 1,000 products at a time, and your old store stays open and unchanged while you work.",
    link: "Import options",
    href: "/features#selling",
  },
  {
    title: "Check prices and stock",
    visual: <VariantsVisual />,
    body: `Options from Shopify and WooCommerce come over as variants with their own prices. Milo checks that ${cherry.title} and ${olive.title} are ${price(cherry.priceMinor)} each and ${ink.title} is ${price(ink.priceMinor)}.`,
    detail: "Most stores don’t publish their stock counts. Markii flags those products and sets them to zero until you enter what you have on hand.",
    link: "Catalog and inventory",
    href: "/features#selling",
  },
  {
    title: "Rebuild the storefront",
    visual: <BuilderExample />,
    body: "The import covers products, not your old design. Start from a theme and arrange the pages yourself, or describe your current look to the optional AI builder and edit its draft.",
    detail: "Preview it on mobile and desktop before you publish. Developers can add custom CSS, HTML and scripts. AI assistance is in beta with monthly usage limits.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Keep your domain and old links",
    visual: <OldLinksVisual />,
    body: "Add a DNS record to prove you own your domain. When the new store is ready, point the domain at Markii.",
    detail: "Product addresses will change, so list the old links and where each should go. Add them one at a time or upload a CSV, and saved links and search results keep working.",
    link: "Domains and redirects",
    href: "/features#storefront",
  },
  {
    title: "Connect your payments",
    visual: <PaymentVisual {...lampSale} />,
    body: "Already have a Stripe account? Connect it. Markii charges nothing extra for using your own. If your current platform handles card payments for you, open a Stripe account through Markii Payments.",
    detail: "Set your shipping rates and tax again before you switch. Stripe handles payouts and its own processing fees. Any Markii sales fee comes out of the payout.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Make sure shoppers can find you",
    visual: (
      <DiscoveryVisual query="Find a red desk lamp in stock." name={exampleLamp.name} option={cherry.title} priceMinor={cherry.priceMinor} photo={<Lamp finish={cherry.title} thumbnail />} />
    ),
    body: `Turn on agent discovery and a shopping assistant can search the catalog, then read the ${cherry.title} finish’s price and availability from the product page.`,
    detail: "Check the readiness report for details that went missing in the move. Each shopping assistant decides which products to recommend.",
    link: "Shopping agents and search",
    href: "/features#agents",
  },
  {
    title: "Switch over",
    visual: (
      <ChecklistVisual
        caption="Milo Studio’s moving list"
        done={["Check that every photo came across", "Download past orders and customers", "Point the domain at Markii", "Ship open orders from the old store"]}
        next="Close the old store"
      />
    ),
    body: "Point your domain at Markii and take new orders here. Ship anything still open from the old store before you close it.",
    detail: "The import doesn’t include past orders, customer accounts or subscriptions, so download those records first. If any photos couldn’t be copied, the import names the products. Upload those before you shut the old store down.",
    link: "Order management",
    href: "/features#orders",
  },
];

function Tour({ title, intro, cta, heading, steps, preview }: {
  title: string;
  intro: string;
  cta: string;
  heading: string;
  steps: Step[];
  preview: ReactNode;
}) {
  return (
    <>
      <section className="mx-auto grid max-w-5xl items-center gap-10 px-6 pt-10 pb-16 md:grid-cols-2 md:pt-12 md:pb-20 lg:gap-16">
        <div>
          <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.04em] text-balance sm:text-5xl lg:text-6xl">
            {title}
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-pretty text-foreground/75">{intro}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink href="#tour" className="py-3">{cta} <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/sign-up" variant="secondary" className="py-3">Start free</ButtonLink>
          </div>
        </div>
        {preview}
      </section>
      <section id="tour" className="scroll-mt-24 border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
          <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            {heading}
          </h2>
          <ol className="mt-10 divide-y divide-border border-t border-border">
            {steps.map(({ title, body, detail, link, href, visual }, index) => (
              <li key={title} className="grid gap-5 py-10 last:pb-0 md:grid-cols-2 md:gap-x-10 md:py-14 lg:gap-x-16">
                <h3 className="flex gap-3 self-end text-2xl leading-snug font-semibold tracking-tight sm:text-3xl">
                  <span className="text-foreground/60">{index + 1}.</span>
                  {title}
                </h3>
                <div className="mx-auto w-full max-w-lg min-w-0 self-center md:col-start-2 md:row-span-2 md:row-start-1">
                  {visual}
                </div>
                <div className="space-y-3 leading-7 text-foreground/75">
                  <p>{body}</p>
                  <p>{detail}</p>
                  <Link className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover" href={href}>
                    {link} <ArrowRight size={16} />
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}

const first = (
  <Tour
    key="first"
    title="Open your first online store."
    intro="Never sold online before? Follow Elm Street Candles, an example shop with one product, from an empty dashboard to its first shipped order."
    cta="See the steps"
    heading="From one candle to your first order"
    steps={firstStore}
    preview={<CandleThemes />}
  />
);

const moving = (
  <Tour
    key="moving"
    title="Move your store to Markii."
    intro="Already selling online? Follow Milo Studio, an example lighting shop, as it brings over its catalog, keeps its old links working and switches when it’s ready."
    cta="See the move"
    heading="From your old store to your new one"
    steps={movingStore}
    preview={<LampThemes />}
  />
);

export default function OverviewPage() {
  return (
    <>
      <Suspense fallback={<TourView path="first">{first}</TourView>}>
        <TourSwitch first={first} moving={moving} />
      </Suspense>
      <section className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
        <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
          Selling downloads or memberships instead?
        </h2>
        <p className="mt-4 max-w-2xl leading-7 text-foreground/75">
          You can run an entirely digital store or sell files and memberships alongside physical goods. Digital sales have their own fee threshold.
        </p>
        <div className="mt-9 grid gap-8 md:grid-cols-2 md:gap-16">
          <div>
            <h3 className="flex items-center gap-3 text-xl font-semibold tracking-tight"><FileDown size={21} /> Sell a sewing pattern</h3>
            <p className="mt-3 leading-7 text-foreground/75">
              Attach the PDF to a digital product and set how long buyers can download it. Once the order is paid, Markii emails a private link. You can revoke access from the dashboard.
            </p>
          </div>
          <div>
            <h3 className="flex items-center gap-3 text-xl font-semibold tracking-tight"><LockKeyhole size={21} /> Teach photography</h3>
            <p className="mt-3 leading-7 text-foreground/75">
              Put lessons behind a membership and leave a public preview. A paying member signs in to read the full series. If they cancel their subscription, they keep access through the period they paid for.
            </p>
          </div>
        </div>
        <Link href="/features#digital" className="mt-6 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
          Explore digital sales <ArrowRight size={17} />
        </Link>
      </section>
      <NextStep />
    </>
  );
}
