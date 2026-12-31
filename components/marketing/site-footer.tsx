import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeSwitch } from "@/components/theme-switch";
import { legalPages } from "./legal-page";
import { storeTypes } from "./store-types";

const groups = [
  {
    title: "Product",
    links: [
      { href: "/overview", label: "Overview" },
      { href: "/features", label: "Features" },
      { href: "/pricing", label: "Pricing" },
    ],
  },
  {
    title: "Store types",
    links: storeTypes.map(({ href, title }) => ({ href, label: title })),
  },
  {
    title: "Account",
    links: [
      { href: "/sign-in", label: "Sign in" },
      { href: "/dashboard", label: "Dashboard" },
    ],
  },
  {
    title: "Help",
    links: [
      { href: "/contact", label: "Contact" },
      { href: "mailto:support@markii.shop", label: <>support@<wbr />markii.shop</> },
    ],
  },
  {
    title: "Legal",
    links: legalPages.map(({ href, label }) => ({ href, label })),
  },
];

export function MarketingFooter() {
  return (
    <footer className="border-t border-border-nav">
      <div className="mx-auto grid w-full max-w-5xl gap-10 px-6 py-10 lg:grid-cols-[15rem_1fr] lg:gap-14">
        <div className="flex flex-col items-start gap-x-10 gap-y-5 sm:flex-row sm:justify-between lg:flex-col lg:justify-start">
          <div className="max-w-xs">
            <div className="flex items-center gap-2 text-foreground">
              <Logo size={24} />
              <span className="font-medium">markii</span>
            </div>
            <p className="mt-3 text-sm leading-6 text-foreground/70">
              Build an online store for shoppers and AI agents. Sell products, downloads and memberships.
            </p>
          </div>
          <ThemeSwitch labels />
        </div>

        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-8 text-sm sm:grid-cols-[repeat(5,auto)] sm:justify-between">
          {groups.map(({ title, links }) => (
            <div key={title} className="group/links min-w-0 max-sm:last:col-span-2">
              <h2 className="font-medium text-foreground">{title}</h2>
              <ul className="mt-2 max-sm:group-last/links:flex max-sm:group-last/links:gap-7">
                {links.map(({ href, label }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      className="block py-1.5 wrap-anywhere text-foreground/70 transition-colors hover:text-foreground max-sm:py-2.5"
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
