/**
 * What a visitor sees in place of a members-only page or post they cannot read
 * (§18.9): who it is for, how to sign in, and what to buy to join. Drawn the
 * same on Markii and in an export. Plain links, no script — the body it stands
 * in for never reached the page, so there is nothing here to hide or reveal.
 *
 * A gate that will not say what to buy is a dead end, so the join links are
 * the point; with none (the merchant sells no product granting the tier) it
 * says so plainly rather than pointing at nothing.
 */

import { Fragment } from "react";
import { fill, fillNodes, labelsFor, type StoreLabels } from "./i18n";

export type MembersGateProps = {
  /** "post" or "page" — what the visitor is being kept from. */
  what: "post" | "page";
  tierName: string | null;
  /** Where signing in happens. */
  signInHref: string;
  /** Products that grant the tier, as links. */
  join: { name: string; href: string }[];
  /** The storefront's language (`./i18n`); English when absent. */
  labels?: StoreLabels["members"];
  /** For joining the product links — "A, B or C" in each language's own way. */
  locale?: string;
};

/** "A, B or C" as links, with the separators `Intl` uses for the language. */
function joinLinks(join: { name: string; href: string }[], locale: string) {
  const names = join.map((_, i) => `\u0000${i}\u0000`);
  const parts = new Intl.ListFormat(locale, { type: "disjunction" }).formatToParts(names);
  return parts.map((part, i) => {
    const m = /^\u0000(\d+)\u0000$/.exec(part.value);
    const j = m ? join[Number(m[1])] : null;
    return j ? (
      <a key={i} href={j.href}>
        {j.name}
      </a>
    ) : (
      <Fragment key={i}>{part.value}</Fragment>
    );
  });
}

export function MembersGate({ what, tierName, signInHref, join, labels = labelsFor(undefined).members, locale = "en" }: MembersGateProps) {
  const forWhom =
    what === "post"
      ? tierName
        ? fill(labels.postForTier, { tier: tierName })
        : labels.postForMembers
      : tierName
        ? fill(labels.pageForTier, { tier: tierName })
        : labels.pageForMembers;
  return (
    <aside className="sf-gate sf-gate-locked sf-members-gate" aria-label={labels.membersOnly}>
      <p>
        <strong>{labels.membersOnlyLead}</strong> {forWhom} {fillNodes(labels.signInIfMember, { link: <a href={signInHref}>{labels.signIn}</a> })}
      </p>
      {join.length > 0 ? <p>{fillNodes(labels.joinWith, { products: <>{joinLinks(join, locale)}</> })}</p> : null}
    </aside>
  );
}

/** Shown to the merchant in the builder preview above content they can read but shoppers may not. */
export function MembersPreviewNote({ what, tierName }: { what: "post" | "page"; tierName: string | null }) {
  return (
    <p className="sf-gate" role="note">
      <strong>Members only.</strong>{" "}
      {`Shoppers without a ${tierName ? `${tierName} membership` : "membership"} see this ${what}'s title and a way to join, not its content.`}
    </p>
  );
}
