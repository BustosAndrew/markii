import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Mail } from "lucide-react";
import { Logo } from "@/components/logo";
import { ContactForm } from "@/components/marketing/contact-form";

export const metadata: Metadata = {
  title: "Contact — Markii",
  description: "Get in touch with Markii at support@markii.shop.",
};

export default function ContactPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-6 pt-12 pb-16 sm:py-20">
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_1.15fr] lg:gap-16">
        <div className="max-w-xl">
          <div aria-hidden="true" className="relative mb-6 h-24 w-32 -rotate-6">
            <div className="absolute inset-x-0 bottom-0 h-16 rounded-lg bg-border shadow-md" />
            <div className="absolute inset-x-3 top-0 flex h-20 rotate-12 justify-center rounded-lg border border-border bg-surface shadow-sm">
              <Logo size={59} awake />
            </div>
            <svg viewBox="0 0 128 64" className="absolute inset-x-0 bottom-0 rounded-lg stroke-border">
              <path d="M0 0L64 38L128 0V64H0Z" className="fill-hover" />
              <path d="M0 64L54 32Q64 26 74 32L128 64Z" className="fill-surface" />
            </svg>
          </div>
          <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.04em] text-balance sm:text-5xl lg:text-6xl">
            Talk to the Markii team.
          </h1>
          <p className="mt-5 text-lg leading-8 text-pretty text-foreground/75">
            Thinking of moving your store? Need help with an order? Tell us what you’re working on and what you’d like to know.
          </p>
          <p className="mt-4 leading-7 text-foreground/75">
            For partnerships or investor questions, choose General and introduce yourself.
          </p>
          <a href="mailto:support@markii.shop" className="mt-6 inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
            <Mail size={18} /> support@markii.shop
          </a>
          <details className="mt-5 text-sm leading-6">
            <summary className="font-medium hover:text-brand">When can I expect a reply?</summary>
            <p className="mt-2 text-foreground/75">
              We prioritize urgent issues like a broken checkout on every plan. Our first reply targets are
              2 business days on Starter, 1 business day on Growth and 8 business hours on Scale.
              These are targets, not guarantees.
            </p>
          </details>
        </div>
        <ContactForm />
      </div>
      <div className="mt-14 flex flex-wrap items-center gap-x-7 gap-y-4 border-t border-border pt-7">
        <h2 className="mr-auto text-lg font-semibold tracking-tight">Still exploring?</h2>
        <Link href="/features" className="inline-flex items-center gap-2 font-medium hover:text-brand">Browse features <ArrowRight size={16} /></Link>
        <Link href="/pricing" className="inline-flex items-center gap-2 font-medium hover:text-brand">Compare plans <ArrowRight size={16} /></Link>
      </div>
    </div>
  );
}
