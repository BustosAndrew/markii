import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";
import { BuilderExample } from "@/components/marketing/builder-example";
import { features } from "@/components/marketing/features";
import { NextStep } from "@/components/marketing/next-step";
import { featureVisuals } from "@/components/marketing/store-visuals";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Features — Markii",
  description: "Explore Markii’s store builder, catalog, checkout and AI tools, from designing your first page to managing orders.",
};

export default function FeaturesPage() {
  return (
    <>
      <div className="mx-auto grid max-w-5xl items-center gap-10 px-6 pt-14 pb-10 sm:pt-20 md:grid-cols-2 lg:gap-x-16 lg:gap-y-12">
        <div>
          <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-6xl">
            Tools to build and run your online store.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-foreground/75">
            Sell merchandise, digital files or memberships. Design your site with drag and drop, or let AI customize a template or build from scratch. AI is optional.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <ButtonLink href="/overview" className="py-3">Take the tour <ArrowRight size={16} /></ButtonLink>
            <ButtonLink href="/pricing" variant="secondary" className="py-3">View pricing</ButtonLink>
          </div>
        </div>
        <BuilderExample />
        <nav aria-label="Jump to a feature" className="grid gap-x-7 sm:grid-cols-2 md:col-span-2 lg:grid-cols-3">
          {features.map(({ id, icon: Icon, title }) => (
            <Link key={id} href={`#${id}`} className="group flex items-center gap-3 border-t border-border py-3.5 text-sm font-medium hover:text-brand">
              <Icon size={19} aria-hidden="true" /> {title}
              <ArrowDown size={16} className="ml-auto motion-safe:transition-transform motion-safe:group-hover:translate-y-1" />
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-y border-border-nav bg-surface">
        <div className="mx-auto max-w-5xl divide-y divide-border px-6">
          {features.map(({ id, title, items }, index) => (
            <section key={id} id={id} className="grid scroll-mt-20 gap-6 py-12 md:grid-cols-2 md:gap-x-10 md:py-16 lg:gap-x-16">
              <h2 className="text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">{title}</h2>
              <div className={`mx-auto w-full max-w-lg min-w-0 self-center md:row-span-2 md:row-start-1 ${index % 2 ? "md:col-start-2" : "md:col-start-1"}`}>
                {featureVisuals[id]}
              </div>
              <dl className="space-y-5">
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
