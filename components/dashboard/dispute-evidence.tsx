"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { saveEvidence, submitEvidence, uploadEvidenceFile, type DisputeEvidence, type EvidenceFile } from "@/lib/api/disputes";
import { publicErrorMessage } from "@/lib/api/public-copy";
import {
  EVIDENCE, EVIDENCE_FIELDS, evidenceMax, FILE_FIELDS, isFile, type Evidence, type EvidenceField,
} from "@/lib/payments/dispute-evidence";
import { REPLY_BLOCKS } from "@/lib/payments/dispute-state";
import { EVIDENCE_TYPES, limitLabel, MAX_EVIDENCE_BYTES } from "@/lib/upload-limits";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Textarea } from "@/components/ui/field";

/**
 * The reply to a dispute (§20, D165). Filled in from the store's own records the first
 * time, and from the draft in Stripe after that. **The bank takes one reply**, so
 * sending always asks first, and names what is in it.
 */
export function DisputeEvidenceForm(props: { disputeId: string; evidence: DisputeEvidence; mayReply: boolean }) {
  const { evidence: e, mayReply } = props;
  if (!e.block && !e.problem && mayReply) return <ReplyForm {...props} />;

  const replied = (e.block === "waiting" || e.block === "over") && !e.problem;
  if (replied) {
    return (
      <Part title="What was sent">
        {e.drafted ? <Values values={e.saved} files={e.files} /> : <p className="text-sm text-muted">No reply was sent.</p>}
      </Part>
    );
  }
  return (
    <>
      <p className="mb-6 rounded-[var(--radius-card)] border border-border bg-surface p-5 text-sm leading-6 text-foreground">
        {e.block ? (
          REPLY_BLOCKS[e.block]
        ) : e.problem === "stripe_not_connected" ? (
          <>
            Stripe is not connected, so the reply cannot be sent from here. Reply in Stripe, or{" "}
            <Link href="/dashboard/payments" className="underline underline-offset-4">
              connect it again
            </Link>
            .
          </>
        ) : e.problem ? (
          "Stripe is not answering, so nothing can be saved or sent right now. Reload the page to try again."
        ) : (
          "This account is suspended, so the reply cannot be sent from here. You can still reply in Stripe."
        )}
      </p>
      {e.block !== "over" && Object.keys(e.suggested).length > 0 ? (
        <Part title="What your store recorded" about="You can copy this into your reply in Stripe.">
          <Values values={e.suggested} files={{}} />
        </Part>
      ) : null}
    </>
  );
}

function Part({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
      {about ? <p className="mt-1 text-sm leading-6 text-muted">{about}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Values({ values, files }: { values: Evidence; files: DisputeEvidence["files"] }) {
  return (
    <dl className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
      {EVIDENCE_FIELDS.filter((f) => values[f]).map((f) => (
        <div key={f}>
          <dt className="text-sm font-medium text-foreground">{EVIDENCE[f].label}</dt>
          <dd className="mt-1 whitespace-pre-line text-sm text-muted wrap-anywhere">{isFile(f) ? (files[f]?.name ?? "File") : values[f]}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReplyForm({ disputeId, evidence: e }: { disputeId: string; evidence: DisputeEvidence }) {
  const router = useRouter();
  const [values, setValues] = useState<Evidence>(() => (e.drafted ? e.saved : { ...e.saved, ...e.suggested }));
  const [files, setFiles] = useState(e.files);
  const [busy, setBusy] = useState<"save" | "send" | EvidenceField | null>(null);
  const [asking, setAsking] = useState(false);
  const [changed, setChanged] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<{ at: EvidenceField | "form"; text: string } | null>(null);

  useEffect(() => {
    if (!changed) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  const set = (f: EvidenceField, value: string) => {
    setValues((v) => ({ ...v, [f]: value }));
    setChanged(true);
    setNote(null);
  };
  /** Blanks are sent too: one left out would stay as it is in the draft. */
  const everything = () => Object.fromEntries(EVIDENCE_FIELDS.map((f) => [f, values[f]?.trim() ?? ""])) as Evidence;
  const given = EVIDENCE_FIELDS.filter((f) => values[f]?.trim());
  const missing = e.recommended.filter((f) => !values[f]?.trim() && !f.startsWith("uncategorized"));
  const others = EVIDENCE_FIELDS.filter((f) => !e.recommended.includes(f));
  const othersGiven = others.filter((f) => values[f]?.trim()).length;

  async function add(f: EvidenceField, file: File) {
    const used = FILE_FIELDS.reduce((n, x) => n + (x !== f && values[x] ? (files[x]?.sizeBytes ?? 0) : 0), 0);
    if (used + file.size > MAX_EVIDENCE_BYTES) {
      return setError({ at: f, text: `Files can be ${limitLabel(MAX_EVIDENCE_BYTES)} together at most. Use a smaller one, or remove another.` });
    }
    setBusy(f);
    setError(null);
    try {
      const saved: EvidenceFile = await uploadEvidenceFile(disputeId, file);
      setFiles((all) => ({ ...all, [f]: saved }));
      set(f, saved.id);
    } catch (err) {
      setError({ at: f, text: publicErrorMessage(err, "The file could not be added.") });
    } finally {
      setBusy(null);
    }
  }

  async function run(what: "save" | "send") {
    setBusy(what);
    setError(null);
    setNote(null);
    try {
      const { ok } = await (what === "send" ? submitEvidence : saveEvidence)(disputeId, everything());
      if (!ok) throw new Error();
      setChanged(false);
      if (what === "save") setNote("Draft saved. Nothing has been sent to the bank yet.");
      router.refresh();
    } catch (err) {
      setError({ at: "form", text: publicErrorMessage(err, what === "send" ? "We could not confirm that your reply was sent." : "The draft could not be saved.") });
    } finally {
      setAsking(false);
      setBusy(null);
    }
  }

  const field = (f: EvidenceField) => (
    <Field
      key={f}
      field={f}
      value={values[f] ?? ""}
      file={files[f]}
      suggested={e.suggested[f]}
      busy={busy === f}
      locked={busy !== null}
      error={error?.at === f ? error.text : null}
      onChange={(v) => set(f, v)}
      onFile={(file) => add(f, file)}
    />
  );

  return (
    <form
      onSubmit={(ev) => {
        ev.preventDefault();
        setAsking(true);
      }}
    >
      <Part title="Your reply" about={e.whatToShow}>
        {e.pastDue ? <p className="mb-4 text-sm font-medium text-error-text">The deadline has passed, so the bank may not look at a reply.</p> : null}
        <p className="mb-5 text-sm leading-6 text-muted">
          {e.drafted
            ? "This is the draft saved in Stripe."
            : Object.keys(e.suggested).length > 0
              ? "Filled in from your store's records. Check it before you send it."
              : "Your store has no records to fill this in from."}{" "}
          Leave blank what does not apply. Files must be PDF, JPG or PNG, up to {limitLabel(MAX_EVIDENCE_BYTES)} together.
        </p>
        <div className="space-y-5">{e.recommended.map(field)}</div>
        <details className="mt-6 rounded-[var(--radius-card)] border border-border bg-surface p-5" open={othersGiven > 0 || undefined}>
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            Other evidence{othersGiven > 0 ? ` (${othersGiven} filled in)` : ""}
          </summary>
          <div className="mt-5 space-y-5">{others.map(field)}</div>
        </details>
      </Part>

      {error?.at === "form" ? (
        <p role="alert" className="mb-3 text-sm text-error-text">
          {error.text}
        </p>
      ) : null}
      {note ? (
        <p role="status" className="mb-3 text-sm text-success-text">
          {note}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" disabled={busy !== null || given.length === 0}>
          Send to the bank…
        </Button>
        <Button type="button" variant="secondary" disabled={busy !== null || (e.drafted && !changed)} onClick={() => run("save")}>
          {busy === "save" ? "Saving…" : "Save draft"}
        </Button>
      </div>

      <ConfirmDialog
        open={asking}
        danger
        title="Send this reply to the bank?"
        description="You can only do this once. Nothing can be changed or added afterwards. Stripe may charge a fee for replying, which it gives back if you win."
        confirmLabel="Send reply"
        busy={busy === "send"}
        onConfirm={() => run("send")}
        onClose={() => setAsking(false)}
      >
        <p className="mt-3 text-sm text-foreground">Included: {given.map((f) => EVIDENCE[f].label).join(", ")}.</p>
        {missing.length > 0 ? (
          <p className="mt-2 text-sm text-foreground">Left blank, though it can help: {missing.map((f) => EVIDENCE[f].label).join(", ")}.</p>
        ) : null}
      </ConfirmDialog>
    </form>
  );
}

function Field({
  field: f, value, file, suggested, busy, locked, error, onChange, onFile,
}: {
  field: EvidenceField;
  value: string;
  file?: EvidenceFile;
  suggested?: string;
  busy: boolean;
  locked: boolean;
  error: string | null;
  onChange: (value: string) => void;
  onFile: (file: File) => void;
}) {
  const { kind, label, help } = EVIDENCE[f];
  const helpId = help ? `${f}-help` : undefined;
  return (
    <div>
      <Label htmlFor={f}>{label}</Label>
      {kind === "file" ? (
        value ? (
          <p className="flex flex-wrap items-center gap-3 text-sm text-foreground wrap-anywhere">
            {file?.name ?? "File"}
            <Button type="button" variant="secondary" disabled={locked} aria-label={`Remove ${label}`} onClick={() => onChange("")}>
              Remove
            </Button>
          </p>
        ) : busy ? (
          <p className="text-sm text-muted">Adding…</p>
        ) : (
          <Input
            id={f}
            type="file"
            accept={EVIDENCE_TYPES.join(",")}
            aria-describedby={helpId}
            disabled={locked}
            onChange={(ev) => {
              const picked = ev.target.files?.[0];
              ev.target.value = "";
              if (picked) onFile(picked);
            }}
          />
        )
      ) : kind === "long" ? (
        <Textarea
          id={f}
          rows={Math.min(12, Math.max(3, value.split("\n").length + 1))}
          maxLength={evidenceMax(f)}
          value={value}
          aria-describedby={helpId}
          disabled={locked}
          onChange={(ev) => onChange(ev.target.value)}
        />
      ) : (
        <Input id={f} maxLength={evidenceMax(f)} value={value} aria-describedby={helpId} disabled={locked} onChange={(ev) => onChange(ev.target.value)} />
      )}
      {help ? (
        <p id={helpId} className="mt-1.5 text-sm text-muted">
          {help}
        </p>
      ) : null}
      {suggested && !value.trim() ? (
        <button type="button" className="mt-1.5 cursor-pointer text-sm underline underline-offset-4" disabled={locked} onClick={() => onChange(suggested)}>
          Use what your store recorded
        </button>
      ) : null}
      <FieldError>{error}</FieldError>
    </div>
  );
}
