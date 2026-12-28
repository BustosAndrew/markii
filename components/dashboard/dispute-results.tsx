import Link from "next/link";
import { formatMinor } from "@markii/renderer/money";
import type { DisputeResults } from "@/lib/api/disputes";
import { winRate } from "@/lib/payments/dispute-results";

const wonOf = (t: { won: number; lost: number }) => {
  const rate = winRate(t);
  return rate === null ? "None decided" : `${t.won} of ${t.won + t.lost} (${rate}%)`;
};

/** How past disputes ended (D166). Counts beside every percentage: one win out of one is 100%, and says little. */
export function DisputeResultsCard({ results: r }: { results: DisputeResults }) {
  const decided = r.won + r.lost;
  return (
    <section aria-labelledby="dispute-results" className="mb-6 rounded-[var(--radius-card)] border border-border bg-surface px-5 py-5 sm:px-6">
      <h2 id="dispute-results" className="text-sm font-medium text-foreground">How your disputes ended</h2>
      <p className="mt-1 text-sm text-muted">Opened in the last 12 months. This is what happened, not what to expect next time.</p>
      {decided === 0 ? (
        <p className="mt-4 text-sm text-foreground">None has been decided yet.</p>
      ) : (
        <>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Won" value={wonOf(r)} />
            <Fact label="Won when you replied" value={wonOf(r.replied)} />
            <Fact label="Lost without a reply" value={String(r.unanswered)} />
            <Fact
              label="Amounts"
              value={r.money.map((m) => (
                <span key={m.currency} className="block">
                  {formatMinor(m.keptMinor, m.currency)} won, {formatMinor(m.lostMinor, m.currency)} lost
                </span>
              ))}
            />
          </dl>
          <h3 className="mt-5 text-sm font-medium text-foreground">By reason</h3>
          <ul className="mt-1 divide-y divide-border text-sm">
            {r.reasons.map((x) => (
              <li key={x.reason ?? ""} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:justify-between sm:gap-6">
                <span className="text-foreground">{x.reason ?? "No reason given"}</span>
                <span className="shrink-0 text-muted tabular-nums">
                  Won {wonOf(x)}
                  {x.unanswered ? `, ${x.unanswered} lost without a reply` : ""}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {r.closed ? (
        <p className="mt-3 text-sm text-muted">
          {r.closed === 1 ? "1 question from a bank" : `${r.closed} questions from banks`} closed without a dispute, and not counted here.
        </p>
      ) : null}
    </section>
  );
}

const Fact = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div>
    <dt className="text-muted">{label}</dt>
    <dd className="mt-0.5 font-medium text-foreground tabular-nums">{value}</dd>
  </div>
);

/** For whoever can buy it, on the page where it would help. */
export const DisputeResultsOffer = () => (
  <p className="mb-6 text-sm text-muted">
    Chargeback Assist reminds you before a deadline and shows how often you win.{" "}
    <Link href="/dashboard/billing" className="font-medium text-brand hover:text-brand-hover">
      See it on the Billing page
    </Link>
  </p>
);
