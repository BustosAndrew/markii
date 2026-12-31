"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { getAgentDirectory, type AgentDirectory } from "@/lib/api/agents";
import { publicErrorMessage, PUBLIC_CONFIGURATION_RESOLUTION } from "@/lib/api/public-copy";
import { createSite } from "@/lib/api/sites";
import { ApiClientError } from "@/lib/api/types";
import { slugPart } from "@/lib/slug";
import { leaveStartMessage } from "@/lib/start-message";
import { AttachButton, AttachedFiles, FileLimits, pastedFiles, useChatFiles } from "@/components/dashboard/chat-files";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";

/**
 * The start of one conversation that builds a store (D173): a name and a few
 * words. Creating it is the merchant's own click, because an agent can only
 * work on a store that exists, and what they wrote becomes its first message.
 */

/** What a message to an agent may hold. */
const MAX_CHARS = 8_000;

const STEPS = [
  "You see the design take shape beside the conversation, and can change anything yourself.",
  "Products, pages and delivery are worked through with you. You approve each one before it is added.",
  "You choose how to be paid, and you have the final say on publishing and opening the store. Until then nobody else can see it.",
];

export function AgentStart() {
  const router = useRouter();
  const id = useId();
  const [directory, setDirectory] = useState<AgentDirectory | null>(null);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  /** Asked for only when the address the name makes is taken. */
  const [address, setAddress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attached = useChatFiles();
  const starting = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getAgentDirectory().then(
      (d) => !cancelled && setDirectory(d),
      (e) => !cancelled && setError(publicErrorMessage(e, "Could not check whether the agent is available.")),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const unavailable = !directory
    ? null
    : !directory.configured
      ? PUBLIC_CONFIGURATION_RESOLUTION
      : !directory.allowance.allowed
        ? "This month's AI allowance is used, so the agent cannot start now. You can still create the store yourself."
        : null;
  const ready = !!directory && !unavailable && !!name.trim() && (!!about.trim() || attached.ready.length > 0) && !attached.uploading && !busy;

  async function start(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || starting.current) return;
    starting.current = true;
    setBusy(true);
    setError(null);
    try {
      const site = await createSite({
        name: name.trim(),
        slug: address === null ? undefined : slugPart(address, 63) || undefined,
        themeId: "studio",
        indexed: true,
        agentDiscovery: true,
        purchasesEnabled: true,
        status: "draft",
      });
      // Not kept: the store exists and its chat opens empty, so nothing is lost but the typing.
      leaveStartMessage(site.id, { text: about.trim(), files: attached.ready });
      router.push(`/dashboard/websites/${site.slug}/design`);
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409 && address === null) setAddress(`${slugPart(name, 60)}-2`);
      setError(publicErrorMessage(e, "The store could not be created."));
      setBusy(false);
      starting.current = false;
    }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader
        title="Build a store with AI"
        description="Describe your business, and the Brand agent builds the store with you in one conversation."
        actions={
          <ButtonLink variant="secondary" href="/dashboard/websites/new">
            Build it yourself
          </ButtonLink>
        }
      />

      <form onSubmit={(e) => void start(e)} className="space-y-5 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div>
          <Label htmlFor={`${id}-name`}>Store name</Label>
          <Input id={`${id}-name`} value={name} maxLength={200} required disabled={busy} onChange={(e) => setName(e.target.value)} />
        </div>
        {address !== null ? (
          <div>
            <Label htmlFor={`${id}-address`}>Store address</Label>
            <Input id={`${id}-address`} value={address} maxLength={63} disabled={busy} onChange={(e) => setAddress(e.target.value)} />
            <p className="mt-1.5 text-xs leading-5 text-muted">Letters, numbers and hyphens. You can connect your own domain later.</p>
          </div>
        ) : null}
        <div>
          <Label htmlFor={`${id}-about`}>Your business</Label>
          <Textarea
            id={`${id}-about`}
            rows={6}
            value={about}
            maxLength={MAX_CHARS}
            required={attached.items.length === 0}
            disabled={busy}
            placeholder="We pour soy candles by hand in small batches. Calm and natural, for people who like a quiet home. Three scents, 24 dollars each, delivered in the US."
            onChange={(e) => setAbout(e.target.value)}
            onPaste={(e) => {
              const files = pastedFiles(e.clipboardData);
              if (files.length === 0) return;
              e.preventDefault();
              void attached.add(files);
            }}
          />
          <p className="mt-1.5 text-xs leading-5 text-muted">
            What you sell, who it is for, how it should feel, and any prices you know. If it is already written down, add the file. The agent asks for the rest.
          </p>
          <AttachedFiles files={attached} disabled={busy} />
          <div className="mt-3">
            <AttachButton files={attached} disabled={busy} />
          </div>
          <FileLimits />
        </div>

        <ol className="list-decimal space-y-1.5 border-t border-border pl-5 pt-4 text-sm leading-6 text-muted">
          {STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>

        {unavailable ? (
          <p role="status" className="text-sm leading-6 text-warning-text">
            {unavailable}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm leading-6 text-error-text">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!ready}>
            {busy ? "Creating your store…" : "Create the store and start"}
          </Button>
          <p className="text-xs leading-5 text-muted">Uses your monthly AI allowance.</p>
        </div>
      </form>
    </div>
  );
}
