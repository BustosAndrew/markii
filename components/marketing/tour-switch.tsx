"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";

const paths = [
  { id: "first", label: "No, this is my first" },
  { id: "moving", label: "Yes, I’m moving it" },
] as const;

/**
 * Two versions of the tour behind one toggle. The choice lives in the address
 * (`?store=moving`), so it can be linked to and carries from one kind of store to the next.
 */
export function TourSwitch({ first, moving }: { first: ReactNode; moving: ReactNode }) {
  const path = useSearchParams()?.get("store") === "moving" ? "moving" : "first";
  return (
    <TourView
      path={path}
      onChange={(next) => window.history.replaceState(null, "", next === "moving" ? "?store=moving" : window.location.pathname)}
    >
      {path === "moving" ? moving : first}
    </TourView>
  );
}

/** Also what the static page holds until the address can be read. */
export function TourView({ path, onChange, children }: {
  path: "first" | "moving";
  onChange?: (path: "first" | "moving") => void;
  children: ReactNode;
}) {
  return (
    <>
      <div className="mx-auto max-w-5xl px-6 pt-10 text-center md:pt-14">
        <p id="tour-choice" className="text-lg font-semibold tracking-tight">Do you already have an online store?</p>
        <p className="mt-1 text-sm text-foreground/75">We’ll show you the steps that fit.</p>
        <div role="group" aria-labelledby="tour-choice" className="mx-auto mt-4 grid max-w-md grid-cols-2 rounded-[var(--radius-control)] border border-border bg-hover p-1">
          {paths.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={path === id}
              onClick={() => onChange?.(id)}
              className="min-h-11 cursor-pointer rounded-[var(--radius-control)] px-2 text-sm font-medium text-foreground/75 transition-colors hover:text-brand aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {children}
    </>
  );
}
