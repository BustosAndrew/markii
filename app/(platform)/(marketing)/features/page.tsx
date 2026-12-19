import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { features } from "@/components/marketing/features";
import { NextStep } from "@/components/marketing/next-step";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Features — Markii",
  description: "Explore Markii’s store builder, catalog, checkout and AI tools, from designing your first page to managing orders.",
};

export default function FeaturesPage() {
  return (
    <>
      <div className="mx-auto max-w-5xl px-6 pt-14 pb-16 sm:pt-20">
        <h1 className="max-w-2xl text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-6xl">
          Explore Markii’s features
        </h1>
        <p className="mt-5 max-w-xl text-lg leading-8 text-foreground/75">
          Design an online store, sell physical or digital products and give AI shopping agents a catalog they can read.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <ButtonLink href="/overview" className="py-3">Take the tour <ArrowRight size={16} /></ButtonLink>
          <ButtonLink href="/pricing" variant="secondary" className="py-3">View pricing</ButtonLink>
        </div>

        <div className="mt-12">
          {features.map(({ id, title, icon: Icon, items, comingSoon }) => (
            <section key={id} id={id} className="grid scroll-mt-28 gap-6 border-t border-border py-9 last:pb-0 md:grid-cols-[1fr_2fr] md:gap-12">
              <div>
                <h2 className="flex items-start gap-3 text-xl font-semibold tracking-tight">
                  <Icon aria-hidden="true" className="mt-1 shrink-0" size={21} /> {title}
                </h2>
                {comingSoon && <Badge className="mt-2 ml-8 text-foreground/70">Coming soon</Badge>}
              </div>
              <dl className="space-y-6">
                {items.map(([name, description]) => (
                  <div key={name}>
                    <dt className="font-semibold">{name}</dt>
                    <dd className="mt-1 leading-7 text-foreground/75">{description}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
      <NextStep />
    </>
  );
}
