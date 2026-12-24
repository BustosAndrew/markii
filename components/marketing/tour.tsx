import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";

export type Step = { title: string; visual: ReactNode; body: string; link?: string; href?: string };

export function HeroPhoto({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure>
      <div className="aspect-[5/4] overflow-hidden rounded-[var(--radius-card)]">{children}</div>
      <figcaption className="mt-3 text-sm text-foreground/70">{caption}</figcaption>
    </figure>
  );
}

export function TourHero({ title, intro, preview, children }: {
  title: string;
  intro: string;
  preview: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mx-auto grid max-w-5xl items-center gap-10 px-6 pt-10 pb-16 md:grid-cols-2 md:pt-12 md:pb-20 lg:gap-16">
      <div>
        <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.04em] text-balance sm:text-5xl lg:text-6xl">
          {title}
        </h1>
        <p className="mt-5 max-w-lg text-lg leading-8 text-pretty text-foreground/75">{intro}</p>
        <div className="mt-7 flex flex-wrap gap-3">{children}</div>
      </div>
      {preview}
    </section>
  );
}

/** An example shop followed step by step: the hero, then numbered rows with a picture each. */
export function Tour({ title, intro, cta, heading, steps, preview }: {
  title: string;
  intro: string;
  cta: string;
  heading: string;
  steps: Step[];
  preview: ReactNode;
}) {
  return (
    <>
      <TourHero title={title} intro={intro} preview={preview}>
        <ButtonLink href="#tour" className="py-3">{cta} <ArrowRight size={16} /></ButtonLink>
        <ButtonLink href="/sign-up" variant="secondary" className="py-3">Start free</ButtonLink>
      </TourHero>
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
                  {href && (
                    <Link className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover" href={href}>
                      {link} <ArrowRight size={16} />
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}
