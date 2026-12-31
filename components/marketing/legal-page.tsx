import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

export const legalPages = [
  { href: "/terms", title: "Terms of Service", label: "Terms" },
  { href: "/privacy", title: "Privacy Policy", label: "Privacy" },
  { href: "/refunds", title: "Refund Policy", label: "Refunds" },
] as const;

/**
 * The day the words last changed. **Change it with any change of meaning**: the
 * Terms promise that a new version is dated and that people are told of it.
 */
const updated = "December 31, 2026";

export type LegalSection = { id: string; title: string; body: ReactNode };

/** One of Markii's own policies: a contents list beside numbered-by-heading text, so a clause can be linked to. */
export function LegalPage({ href, intro, sections }: { href: (typeof legalPages)[number]["href"]; intro: ReactNode; sections: LegalSection[] }) {
  const page = legalPages.find((p) => p.href === href)!;
  return (
    <div className="mx-auto w-full max-w-5xl px-6 pt-12 pb-16 sm:pt-16 sm:pb-20">
      <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-5xl">{page.title}</h1>
      <p className="mt-3 text-sm text-foreground/75">Last updated {updated}</p>
      <div className="mt-5 max-w-2xl text-lg leading-8 text-pretty text-foreground/75">{intro}</div>

      <div className="mt-10 grid gap-10 border-t border-border pt-10 lg:grid-cols-[14rem_1fr] lg:gap-14">
        <nav aria-label="On this page" className="self-start text-sm lg:sticky lg:top-28">
          <h2 className="font-medium">On this page</h2>
          <ul className="mt-2 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-1">
            {sections.map(({ id, title }) => (
              <li key={id}>
                <a href={`#${id}`} className="block py-1.5 text-foreground/75 hover:text-foreground">{title}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-10">
          {sections.map(({ id, title, body }) => (
            <section key={id} id={id} className="scroll-mt-28">
              <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
              <div className="mt-3 space-y-3 leading-7 text-foreground/75 [&_a]:font-medium [&_a]:text-brand [&_a:hover]:text-brand-hover [&_dt]:font-medium [&_dt]:text-foreground [&_li]:pl-1 [&_strong]:font-medium [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
                {body}
              </div>
            </section>
          ))}
          <div className="flex flex-wrap gap-x-7 gap-y-3 border-t border-border pt-6">
            {legalPages.filter((p) => p.href !== href).map((p) => (
              <Link key={p.href} href={p.href} className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
                {p.title} <ArrowRight size={16} />
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SupportEmail() {
  return <a href="mailto:support@markii.shop">support@markii.shop</a>;
}
