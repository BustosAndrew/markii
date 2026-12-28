"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export type BillingTabId = "plans" | "sales" | "details" | "invoices";

export type BillingTab = {
  id: BillingTabId;
  label: string;
  content: ReactNode;
};

function tabForHash(hash: string, tabs: BillingTab[]): BillingTabId | undefined {
  const value = hash.replace(/^#/, "");
  if (value === "billing-email" || value === "billing-address" || value === "billing-payment") {
    return tabs.find((t) => t.id === "details")?.id;
  }
  return tabs.find((t) => `billing-${t.id}` === value)?.id;
}

export function BillingTabs({ tabs }: { tabs: BillingTab[] }) {
  const [selected, setSelected] = useState<BillingTabId | undefined>(tabs[0]?.id);
  const active = tabs.some((t) => t.id === selected) ? selected : tabs[0]?.id;
  const buttons = useRef<Partial<Record<BillingTabId, HTMLButtonElement | null>>>({});

  useEffect(() => {
    let frame = 0;
    const sync = () => {
      const hash = window.location.hash;
      const next = tabForHash(hash, tabs);
      if (!next) {
        if (!hash) setSelected(tabs[0]?.id);
        return;
      }
      setSelected(next);
      if (hash === "#billing-email" || hash === "#billing-address" || hash === "#billing-payment") {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
        });
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    // Next.js links can change the hash without firing hashchange.
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!link) return;
      const url = new URL((link as HTMLAnchorElement).href, window.location.href);
      if (url.origin === window.location.origin && url.pathname === window.location.pathname && url.hash) {
        setTimeout(sync, 0);
      }
    };
    document.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
      document.removeEventListener("click", onClick);
    };
    // The set of available tabs is what matters; their content changes on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.map((t) => t.id).join(",")]);

  function choose(id: BillingTabId) {
    setSelected(id);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#billing-${id}`);
  }

  if (tabs.length === 0) return null;

  return (
    <div>
      <div
        role="tablist"
        aria-label="Billing sections"
        className="mb-6 flex justify-between gap-0 overflow-x-auto border-b border-border sm:justify-start sm:gap-6"
      >
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={(el) => {
              buttons.current[tab.id] = el;
            }}
            id={`billing-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-controls={`billing-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => choose(tab.id)}
            onKeyDown={(e) => {
              let next: number | null = null;
              if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
              else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
              else if (e.key === "Home") next = 0;
              else if (e.key === "End") next = tabs.length - 1;
              if (next === null) return;
              e.preventDefault();
              const id = tabs[next].id;
              choose(id);
              buttons.current[id]?.focus();
            }}
            className={`-mb-px shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-1 py-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-0.5 ${
              active === tab.id
                ? "border-brand text-foreground"
                : "border-transparent text-muted hover:border-border hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {/* Keep every panel mounted so switching tabs preserves unsaved details and open payments. */}
      {tabs.map((tab) => (
        <div
          key={tab.id}
          id={`billing-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`billing-tab-${tab.id}`}
          hidden={active !== tab.id}
          tabIndex={0}
          className="space-y-6 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
