"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { setChannelFeed, type Channel, type ChannelStatus, type ChannelStore } from "@/lib/api/channels";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { UndoBar } from "@/components/dashboard/undo-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LocalDateTime } from "@/components/ui/local-date";

const STATUS: Record<ChannelStatus, { label: string; variant: "success" | "warning" | "info" | "neutral" }> = {
  connected: { label: "Working", variant: "success" },
  waiting: { label: "Waiting for its first download", variant: "info" },
  action_required: { label: "Needs attention", variant: "warning" },
  not_connected: { label: "Off", variant: "neutral" },
  not_available: { label: "Not available", variant: "neutral" },
};

const GROUPS: { title: string; about: string; kinds: Channel["kind"][] }[] = [
  { title: "Shopping sites", about: "Places that list your products beside other stores'.", kinds: ["feed"] },
  { title: "AI assistants and search engines", about: "What they read on your store by themselves.", kinds: ["document"] },
  { title: "Paying and connecting", about: "How a sale is paid, and what you can connect to your account.", kinds: ["payment", "tool"] },
];

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function ChannelsPanel({ channels, canWrite }: { channels: Channel[]; canWrite: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ actionId: string; invocationId: string; message: string } | null>(null);

  async function toggle(channel: Channel, store: ChannelStore) {
    const enabled = store.status === "not_connected";
    setBusy(`${channel.id}:${store.siteId}`);
    setError(null);
    setUndo(null);
    try {
      const out = await setChannelFeed({ siteId: store.siteId, channel: channel.feed!, enabled });
      if (out.ok && out.undoable) {
        setUndo({
          actionId: "channels.setFeed",
          invocationId: out.invocationId,
          message: `${channel.name} is ${enabled ? "on" : "off"} for ${store.name}.`,
        });
      }
      router.refresh();
    } catch (e) {
      setError(publicErrorMessage(e, "Could not change that."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-10">
      {undo ? <UndoBar key={undo.invocationId} {...undo} onUndone={() => router.refresh()} /> : null}
      {error ? (
        <p role="alert" className="text-sm text-error-text">
          {error}
        </p>
      ) : null}
      {GROUPS.map((group) => (
        <section key={group.title}>
          <h2 className="text-base font-medium text-foreground">{group.title}</h2>
          <p className="mt-1 mb-4 text-sm text-muted">{group.about}</p>
          <div className="space-y-4">
            {channels
              .filter((c) => group.kinds.includes(c.kind))
              .map((c) => (
                <article key={c.id} className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-medium text-foreground">{c.name}</h3>
                    <Badge variant={STATUS[c.status].variant}>{STATUS[c.status].label}</Badge>
                  </div>
                  <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">{c.about}</p>
                  {c.message ? <p className="mt-2 text-sm text-foreground">{c.message}</p> : null}
                  {c.steps.length ? (
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-foreground">How to connect it</summary>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
                        {c.steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                      {c.docsUrl ? (
                        <a href={c.docsUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-foreground underline">
                          Their own guide
                        </a>
                      ) : null}
                    </details>
                  ) : null}
                  {c.stores?.length ? (
                    <ul className="mt-4 divide-y divide-border border-t border-border">
                      {c.stores.map((s) => (
                        <StoreRow
                          key={s.siteId}
                          store={s}
                          fetched={c.kind === "document" ? "Last read" : c.id === "google_merchant" ? "Last sent" : "Last downloaded"}
                          action={
                            c.feed && canWrite ? (
                              <Button
                                variant="secondary"
                                disabled={busy !== null}
                                aria-label={`${s.status === "not_connected" ? "Turn on" : "Turn off"} ${c.name} for ${s.name}`}
                                onClick={() => toggle(c, s)}
                              >
                                {busy === `${c.id}:${s.siteId}` ? "Saving…" : s.status === "not_connected" ? "Turn on" : "Turn off"}
                              </Button>
                            ) : null
                          }
                        />
                      ))}
                    </ul>
                  ) : null}
                  {c.href ? (
                    <Link href={c.href} className="mt-3 inline-block text-sm text-foreground underline">
                      {c.status === "not_connected" ? "Set it up" : "Settings"}
                    </Link>
                  ) : null}
                </article>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function StoreRow({ store, fetched, action }: { store: ChannelStore; fetched: string; action: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const left = store.products?.leftOut ?? [];
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{store.name}</span>
          <Badge variant={STATUS[store.status].variant}>{STATUS[store.status].label}</Badge>
        </p>
        {store.message ? <p className="text-foreground">{store.message}</p> : null}
        {store.url ? (
          <p className="flex flex-wrap items-center gap-2">
            <a href={store.url} target="_blank" rel="noreferrer" className="break-all font-mono text-xs text-foreground underline">
              {store.url}
            </a>
            <button
              type="button"
              className="cursor-pointer text-xs text-muted underline hover:text-foreground"
              onClick={() => void navigator.clipboard.writeText(store.url!).then(() => setCopied(true))}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </p>
        ) : null}
        {store.lastReadAt ? (
          <p className="text-muted">
            {fetched} <LocalDateTime value={store.lastReadAt} />
            {store.lastReadBy ? <> by {store.lastReadBy}</> : null}
          </p>
        ) : null}
        {store.products ? (
          <p className="text-muted">
            {count(store.products.listed, "product", "products")} can be listed
            {left.length ? `. Left out: ${left.map((l) => `${l.count.toLocaleString("en-US")} (${l.reason.toLowerCase().replace("chatgpt", "ChatGPT")})`).join(", ")}` : ""}.
          </p>
        ) : null}
      </div>
      {action}
    </li>
  );
}
