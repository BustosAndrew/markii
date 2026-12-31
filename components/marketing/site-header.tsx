"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Menu, X } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeSwitch } from "@/components/theme-switch";
import { ButtonLink } from "@/components/ui/button";
import { getMe } from "@/lib/api/org";
import { ApiClientError } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { features } from "./features";
import { storeTypes } from "./store-types";

const navLinks = [
  { href: "/pricing", label: "Pricing" },
  { href: "/contact", label: "Contact" },
] as const;

const menus = [
  {
    id: "store-types",
    label: "Store types",
    links: storeTypes.map(({ href, title, icon }) => ({ href, title, icon })),
    all: { href: "/overview", label: "See how a store opens" },
  },
  {
    id: "features",
    label: "Features",
    links: features.map(({ id, title, icon }) => ({ href: `/features#${id}`, title, icon })),
    all: { href: "/features", label: "Explore all features" },
  },
];

/**
 * Whether the visitor already has a merchant session.
 *
 * Asked from the client on purpose. The session cookie is httpOnly (D30), so
 * the only way to answer is to ask the server — and doing that in the layout
 * would read `cookies()` and turn every marketing page dynamic, losing the
 * static prerender for what is mostly anonymous traffic. Signed-out is the
 * assumed answer until proven otherwise, so the common case never waits.
 */
function useSignedIn() {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then(() => {
        if (!cancelled) setSignedIn(true);
      })
      .catch((err) => {
        if (cancelled) return;
        /**
         * `403 MFA_REQUIRED` is a merchant who is signed in but has not cleared
         * the gate (D40) — still signed in, and `/dashboard` is still the right
         * destination, since the layout there routes them to `/mfa`. Only a
         * `401` means nobody is home.
         */
        setSignedIn(err instanceof ApiClientError && err.status === 403);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return signedIn;
}

function Navigation({ pathname, signedIn }: { pathname: string; signedIn: boolean }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuTriggers = useRef<Record<string, HTMLButtonElement | null>>({});

  function close() {
    setMobileOpen(false);
    setOpenMenu(null);
  }

  useEffect(() => {
    if (!mobileOpen && !openMenu) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [mobileOpen, openMenu]);

  const navItem = "flex min-h-11 items-center gap-1 px-2 transition-colors hover:text-brand aria-[current=page]:font-medium aria-[current=page]:text-foreground lg:px-0";
  return (
    <div
      ref={root}
      className="order-last text-sm text-foreground/75 lg:order-none lg:flex-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (openMenu) {
          setOpenMenu(null);
          menuTriggers.current[openMenu]?.focus();
        } else if (mobileOpen) {
          close();
          menuButton.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={menuButton}
        className="grid size-11 place-items-center rounded-full hover:bg-hover lg:hidden"
        aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
        aria-expanded={mobileOpen}
        aria-controls="marketing-links"
        onClick={() => mobileOpen ? close() : setMobileOpen(true)}
      >
        {mobileOpen ? <X size={20} /> : <Menu size={20} />}
      </button>
      <ul
        id="marketing-links"
        className={cn(
          "max-lg:absolute max-lg:inset-x-0 max-lg:top-[calc(100%+8px)] max-lg:max-h-[calc(100dvh-6rem)] max-lg:overflow-y-auto max-lg:rounded-[var(--radius-card)] max-lg:border max-lg:border-border max-lg:bg-surface max-lg:p-3 max-lg:shadow-md lg:flex lg:items-center lg:justify-center lg:gap-5",
          !mobileOpen && "hidden",
        )}
      >
        <li>
          <Link className={navItem} href="/overview" aria-current={pathname === "/overview" ? "page" : undefined} onClick={close}>
            Overview
          </Link>
        </li>
        {menus.map(({ id, label, links, all }) => {
          const open = openMenu === id;
          const here = links.some(({ href }) => href.split("#")[0] === pathname);
          return (
            <li key={id} className="lg:relative">
              <button
                type="button"
                ref={(node) => { menuTriggers.current[id] = node; }}
                className={cn(navItem, "w-full justify-between whitespace-nowrap", (open || here) && "font-medium text-foreground")}
                aria-expanded={open}
                aria-controls={`${id}-links`}
                onClick={() => setOpenMenu(open ? null : id)}
              >
                {label} <ChevronDown size={15} className={cn("motion-safe:transition-transform", open && "rotate-180")} />
              </button>
              <div
                id={`${id}-links`}
                hidden={!open}
                className={cn(
                  "rounded-[var(--radius-card)] border border-border bg-surface p-3 lg:absolute lg:top-[calc(100%+20px)] lg:left-1/2 lg:max-h-[calc(100dvh-7rem)] lg:-translate-x-1/2 lg:overflow-y-auto lg:shadow-md",
                  links.length > 4 ? "lg:w-[38rem]" : "lg:w-72",
                )}
              >
                <ul className={cn("grid", links.length > 4 && "lg:grid-cols-2 lg:gap-x-3")}>
                  {links.map(({ href, title, icon: Icon }) => (
                    <li key={href}>
                      <Link href={href} onClick={close} aria-current={href === pathname ? "page" : undefined} className="flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] px-2 hover:bg-hover-soft hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground">
                        <Icon size={16} aria-hidden="true" className="shrink-0" /> {title}
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link href={all.href} onClick={close} className="mt-2 flex items-center justify-between border-t border-border px-2 pt-3 pb-1 font-medium text-brand hover:text-brand-hover">
                  {all.label} <ArrowRight size={16} />
                </Link>
              </div>
            </li>
          );
        })}
        {navLinks.map(({ href, label }) => (
          <li key={href}>
            <Link href={href} onClick={close} aria-current={pathname === href ? "page" : undefined} className={navItem}>
              {label}
            </Link>
          </li>
        ))}
        {!signedIn && (
          <li className="lg:hidden">
            <Link href="/sign-in" onClick={close} className={navItem}>Sign in</Link>
          </li>
        )}
        <li className="mt-2 border-t border-border pt-3 sm:hidden">
          <ThemeSwitch labels className="flex" />
        </li>
      </ul>
    </div>
  );
}

export function MarketingHeader() {
  const pathname = usePathname();
  const signedIn = useSignedIn();
  return (
    <header className="sticky top-3 z-50 px-3 sm:top-5 sm:px-6">
      <nav aria-label="Main" className="relative mx-auto flex h-16 w-full max-w-5xl items-center gap-1 rounded-full border border-border bg-surface/90 pr-2 pl-3 shadow-[var(--shadow-md)] backdrop-blur-2xl backdrop-saturate-150 sm:h-[4.25rem] sm:gap-2 sm:pl-4 md:pl-6">
        <Link href="/" className="flex shrink-0 items-center gap-1 md:gap-2.5">
          <Logo size={36} />
          <span className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            markii
          </span>
        </Link>

        <Navigation key={pathname} pathname={pathname} signedIn={signedIn} />
        <ThemeSwitch className="rounded-full max-lg:ml-auto max-sm:hidden [&_label]:rounded-full" />
        {!signedIn && (
          <Link href="/sign-in" className="flex min-h-11 shrink-0 items-center px-3 text-sm font-medium text-foreground/75 hover:text-foreground max-lg:hidden">
            Sign in
          </Link>
        )}
        <ButtonLink
          href={signedIn ? "/dashboard" : "/sign-up"}
          className="shrink-0 gap-1.5 rounded-full px-3 py-2.5 max-sm:ml-auto md:px-5"
        >
          {signedIn ? "Dashboard" : "Start selling"}
          <ArrowRight className="hidden size-4 min-[365px]:block" />
        </ButtonLink>
      </nav>
    </header>
  );
}
