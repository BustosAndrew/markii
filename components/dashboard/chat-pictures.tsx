"use client";

import type { FileUIPart } from "ai";
import { ImagePlus, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { uploadProductImage } from "@/lib/api/uploads";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { CHAT_PICTURES_TEXT, MAX_CHAT_PICTURES, PHOTO_EXTENSIONS } from "@/lib/upload-limits";

/**
 * Pictures attached to the message being written (D171). Each is uploaded the
 * moment it is chosen, so Send never waits and a refused file says so at once.
 */

type Attachment = { id: number; part: FileUIPart | null; name: string };

export function useChatPictures() {
  const [items, setItems] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const nextId = useRef(0);
  /** Two pastes in one tick both read the same render's list, so the count is kept apart from it. */
  const count = useRef(0);

  const remove = useCallback((id: number) => {
    setItems((now) => {
      const next = now.filter((i) => i.id !== id);
      count.current = next.length;
      return next;
    });
  }, []);

  const add = useCallback(async (files: File[]) => {
    setProblem(null);
    const room = MAX_CHAT_PICTURES - count.current;
    if (files.length > room) setProblem(`A message can carry ${MAX_CHAT_PICTURES} pictures. Send the rest in the next one.`);
    await Promise.all(
      files.slice(0, Math.max(0, room)).map(async (file) => {
        const id = nextId.current++;
        const name = file.name.slice(0, 200) || "picture";
        count.current += 1;
        setItems((now) => [...now, { id, part: null, name }]);
        try {
          const { url } = await uploadProductImage(file);
          setItems((now) => now.map((i) => (i.id === id ? { ...i, part: { type: "file", mediaType: file.type, url, filename: name } } : i)));
        } catch (e) {
          remove(id);
          setProblem(`${name}: ${publicErrorMessage(e, "It could not be uploaded.")}`);
        }
      }),
    );
  }, [remove]);

  const clear = useCallback(() => {
    count.current = 0;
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

/** The pictures on a clipboard, as when a screenshot is pasted. */
export function pastedPictures(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter((f) => f.type in PHOTO_EXTENSIONS);
}

export function Thumbnail({ url, name }: { url: string; name: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a merchant's own upload, shown small
    <img src={url} alt={name} className="size-14 rounded-[var(--radius-control)] border border-border object-cover" />
  );
}

/** What is attached so far, with a way to take each one off. */
export function AttachedPictures({ pictures, disabled }: { pictures: ReturnType<typeof useChatPictures>; disabled: boolean }) {
  return (
    <>
      {pictures.items.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label="Attached pictures">
          {pictures.items.map((item) => (
            <li key={item.id} className="relative">
              {item.part ? (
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
                onClick={() => pictures.remove(item.id)}
                className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full border border-border bg-surface text-foreground hover:bg-surface-elevated"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {pictures.problem ? (
        <p role="alert" className="mt-2 text-xs leading-5 text-error-text">
          {pictures.problem}
        </p>
      ) : null}
    </>
  );
}

export function AttachButton({ pictures, disabled }: { pictures: ReturnType<typeof useChatPictures>; disabled: boolean }) {
  const off = disabled || pictures.items.length >= MAX_CHAT_PICTURES;
  return (
    <label
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border px-3 py-1.5 text-sm font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${
        off ? "cursor-not-allowed text-muted opacity-60" : "cursor-pointer text-foreground hover:bg-surface-elevated"
      }`}
    >
      <ImagePlus className="size-4" aria-hidden />
      Add pictures
      <input
        type="file"
        multiple
        accept={Object.keys(PHOTO_EXTENSIONS).join(",")}
        className="sr-only"
        disabled={off}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void pictures.add(files);
        }}
      />
    </label>
  );
}

export function PictureLimits() {
  return <p className="mt-2 text-xs leading-5 text-muted">{CHAT_PICTURES_TEXT}</p>;
}
