"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { validationIssueMessage } from "@/lib/api/conflict";
import { getMarketplaceTerms, type MarketplaceTerms } from "@/lib/api/marketplace";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";

/** A stale `acceptTerms` is a 400 whose issue names the current terms version. */
export function isStaleTerms(error: unknown): boolean {
  const issue = validationIssueMessage(error);
  if (issue && /theme marketplace terms/i.test(issue)) return true;
  return error instanceof ApiClientError && error.status === 400 && /theme marketplace terms/i.test(error.message);
}

/**
 * The marketplace terms with an "I agree" checkbox (D54). `onChange` receives
 * the terms `version` once the box is ticked and `null` otherwise — that
 * version is what `buyTheme`, `installTheme` and `submitThemeListing` send as
 * `acceptTerms`, so the audit log records which text the person agreed to.
 */
export function MarketplaceTermsAgreement({
  which,
  disabled,
  onChange,
}: {
  which: "buyer" | "seller";
  disabled?: boolean;
  onChange: (version: string | null) => void;
}) {
  const [terms, setTerms] = useState<MarketplaceTerms | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMarketplaceTerms()
      .then((t) => {
        if (!cancelled) setTerms(t);
      })
      .catch((err) => {
        if (!cancelled) setError(publicErrorMessage(err, "The terms could not be loaded."));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <p className="text-sm text-error-text">{error}</p>;
  if (!terms) return <p className="text-sm text-muted">Loading the terms…</p>;

  const text = which === "buyer" ? terms.buyerLicense : terms.sellerTerms;
  const label = which === "buyer" ? "the theme licence" : "the seller terms";

  return (
    <div className="space-y-2">
      <details className="rounded-[var(--radius-control)] border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm text-foreground">Read {label}</summary>
        <div className="max-h-72 space-y-2 overflow-auto border-t border-border px-3 py-2 text-sm leading-6 text-muted">
          <TermsText src={text} />
        </div>
      </details>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-1"
          checked={agreed}
          disabled={disabled}
          onChange={(e) => {
            setAgreed(e.target.checked);
            onChange(e.target.checked ? terms.version : null);
          }}
        />
        <span>
          I agree to {label}. The designer keeps ownership; Markii does not own marketplace themes or train AI on them.
        </span>
      </label>
    </div>
  );
}

/** The terms are Markii's own Markdown (`lib/marketplace/terms.ts`): headings, bullets and bold only. */
function TermsText({ src }: { src: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={`l${blocks.length}`} className="list-disc space-y-1 pl-5">
          {list.map((item, i) => (
            <li key={i}>{bold(item)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) {
      blocks.push(<p key={`p${blocks.length}`}>{bold(para.join(" "))}</p>);
      para = [];
    }
  };
  for (const line of src.split("\n")) {
    const t = line.trim();
    if (!t) {
      flushPara();
      flush();
    } else if (t.startsWith("#")) {
      flushPara();
      flush();
      const level = t.match(/^#+/)?.[0].length ?? 1;
      const content = t.replace(/^#+\s*/, "");
      blocks.push(
        level === 1 ? (
          <h3 key={`h${blocks.length}`} className="text-base font-semibold text-foreground">
            {content}
          </h3>
        ) : (
          <h4 key={`h${blocks.length}`} className="pt-1 font-medium text-foreground">
            {content}
          </h4>
        ),
      );
    } else if (t.startsWith("- ")) {
      flushPara();
      list.push(t.slice(2));
    } else if (list.length && line.startsWith("  ")) {
      list[list.length - 1] += ` ${t}`;
    } else {
      flush();
      para.push(t);
    }
  }
  flushPara();
  flush();
  return <>{blocks}</>;
}

function bold(text: string): ReactNode {
  return text.split("**").map((part, i) => (i % 2 ? <strong key={i} className="font-medium text-foreground">{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}
