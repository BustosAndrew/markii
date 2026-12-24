"use client";

import { useState, type ReactNode } from "react";
import { Lock } from "lucide-react";

const views = [["visitor", "Visitor"], ["member", "Member"]] as const;

/** One members-only post as each reader gets it. The visitor's version never contains the lesson. */
export function MembersPostExample({ store, club, photo }: { store: string; club: string; photo: ReactNode }) {
  const [view, setView] = useState<"visitor" | "member">("visitor");
  return (
    <figure className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface text-sm shadow-md">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 p-3">
        <span className="pl-1 text-foreground/75">Example post · {store}</span>
        <div role="group" aria-label="Read the post as" className="flex rounded-[var(--radius-control)] bg-hover p-1">
          {views.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className="min-h-10 cursor-pointer rounded-[var(--radius-control)] px-3 font-medium text-foreground/75 transition-colors hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
            >
              {label}
            </button>
          ))}
        </div>
      </figcaption>
      <div className="aspect-[5/2]">{photo}</div>
      <div aria-live="polite" className="min-h-64 p-5 leading-6">
        <p className="text-lg font-semibold tracking-tight">Week 3: a sauce for everything</p>
        <p className="mt-2 text-foreground/75">One pan, five ingredients and the only sauce you need on a Tuesday.</p>
        {view === "visitor" ? (
          <div className="mt-4 rounded-[var(--radius-control)] bg-hover p-4">
            <p className="flex items-center gap-2 font-semibold"><Lock size={15} aria-hidden="true" /> Members only</p>
            <p className="mt-1 text-foreground/75">This post is for {club} members. Sign in if you are one. Join with {club} monthly or {club} yearly.</p>
          </div>
        ) : (
          <ol className="mt-4 list-decimal space-y-1.5 border-t border-border pt-4 pl-5">
            <li>Warm the oil and garlic slowly, until it smells sweet.</li>
            <li>Add the tomatoes and leave them alone for ten minutes.</li>
            <li>Stir in the butter off the heat, then taste for salt.</li>
          </ol>
        )}
      </div>
    </figure>
  );
}
