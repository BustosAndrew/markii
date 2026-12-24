import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { NextStep } from "@/components/marketing/next-step";
import { CandleBatchPhoto } from "@/components/marketing/store-example";
import { HeroPhoto, TourHero } from "@/components/marketing/tour";
import { StoreTypeRows } from "@/components/marketing/ways-to-sell";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "How to open a store with Markii",
  description: "Sell products you ship, files people download or a paid membership. See how each one works, whether you’re starting from scratch or moving a store you already run.",
};

/** The same for every kind of store. What differs is on the three `/sell` pages. */
const opening = [
  ["Add what you sell", "One product, file or membership is enough to open."],
  ["Choose a design", "Start from a theme or ask AI for a draft. Shoppers see nothing until you publish."],
  ["Set up payments and tax", "Connect Stripe, or open an account through Markii Payments. Add delivery prices if you ship."],
  ["Put it live", "Your store comes with a web address, so you can open before buying a domain."],
];

export default function OverviewPage() {
  return (
    <>
      <TourHero
        title="Open a store that fits what you sell."
        intro="Sell products you ship, files people download or a paid membership. Start from scratch, or bring over a store you already run."
        preview={<HeroPhoto caption="Elm Street Candles, one of our example stores"><CandleBatchPhoto /></HeroPhoto>}
      >
        <ButtonLink href="#store-types" className="py-3">Choose what you’ll sell <ArrowRight size={16} /></ButtonLink>
        <ButtonLink href="/sign-up" variant="secondary" className="py-3">Start free</ButtonLink>
      </TourHero>
      <StoreTypeRows />
      <section className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
        <h2 className="max-w-xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
          Four steps to open any store
        </h2>
        <ol className="mt-9 grid gap-x-10 gap-y-8 sm:grid-cols-2">
          {opening.map(([title, body], index) => (
            <li key={title} className="border-t border-border pt-5">
              <h3 className="flex gap-3 text-xl font-semibold tracking-tight">
                <span className="text-foreground/60">{index + 1}.</span>
                {title}
              </h3>
              <p className="mt-2 leading-7 text-foreground/75">{body}</p>
            </li>
          ))}
        </ol>
      </section>
      <div className="border-t border-border-nav"><NextStep title="Ready to start your own?" /></div>
    </>
  );
}
