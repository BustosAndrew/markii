"use client";

import type { FileUIPart } from "ai";
import { FileText, Paperclip, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { addAgentDocument } from "@/lib/api/agents";
import { uploadProductImage } from "@/lib/api/uploads";
import { publicErrorMessage } from "@/lib/api/public-copy";
import {
  CHAT_DOCUMENT_TYPES,
  CHAT_FILES_TEXT,
  MAX_CHAT_DOCUMENTS,
  MAX_CHAT_DOCUMENT_BYTES,
  MAX_CHAT_PICTURES,
  PHOTO_EXTENSIONS,
  limitLabel,
} from "@/lib/upload-limits";

/**
 * Pictures (D171) and documents (D176) attached to the message being written.
 * Each is uploaded the moment it is chosen, so Send never waits and a refused
 * file says so at once.
 */

type Attachment = { id: number; picture: boolean; part: FileUIPart | null; name: string; detail: string | null };

/** Any picture, one of a kind that is refused included, so that it is told what pictures are taken. */
const isPicture = (file: { type: string }) => file.type.startsWith("image/");
const extensionOf = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
const DOCUMENT_TYPES = new Set(Object.values(CHAT_DOCUMENT_TYPES).map((t) => t.mediaType));
/** Whether a file part of a message is a document rather than a picture. */
export const isDocumentPart = (part: FileUIPart) => DOCUMENT_TYPES.has(part.mediaType);

async function upload(file: File, name: string): Promise<Pick<Attachment, "part" | "detail">> {
  if (isPicture(file)) {
    const { url } = await uploadProductImage(file);
    return { part: { type: "file", mediaType: file.type, url, filename: name }, detail: null };
  }
  const doc = await addAgentDocument(file);
  return {
    part: { type: "file", mediaType: doc.mediaType, url: doc.url, filename: name },
    detail: doc.hasText ? [doc.label, doc.size].filter(Boolean).join(", ") : `No text, so the agent looks at its ${doc.size}.`,
  };
}

export function useChatFiles() {
  const [items, setItems] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const nextId = useRef(0);
  /** Two pastes in one tick both read the same render's list, so the counts are kept apart from it. */
  const count = useRef({ pictures: 0, documents: 0 });

  const remove = useCallback((id: number) => {
    setItems((now) => {
      const next = now.filter((i) => i.id !== id);
      const pictures = next.filter((i) => i.picture).length;
      count.current = { pictures, documents: next.length - pictures };
      return next;
    });
  }, []);

  const add = useCallback(async (files: File[]) => {
    setProblem(null);
    const pictures = files.filter(isPicture);
    const documents = files.filter((f) => !isPicture(f));
    const room = { pictures: MAX_CHAT_PICTURES - count.current.pictures, documents: MAX_CHAT_DOCUMENTS - count.current.documents };
    const over = [
      pictures.length > room.pictures && `${MAX_CHAT_PICTURES} pictures`,
      documents.length > room.documents && `${MAX_CHAT_DOCUMENTS} documents`,
    ].filter(Boolean);
    if (over.length) setProblem(`A message can carry ${over.join(" and ")}. Send the rest in the next one.`);
    const taken = [...pictures.slice(0, Math.max(0, room.pictures)), ...documents.slice(0, Math.max(0, room.documents))];
    await Promise.all(
      taken.map(async (file) => {
        const id = nextId.current++;
        const picture = isPicture(file);
        const name = file.name.slice(-200) || (picture ? "picture" : "document");
        // Said before sending it: a large file takes a while to be refused.
        if (!picture && file.size > MAX_CHAT_DOCUMENT_BYTES) return setProblem(`${name}: A document can be up to ${limitLabel(MAX_CHAT_DOCUMENT_BYTES)}.`);
        count.current[picture ? "pictures" : "documents"] += 1;
        setItems((now) => [...now, { id, picture, part: null, name, detail: null }]);
        try {
          const done = await upload(file, name);
          setItems((now) => now.map((i) => (i.id === id ? { ...i, ...done } : i)));
        } catch (e) {
          remove(id);
          setProblem(`${name}: ${publicErrorMessage(e, "It could not be uploaded.")}`);
        }
      }),
    );
  }, [remove]);

  const clear = useCallback(() => {
    count.current = { pictures: 0, documents: 0 };
    setItems([]);
    setProblem(null);
  }, []);

  return {
    items,
    problem,
    uploading: items.some((i) => !i.part),
    ready: items.flatMap((i) => (i.part ? [i.part] : [])),
    add,
    remove,
    clear,
  };
}

/** The files on a clipboard an agent can take, as when a screenshot is pasted. */
export function pastedFiles(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter((f) => f.type in PHOTO_EXTENSIONS || extensionOf(f.name) in CHAT_DOCUMENT_TYPES);
}

export function Thumbnail({ url, name }: { url: string; name: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a merchant's own upload, shown small
    <img src={url} alt={name} className="size-14 rounded-[var(--radius-control)] border border-border object-cover" />
  );
}

/** A document by its name. It has no link: the file is not kept to be downloaded again. */
export function DocumentChip({ name, detail }: { name: string; detail?: string | null }) {
  return (
    <span className="flex min-h-14 max-w-64 items-center gap-2 rounded-[var(--radius-control)] border border-border bg-surface-elevated px-2.5 py-1.5">
      <FileText className="size-4 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-xs font-medium leading-5 text-foreground" title={name}>
          {name}
        </span>
        {detail ? <span className="block text-xs leading-4 text-muted">{detail}</span> : null}
      </span>
    </span>
  );
}

/** What is attached so far, with a way to take each one off. */
export function AttachedFiles({ files, disabled }: { files: ReturnType<typeof useChatFiles>; disabled: boolean }) {
  return (
    <>
      {files.items.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label="Attached files">
          {files.items.map((item) => (
            <li key={item.id} className="relative">
              {!item.picture ? (
                <span role={item.part ? undefined : "status"}>
                  <DocumentChip name={item.name} detail={item.part ? item.detail : "Reading…"} />
                </span>
              ) : item.part ? (
                <Thumbnail url={item.part.url} name={item.name} />
              ) : (
                <span
                  role="status"
                  className="flex size-14 items-center justify-center rounded-[var(--radius-control)] border border-border bg-surface-elevated text-[0.625rem] text-muted"
                >
                  Uploading…
                </span>
              )}
              <button
                type="button"
                aria-label={`Remove ${item.name}`}
                disabled={disabled}
                onClick={() => files.remove(item.id)}
                className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full border border-border bg-surface text-foreground hover:bg-surface-elevated"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {files.problem ? (
        <p role="alert" className="mt-2 text-xs leading-5 text-error-text">
          {files.problem}
        </p>
      ) : null}
    </>
  );
}

/** Both the type and the ending: some computers know a file by one and not the other. */
const ACCEPT = [...Object.keys(PHOTO_EXTENSIONS), ...Object.entries(CHAT_DOCUMENT_TYPES).flatMap(([ext, t]) => [`.${ext}`, t.mediaType])].join(",");

export function AttachButton({ files, disabled }: { files: ReturnType<typeof useChatFiles>; disabled: boolean }) {
  const off = disabled || files.items.length >= MAX_CHAT_PICTURES + MAX_CHAT_DOCUMENTS;
  return (
    <label
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border px-3 py-1.5 text-sm font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${
        off ? "cursor-not-allowed text-muted opacity-60" : "cursor-pointer text-foreground hover:bg-surface-elevated"
      }`}
    >
      <Paperclip className="size-4" aria-hidden />
      Add files
      <input
        type="file"
        multiple
        accept={ACCEPT}
        className="sr-only"
        disabled={off}
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = "";
          void files.add(chosen);
        }}
      />
    </label>
  );
}

export function FileLimits() {
  return <p className="mt-2 text-xs leading-5 text-muted">{CHAT_FILES_TEXT}</p>;
}
