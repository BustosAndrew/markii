"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Menu, X } from "lucide-react";
import { Logo } from "@/components/logo";
import { ButtonLink } from "@/components/ui/button";
import { getMe } from "@/lib/api/org";
import { ApiClientError } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { currentFeatures, plannedFeatures } from "./features";

const navLinks = [
  { href: "/pricing", label: "Pricing" },
  { href: "/contact", label: "Contact" },
] as const;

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

function Navigation({ pathname }: { pathname: string }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const featureButton = useRef<HTMLButtonElement>(null);

  function close() {
    setMobileOpen(false);
    setFeaturesOpen(false);
  }

  useEffect(() => {
    if (!mobileOpen && !featuresOpen) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [mobileOpen, featuresOpen]);

  const navItem = "flex min-h-11 items-center gap-1 px-2 transition-colors hover:text-brand aria-[current=page]:font-medium aria-[current=page]:text-foreground sm:px-0";
  return (
    <div
      ref={root}
      className="order-last text-sm text-foreground/75 sm:order-none sm:flex-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (featuresOpen) {
          setFeaturesOpen(false);
          featureButton.current?.focus();
        } else if (mobileOpen) {
          close();
          menuButton.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={menuButton}
        className="grid size-11 place-items-center rounded-full hover:bg-hover sm:hidden"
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
          "max-sm:absolute max-sm:inset-x-0 max-sm:top-[calc(100%+8px)] max-sm:max-h-[calc(100dvh-6rem)] max-sm:overflow-y-auto max-sm:rounded-[var(--radius-card)] max-sm:border max-sm:border-border max-sm:bg-surface max-sm:p-3 max-sm:shadow-md sm:flex sm:items-center sm:justify-center sm:gap-3 md:gap-7",
          !mobileOpen && "hidden",
        )}
      >
        <li>
          <Link className={navItem} href="/overview" aria-current={pathname === "/overview" ? "page" : undefined} onClick={close}>
            Overview
          </Link>
        </li>
        <li>
          <button
            type="button"
            ref={featureButton}
            className={cn(navItem, "w-full justify-between", (featuresOpen || pathname === "/features") && "font-medium text-foreground")}
            aria-expanded={featuresOpen}
            aria-controls="feature-links"
            onClick={() => setFeaturesOpen(!featuresOpen)}
          >
            Features <ChevronDown size={15} className={cn("motion-safe:transition-transform", featuresOpen && "rotate-180")} />
          </button>
          <div
            id="feature-links"
            hidden={!featuresOpen}
            className="rounded-[var(--radius-card)] border border-border bg-surface p-3 sm:absolute sm:top-[calc(100%+8px)] sm:left-1/2 sm:max-h-[calc(100dvh-7rem)] sm:w-[min(36rem,95%)] sm:-translate-x-1/2 sm:overflow-y-auto sm:shadow-md"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                { label: "Current features", id: "current", links: currentFeatures },
                { label: "Planned features", id: "planned", links: plannedFeatures },
              ].map(({ label, id, links }) => (
                <div key={id}>
                  <Link href={`/features#${id}`} onClick={close} className="flex items-center gap-2 px-2 py-2 font-semibold text-foreground hover:text-brand">
                    {label} <ArrowRight size={14} />
                  </Link>
                  {links.map(({ id, title, icon: Icon }) => (
                    <Link key={id} href={`/features#${id}`} onClick={close} className="flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] px-2 hover:bg-hover-soft hover:text-foreground">
                      <Icon size={16} /> {title}
                    </Link>
                  ))}
                </div>
              ))}
            </div>
            <Link href="/features" onClick={close} className="mt-2 flex items-center justify-between border-t border-border px-2 pt-3 pb-1 font-medium text-brand hover:text-brand-hover">
              Explore all features <ArrowRight size={16} />
            </Link>
          </div>
        </li>
        {navLinks.map(({ href, label }) => (
          <li key={href}>
            <Link href={href} onClick={close} aria-current={pathname === href ? "page" : undefined} className={navItem}>
              {label}
            </Link>
          </li>
        ))}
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

        <Navigation key={pathname} pathname={pathname} />
        <ButtonLink
          href={signedIn ? "/dashboard" : "/sign-up"}
          className="ml-auto shrink-0 gap-1.5 rounded-full px-3 py-2.5 sm:ml-0 md:px-5"
        >
          {signedIn ? "Dashboard" : "Start selling"}
          <ArrowRight className="hidden size-4 min-[365px]:block" />
        </ButtonLink>
      </nav>
    </header>
  );
}
