import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/logo";
import { ButtonLink } from "@/components/ui/button";

export function NextStep({ title }: { title: string }) {
  return (
    <section className="mx-auto flex max-w-5xl flex-col items-center px-6 py-16 text-center sm:py-20">
      <Logo size={68} awake />
      <h2 className="mt-3 text-3xl font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
        {title}
      </h2>
      <p className="mt-4 max-w-lg leading-7 text-foreground/75">
        Try Markii for one month without a credit card. Choose a plan to keep your store online after the trial.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <ButtonLink href="/sign-up" className="px-5 py-3">Start free <ArrowRight size={16} /></ButtonLink>
        <ButtonLink href="/contact" variant="secondary" className="px-5 py-3">Talk to us</ButtonLink>
      </div>
    </section>
  );
}
