import type { SalesAnalyticsQuery, SalesFunnel, SearchTermRow, StoreSearches } from "@/lib/api/analytics";
import { FetchError } from "@/components/dashboard/fetch-error";
import { ButtonLink } from "@/components/ui/button";
import { LocalDate } from "@/components/ui/local-date";
import { SalesText, testOrdersNote } from "@/components/ui/sales-text";

type Loaded<T> = { data: T | null; error: string | null };

const card = "rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]";
const n = (v: number) => v.toLocaleString("en-US");

/** The part of the Analytics page about selling (D161). What was not measured says so and is never a zero. */
export function SalesAnalytics({
  funnel,
  searches,
  query,
}: {
  funnel: Loaded<SalesFunnel>;
  searches: Loaded<StoreSearches>;
  query: SalesAnalyticsQuery;
}) {
  const exportHref = (what: string) =>
    `/api/analytics/export?${new URLSearchParams(
      Object.entries({ what, ...query }).flatMap(([k, v]) => (v ? [[k, String(v)]] : [])),
    )}`;
  return (
    <div className="mb-10 space-y-6">
      {funnel.error ? <FetchError title="Sales analytics unavailable" message={funnel.error} /> : null}
      {funnel.data ? <Funnel data={funnel.data} exportHref={exportHref("sources")} /> : null}
      {searches.error ? <FetchError title="Store searches unavailable" message={searches.error} /> : null}
      {searches.data ? <Searches data={searches.data} exportHref={exportHref("searches")} /> : null}
    </div>
  );
}

function Funnel({ data, exportHref }: { data: SalesFunnel; exportHref: string }) {
  if (!data.stages) {
    return (
      <section className={card}>
        <h2 className="text-lg font-medium text-foreground">From looking to buying</h2>
        <p className="mt-2 text-sm text-muted">Not measured yet. Counting starts with the first cart after this feature went live.</p>
      </section>
    );
  }
  const { stages, previous, sources, products } = data;
  const steps = [
    { key: "views", label: "Product views", of: null },
    { key: "carts", label: "Carts started", of: "product views" },
    { key: "checkouts", label: "Checkouts started", of: "carts" },
    { key: "orders", label: "Orders", of: "checkouts" },
  ] as const;
  const max = Math.max(1, ...steps.map((s) => stages[s.key]));
  const testNote = testOrdersNote(data.testOrderCount);
  return (
    <>
      <section className={card}>
        <h2 className="text-lg font-medium text-foreground">From looking to buying</h2>
        <p className="mt-1 text-sm text-muted">
          <LocalDate value={data.from} /> to <LocalDate value={data.to} />.
          {data.countedFrom ? " Markii began counting carts on the first of those days, so nothing before it is here." : ""}
        </p>
        <ol className="mt-5 space-y-3">
          {steps.map((s, i) => {
            const value = stages[s.key];
            const before = i > 0 ? stages[steps[i - 1].key] : 0;
            // Over 100% happens: an order can be paid days after its checkout began.
            const share = i > 0 && before > 0 && value <= before ? (value / before) * 100 : null;
            return (
              <li key={s.key} className="grid grid-cols-[8.5rem_1fr] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[8.5rem_1fr_19rem]">
                <span className="text-foreground">{s.label}</span>
                <span className="h-2 rounded-full bg-hover" title={`${s.label}: ${n(value)}`} aria-hidden>
                  <span
                    className="block h-full rounded-r-[4px] rounded-l-full bg-brand"
                    style={{ width: value === 0 ? 0 : `${Math.max(1, (value / max) * 100)}%` }}
                  />
                </span>
                <span className="col-span-2 tabular-nums text-foreground sm:col-span-1">
                  {n(value)}
                  <span className="ml-2 text-xs text-muted">
                    {[
                      share === null ? null : `${share < 0.1 && share > 0 ? "under 0.1" : Number(share.toFixed(1))}% of ${s.of}`,
                      previous ? `${n(previous[s.key])} the period before` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="mt-4 text-sm text-muted">
          Product views are pages opened by people, so one person looking at five products is five. Memberships that renew are not in
          carts, checkouts or orders.{testNote ? ` ${testNote}.` : ""}
        </p>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium text-foreground">Where shoppers came from</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
              Markii puts no tracking cookies on your shoppers. It knows where a sale came from only when the shopper adds to the cart
              on the page they arrived at. The rest are “Not known”.
            </p>
          </div>
          {sources.length ? (
            <ButtonLink href={exportHref} download prefetch={false} variant="secondary">
              Export CSV
            </ButtonLink>
          ) : null}
        </div>
        {sources.length === 0 ? (
          <p className="mt-4 text-sm text-muted">Nothing in this period.</p>
        ) : (
          <Table head={["Source", "Pages opened", "Carts", "Checkouts", "Orders", "Sales after refunds"]}>
            {sources.map((s) => (
              <tr key={s.source ?? ""} className="border-t border-border">
                <td className="py-2.5 pr-4 text-foreground">{s.name}</td>
                <Num>{s.visits === null ? "—" : n(s.visits)}</Num>
                <Num>{n(s.carts)}</Num>
                <Num>{n(s.checkouts)}</Num>
                <Num>{n(s.orders)}</Num>
                <Num>
                  <SalesText sales={s.sales} />
                </Num>
              </tr>
            ))}
          </Table>
        )}
      </section>

      <section className={card}>
        <h2 className="text-lg font-medium text-foreground">Most viewed products</h2>
        <p className="mt-1 text-sm text-muted">A product many people open and few buy may need a better photo, price or description.</p>
        {products.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No product was opened in this period.</p>
        ) : (
          <Table head={["Product", "Store", "Views", "Units sold"]} left={2}>
            {products.map((p) => (
              <tr key={p.productId} className="border-t border-border">
                <td className="py-2.5 pr-4 text-foreground">{p.name}</td>
                <td className="py-2.5 pr-4 text-muted">{p.siteName}</td>
                <Num>{n(p.views)}</Num>
                <Num>{n(p.sold)}</Num>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}

function Searches({ data, exportHref }: { data: StoreSearches; exportHref: string }) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium text-foreground">What people search for</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
            {data.total === null
              ? "Not measured yet. Counting starts with the first search after this feature went live."
              : `${n(data.total)} ${data.total === 1 ? "search" : "searches"} in your store's own search box. Email addresses and long numbers are never kept.`}
          </p>
        </div>
        {data.top.length ? (
          <ButtonLink href={exportHref} download prefetch={false} variant="secondary">
            Export CSV
          </ButtonLink>
        ) : null}
      </div>
      {data.top.length ? (
        <div className="mt-2 grid gap-8 lg:grid-cols-2">
          <Terms title="Searched most" rows={data.top} />
          <Terms title="Found nothing" rows={data.nothing} empty="Every search found something." />
        </div>
      ) : null}
    </section>
  );
}

function Terms({ title, rows, empty }: { title: string; rows: SearchTermRow[]; empty?: string }) {
  return (
    <div className="min-w-0">
      <h3 className="mt-4 text-sm font-medium text-foreground">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{empty}</p>
      ) : (
        <Table head={["Search", "Times", "Products found", "Last searched"]}>
          {rows.map((r) => (
            <tr key={r.term} className="border-t border-border">
              <td className="py-2.5 pr-4 break-words text-foreground">{r.term}</td>
              <Num>{n(r.searches)}</Num>
              <Num>{n(r.found)}</Num>
              <Num>
                <LocalDate value={r.lastAt} short />
              </Num>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

/** `left`: how many of the first columns are words. The rest are numbers, lined up on the right. */
function Table({ head, left = 1, children }: { head: string[]; left?: number; children: React.ReactNode }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[30rem] text-sm">
        <thead className="text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`pb-2 font-medium ${i < left ? "pr-4 text-left" : "pl-4 text-right"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const Num = ({ children }: { children: React.ReactNode }) => <td className="py-2.5 pl-4 text-right tabular-nums text-foreground">{children}</td>;
