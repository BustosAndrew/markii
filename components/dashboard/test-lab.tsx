"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import type { AgentDirectory } from "@/lib/api/agents";
import { publicErrorMessage } from "@/lib/api/public-copy";
import {
  deleteTestScenario,
  runTest,
  saveTestScenario,
  type Fix,
  type SeenProduct,
  type Shopper,
  type TestRun,
  type TestScenario,
  type TestScenarios,
} from "@/lib/api/test-lab";
import { formatMinor } from "@markii/renderer/money";
import { AgentModelPicker, saveModel, startingModel } from "@/components/dashboard/agent-model-picker";
import { UndoBar } from "@/components/dashboard/undo-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";
import { LocalDateTime } from "@/components/ui/local-date";

const QUERY_MAX = 300;
const neverChanges = () => () => {};
const card = "rounded-[var(--radius-card)] border border-border bg-surface p-5";

export function TestLab({
  sites,
  scenarios,
  runs,
  agents,
  canSave,
}: {
  sites: { id: number; name: string; slug: string }[];
  scenarios: TestScenarios;
  runs: TestRun[];
  agents: AgentDirectory;
  canSave: boolean;
}) {
  const router = useRouter();
  const [siteId, setSiteId] = useState(sites[0].id);
  const [query, setQuery] = useState("");
  const [shopper, setShopper] = useState<Shopper>(scenarios.shoppers[0].id);
  /** Which saved question the form holds, until its words are changed. */
  const [scenarioId, setScenarioId] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<TestRun | null>(null);
  const [undo, setUndo] = useState<{ actionId: string; invocationId: string; message: string } | null>(null);
  const stop = useRef<AbortController | null>(null);

  // The server cannot see what this browser picked last, so it draws the default first.
  const lastPicked = useSyncExternalStore(
    neverChanges,
    () => startingModel([], agents.models, agents.defaultModel),
    () => agents.defaultModel,
  );
  const model = picked ?? lastPicked;
  const about = scenarios.shoppers.find((s) => s.id === shopper)?.about;
  const shownSite = shown && sites.find((s) => s.id === shown.siteId);
  const saved = scenarios.items.filter((s) => s.siteId === siteId);
  const past = runs.filter((r) => r.siteId === siteId && r.id !== shown?.id);
  const cannotRun = !agents.configured
    ? "The Test Lab is not switched on for this deployment yet."
    : !agents.allowance.allowed
      ? "This month's AI allowance is used up. Tests run again when it resets."
      : null;

  async function run(input: { query: string; shopper: Shopper; scenarioId: number | null }) {
    const controller = new AbortController();
    stop.current = controller;
    setRunning(true);
    setError(null);
    setShown(null);
    try {
      const { run: done } = await runTest(
        { siteId, query: input.query, shopper: input.shopper, model, ...(input.scenarioId ? { scenarioId: input.scenarioId } : {}) },
        { signal: controller.signal },
      );
      setShown(done);
      router.refresh();
    } catch (e) {
      if (!controller.signal.aborted) setError(publicErrorMessage(e, "The test did not finish. Try again."));
    } finally {
      setRunning(false);
    }
  }

  async function change(work: () => Promise<{ actionId: string; invocationId: string; undoable: boolean; message: string }>, failed: string) {
    setSaving(true);
    setError(null);
    setUndo(null);
    try {
      const { undoable, ...bar } = await work();
      if (undoable) setUndo(bar);
      router.refresh();
    } catch (e) {
      setError(publicErrorMessage(e, failed));
    } finally {
      setSaving(false);
    }
  }

  const save = () =>
    change(async () => {
      const out = await saveTestScenario({ siteId, name, query, shopper });
      setName("");
      if (out.result) setScenarioId(out.result.id);
      return { actionId: "testLab.saveScenario", invocationId: out.invocationId, undoable: out.undoable, message: "Question saved." };
    }, "Could not save that question.");

  const remove = (s: TestScenario) =>
    change(async () => {
      const out = await deleteTestScenario({ scenarioId: s.id });
      if (scenarioId === s.id) setScenarioId(null);
      return { actionId: "testLab.deleteScenario", invocationId: out.invocationId, undoable: out.undoable, message: `“${s.name}” deleted.` };
    }, "Could not delete that question.");

  return (
    <div className="space-y-8">
      <form
        className={`${card} space-y-4`}
        onSubmit={(e) => {
          e.preventDefault();
          void run({ query, shopper, scenarioId });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="lab-site">Store</Label>
            <Select
              id="lab-site"
              value={siteId}
              disabled={running}
              onChange={(e) => {
                setSiteId(Number(e.target.value));
                setScenarioId(null);
                setShown(null);
              }}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="lab-shopper">Who is shopping</Label>
            <Select
              id="lab-shopper"
              value={shopper}
              disabled={running}
              onChange={(e) => {
                setShopper(e.target.value as Shopper);
                setScenarioId(null);
              }}
            >
              {scenarios.shoppers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            {about ? <p className="mt-1.5 text-xs text-muted">{about}</p> : null}
          </div>
        </div>
        <div>
          <Label htmlFor="lab-query">What they ask for</Label>
          <Input
            id="lab-query"
            required
            maxLength={QUERY_MAX}
            value={query}
            disabled={running}
            placeholder="A birthday present under $40 for someone who loves tea"
            onChange={(e) => {
              setQuery(e.target.value);
              setScenarioId(null);
            }}
          />
        </div>
        <AgentModelPicker
          models={agents.models}
          value={model}
          disabled={running}
          allowance={agents.allowance}
          onChange={(id) => {
            setPicked(id);
            saveModel(id);
          }}
        />
        {cannotRun ? <p className="text-sm text-foreground">{cannotRun}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={running || cannotRun !== null || !query.trim()}>
            {running ? "Shopping your store…" : "Run test"}
          </Button>
          {running ? (
            <>
              <Button variant="secondary" onClick={() => stop.current?.abort()}>
                Stop
              </Button>
              <p role="status" className="text-sm text-muted">
                This can take a minute or two.
              </p>
            </>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-error-text">
            {error}
          </p>
        ) : null}
      </form>

      {undo ? <UndoBar key={undo.invocationId} {...undo} onUndone={() => router.refresh()} /> : null}

      {shown && shownSite ? <RunResult run={shown} site={shownSite} /> : null}

      {shown && canSave && scenarioId === null && query.trim() ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="w-full max-w-xs">
            <Label htmlFor="lab-name">Save this question to ask again</Label>
            <Input id="lab-name" required maxLength={80} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <Button type="submit" variant="secondary" disabled={saving || !name.trim()}>
            Save
          </Button>
        </form>
      ) : null}

      <section>
        <h2 className="mb-1 text-base font-medium text-foreground">Saved questions</h2>
        <p className="mb-3 text-sm text-muted">Ask one again after you change your store, to see whether the answer improves.</p>
        {saved.length === 0 ? (
          <p className="text-sm text-muted">None yet. Run a test, then save its question.</p>
        ) : (
          <ul className={`${card} divide-y divide-border py-1`}>
            {saved.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{s.name}</p>
                  <p className="text-muted">
                    “{s.query}” · {scenarios.shoppers.find((x) => x.id === s.shopper)?.name ?? s.shopper}
                  </p>
                  <p className="text-muted">
                    {s.lastRun ? (
                      <>
                        <LocalDateTime value={s.lastRun.createdAt} />:{" "}
                        {s.lastRun.picked.length ? `recommended ${s.lastRun.picked.join(", ")}` : "recommended nothing"}
                      </>
                    ) : (
                      "Not run yet"
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    disabled={running || cannotRun !== null}
                    aria-label={`Run ${s.name}`}
                    onClick={() => {
                      setQuery(s.query);
                      setShopper(s.shopper);
                      setScenarioId(s.id);
                      void run({ query: s.query, shopper: s.shopper, scenarioId: s.id });
                    }}
                  >
                    Run
                  </Button>
                  {canSave ? (
                    <Button variant="ghost" disabled={saving} aria-label={`Delete ${s.name}`} onClick={() => void remove(s)}>
                      Delete
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length ? (
        <section>
          <h2 className="mb-3 text-base font-medium text-foreground">Past results</h2>
          <ul className={`${card} divide-y divide-border py-1`}>
            {past.map((r) => (
              <li key={r.id} className="py-3 text-sm">
                <button type="button" className="w-full cursor-pointer text-left" onClick={() => setShown(r)}>
                  <span className="font-medium text-foreground underline">{r.query}</span>
                  <span className="block text-muted">
                    <LocalDateTime value={r.createdAt} /> · {r.shopperName} · {r.modelName} ·{" "}
                    {r.result.picked.length ? `recommended ${r.result.picked.map((p) => p.name).join(", ")}` : "recommended nothing"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function price(p: SeenProduct) {
  const from = formatMinor(p.priceMinor, p.currency);
  return p.priceMaxMinor ? `${from} to ${formatMinor(p.priceMaxMinor, p.currency)}` : from;
}

const link = "text-foreground underline";

function FixLink({ fix, slug }: { fix: Fix; slug: string }) {
  const [label, href] = {
    billing: ["Open Billing", "/dashboard/billing"],
    store: ["Open the store's settings", `/dashboard/websites/${slug}`],
    payments: ["Open Payments", "/dashboard/payments"],
  }[fix];
  return (
    <Link href={href} className={link}>
      {label}
    </Link>
  );
}

function RunResult({ run, site }: { run: TestRun; site: { name: string; slug: string } }) {
  const { answer, picked, rejected, missing, looked, checkout } = run.result;
  return (
    <section aria-label="Result" className={`${card} space-y-6`}>
      <div>
        <p className="text-sm text-muted">
          “{run.query}” in {site.name} · {run.shopperName} · {run.modelName} · <LocalDateTime value={run.createdAt} />
        </p>
        <p className="mt-2 leading-7 text-foreground">{answer}</p>
        <p className="mt-2 text-sm text-muted">One model&apos;s answer, once. Another model, or another try, may answer differently.</p>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-medium text-foreground">Would recommend</h3>
        {picked.length === 0 ? (
          <p className="text-sm text-muted">Nothing in the store.</p>
        ) : (
          <ol className="space-y-3">
            {picked.map((p) => (
              <Product key={p.id} product={p} siteId={run.siteId} />
            ))}
          </ol>
        )}
      </div>

      {missing.length ? (
        <div>
          <h3 className="mb-2 text-sm font-medium text-foreground">Could not find out</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">
            If you know the answer, add it to the product&apos;s description, or{" "}
            <Link href={`/dashboard/websites/${site.slug}/design`} className={link}>
              to a page of the store
            </Link>
            .
          </p>
        </div>
      ) : null}

      {rejected.length ? (
        <div>
          <h3 className="mb-2 text-sm font-medium text-foreground">Looked at and passed over</h3>
          <ul className="space-y-3">
            {rejected.map((p) => (
              <Product key={p.id} product={p} siteId={run.siteId} missing={p.missing} />
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h3 className="mb-2 text-sm font-medium text-foreground">Could the order be placed?</h3>
        {checkout.ready ? (
          <p className="text-sm text-foreground">Yes. The store is live and takes card payments.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            {checkout.blockers.map((b) => (
              <li key={b.text}>
                {b.text} {b.fix ? <FixLink fix={b.fix} slug={site.slug} /> : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-sm text-muted">
        {looked.searches.length
          ? `Searched for ${looked.searches.map((s) => `“${s.query}” (${s.found} found)`).join(", ")}. `
          : "Made no search. "}
        Read {looked.productsRead} {looked.productsRead === 1 ? "product" : "products"} in full
        {looked.readPages ? " and the store's pages" : ""}.
      </p>
    </section>
  );
}

function Product({ product: p, siteId, missing = [] }: { product: SeenProduct & { reason: string }; siteId: number; missing?: string[] }) {
  return (
    <li className="text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <a href={p.url} target="_blank" rel="noreferrer" className="font-medium text-foreground underline">
          {p.name}
        </a>
        <span className="tabular-nums text-muted">{price(p)}</span>
        {p.inStock ? null : <Badge variant="warning">Out of stock</Badge>}
        {/* By id: the product may have been renamed since. */}
        <Link href={`/dashboard/products/${p.id}?siteId=${siteId}`} aria-label={`Edit ${p.name}`} className={link}>
          Edit product
        </Link>
      </p>
      <p className="mt-0.5 text-muted">{p.reason}</p>
      {missing.length ? <p className="mt-0.5 text-foreground">Did not say: {missing.join(", ")}</p> : null}
    </li>
  );
}
