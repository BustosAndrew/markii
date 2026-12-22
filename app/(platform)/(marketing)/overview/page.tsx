import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, FileDown, LockKeyhole } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { Lamp } from "@/components/marketing/lamp";
import { NextStep } from "@/components/marketing/next-step";
import { CandleBatchPhoto, CandlePhoto, CandleThemes, exampleCandle, exampleLamp, LampThemes } from "@/components/marketing/store-example";
import {
  candleSale, ChecklistVisual, DiscoveryVisual, FirstProductVisual, ImportVisual, lampSale, OldLinksVisual, PaymentVisual, ShippingVisual, VariantsVisual,
} from "@/components/marketing/store-visuals";
import { TourSwitch, TourView } from "@/components/marketing/tour-switch";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "How to launch and run a store with Markii",
  description: "Starting your first online store or moving one you already run? Follow an example shop from setup to its first shipped order on Markii.",
};

type Step = { title: string; visual: ReactNode; body: string; link: string; href: string };

const [cherry, olive, ink] = exampleLamp.variants;
const price = (minor: number) => formatMinor(minor, "USD");

const firstStore: Step[] = [
  {
    title: "Add your first product",
    visual: <FirstProductVisual />,
    body: `Elm Street Candles has only sold to friends and neighbors. The owner adds one candle with a photo, a short description and a price of ${price(exampleCandle.priceMinor)}. One product is enough to open.`,
    link: "Products and inventory",
    href: "/features#selling",
  },
  {
    title: "Choose how your store looks",
    visual: <CandleThemes />,
    body: "Pick a theme, add your photos and move blocks into order. You don’t need any code, and AI can make a first draft if you’d like one. Nothing changes for shoppers until you publish.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Get set up to be paid",
    visual: <PaymentVisual {...candleSale} />,
    body: "Never taken cards before? Open a Stripe account through Markii Payments. Stripe checks your identity, takes its processing fee from each payment and sends the rest to your bank.",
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
    body: "The checklist shows what’s left: where you ship, what you charge for it and how you handle tax. Your store comes with a web address, so you can open before buying a domain.",
    link: "Checkout and payments",
    href: "/features#checkout",
  },
  {
    title: "Help your first shoppers find you",
    visual: (
      <DiscoveryVisual query="Find a soy candle under $30." name={exampleCandle.name} option={exampleCandle.option} priceMinor={exampleCandle.priceMinor} photo={<CandlePhoto thumbnail />} />
    ),
    body: "A new store doesn’t come with visitors. Share the link with people who already like your work. Clear names, photos and descriptions also help search engines and AI assistants understand what you sell.",
    link: "Shopping agents and search",
    href: "/features#agents",
  },
  {
    title: "Ship your first order",
    visual: <ShippingVisual store={exampleCandle.store} priceMinor={exampleCandle.priceMinor} />,
    body: "The order appears in your dashboard and the customer gets a receipt. Pack the candle, buy a label from your carrier and add the tracking number. Markii emails it to the customer.",
    link: "Order management",
    href: "/features#orders",
  },
];

const movingStore: Step[] = [
  {
    title: "Bring your products over",
    visual: <ImportVisual />,
    body: "Paste your Shopify or WooCommerce store URL, or upload a CSV, then review the listings before saving. Photos are copied too, and your old store stays open while you work.",
    link: "Import options",
    href: "/features#selling",
  },
  {
    title: "Check prices and stock",
    visual: <VariantsVisual />,
    body: `Sizes and colors come over with their own prices: ${cherry.title} and ${olive.title} at ${price(cherry.priceMinor)}, ${ink.title} at ${price(ink.priceMinor)}. Most stores don’t publish stock counts, so Markii sets those to zero until you enter yours.`,
    link: "Catalog and inventory",
    href: "/features#selling",
  },
  {
    title: "Rebuild the storefront",
    visual: <LampThemes />,
    body: "The import covers products, not your old design. Start from a theme and arrange the pages, or describe your current look and edit the draft AI makes. Preview everything before you publish.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Keep your domain and old links",
    visual: <OldLinksVisual />,
    body: "Prove you own your domain, then point it at Markii when the new store is ready. List where each old link should go, one at a time or in a CSV, so saved links keep working.",
    link: "Domains and redirects",
    href: "/features#storefront",
  },
  {
    title: "Connect your payments",
    visual: <PaymentVisual {...lampSale} />,
    body: "Already have a Stripe account? Connect it at no extra charge. If not, open one through Markii Payments. Set your shipping rates and tax again before you switch.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Make sure shoppers can find you",
    visual: (
      <DiscoveryVisual query="Find a red desk lamp in stock." name={exampleLamp.name} option={cherry.title} priceMinor={cherry.priceMinor} photo={<Lamp finish={cherry.title} thumbnail />} />
    ),
    body: "Check the health page for product details that went missing in the move. Search engines and AI assistants use those details to decide what to show.",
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
    body: "Point your domain at Markii, and ship anything still open from the old store. The import doesn’t include past orders, customer accounts or subscriptions, so download those first. If any photos couldn’t be copied, the import names the products. Upload those before you close the old store.",
    link: "Order management",
    href: "/features#orders",
  },
];

function HeroPhoto({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure>
      <div className="aspect-[5/4] overflow-hidden rounded-[var(--radius-card)]">{children}</div>
      <figcaption className="mt-3 text-sm text-foreground/70">{caption}</figcaption>
    </figure>
  );
}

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
            {steps.map(({ title, body, link, href, visual }, index) => (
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
    preview={<HeroPhoto caption="Elm Street Candles, our example store"><CandleBatchPhoto /></HeroPhoto>}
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
    preview={<HeroPhoto caption="The Milo lamp, from our example store"><Lamp finish={cherry.title} /></HeroPhoto>}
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
      <NextStep title="Ready to start your own?" />
    </>
  );
}
