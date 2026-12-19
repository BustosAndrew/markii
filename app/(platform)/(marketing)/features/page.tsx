import type { Metadata } from "next";
import { ArrowDown, ArrowRight } from "lucide-react";
import { currentFeatures, plannedFeatures } from "@/components/marketing/features";
import { NextStep } from "@/components/marketing/next-step";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Current and planned features — Markii",
  description: "Explore Markii’s store builder, catalog, checkout and AI tools. See what’s available today and what’s planned.",
};

export default function FeaturesPage() {
  return (
    <>
      <div className="mx-auto max-w-5xl px-6 pt-14 pb-16 sm:pt-20">
        <h1 className="max-w-2xl text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-6xl">
          What you can do with Markii
        </h1>
        <p className="mt-5 max-w-xl text-lg leading-8 text-foreground/75">
          Design an online store, sell physical or digital products and give AI shopping agents a catalog they can read.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4">
          <ButtonLink href="/overview" className="py-3">Take the tour <ArrowRight size={16} /></ButtonLink>
          <a href="#planned" className="inline-flex items-center gap-2 text-sm font-medium hover:text-brand">
            Planned features <ArrowDown size={16} />
          </a>
        </div>

        <section id="current" className="mt-16 scroll-mt-28" aria-labelledby="current-title">
          <h2 id="current-title" className="mb-6 text-3xl font-semibold tracking-[-0.035em]">Current features</h2>
          {currentFeatures.map(({ id, title, icon: Icon, items }) => (
            <article key={id} id={id} className="grid scroll-mt-28 gap-6 border-t border-border py-9 last:pb-0 md:grid-cols-[1fr_2fr] md:gap-12">
              <h3 className="flex items-start gap-3 text-xl font-semibold tracking-tight">
                <Icon aria-hidden="true" className="mt-1 shrink-0" size={21} /> {title}
              </h3>
              <dl className="space-y-6">
                {items.map(([name, description]) => (
                  <div key={name}>
                    <dt className="font-semibold">{name}</dt>
                    <dd className="mt-1 leading-7 text-foreground/75">{description}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
        </section>
      </div>
      <section id="planned" aria-labelledby="planned-title" className="scroll-mt-24 border-y border-border bg-surface">
        <div className="mx-auto max-w-5xl px-6 py-14">
          <h2 id="planned-title" className="text-3xl font-semibold tracking-[-0.035em]">Planned features</h2>
          <p className="mt-3 leading-7 text-foreground/75">
            These features aren’t available yet. Plans may change, and there are no confirmed release dates.
          </p>
          <ul className="mt-8 divide-y divide-border border-t border-border">
            {plannedFeatures.map(({ id, title, icon: Icon, description }) => (
              <li id={id} key={id} className="grid scroll-mt-28 gap-3 py-6 last:pb-0 md:grid-cols-[1fr_2fr] md:gap-12">
                <div>
                  <h3 className="flex items-center gap-2 font-semibold"><Icon size={19} aria-hidden="true" /> {title}</h3>
                  <span className="ml-7 text-sm text-foreground/70">Planned</span>
                </div>
                <p className="leading-7 text-foreground/75">{description}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <NextStep />
    </>
  );
}
