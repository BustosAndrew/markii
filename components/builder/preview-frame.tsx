"use client";

import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { Monitor, MousePointer2, Eye, Smartphone, Tablet, TabletSmartphone } from "lucide-react";
import { BREAKPOINT_MIN_WIDTH, type Breakpoint } from "@markii/renderer/types";
import { BREAKPOINT_ORDER } from "./tree";

/**
 * The live preview as a phone, a tablet and a computer show it.
 *
 * The preview follows the breakpoint being edited (M7), at that breakpoint's
 * **narrowest** width: styles are mobile-first, so a size shows every rule
 * from the sizes below it and none from above, and an edit for every screen is
 * never hidden by a desktop override the merchant cannot see.
 *
 * **The page always gets the full width of its device**, and the whole frame is
 * then drawn smaller to fit. Narrowing it to the space between the side panels
 * would show the phone layout under the name "Desktop", and leaving it wide cut
 * the right of the page off.
 */
export const DEVICE: Record<Breakpoint, { name: string; width: number; icon: typeof Monitor }> = {
  base: { name: "Phone", width: 390, icon: Smartphone },
  sm: { name: "Large phone", width: BREAKPOINT_MIN_WIDTH.sm, icon: TabletSmartphone },
  md: { name: "Tablet", width: BREAKPOINT_MIN_WIDTH.md, icon: Tablet },
  lg: { name: "Desktop", width: BREAKPOINT_MIN_WIDTH.lg, icon: Monitor },
};

/** Both sides of the frame's border. It is drawn outside the page (`box-content`): inside, a tablet's 768 px became 766 and showed the phone layout. */
const BORDER = 2;

/** How wide the page is told it is, and how much smaller it is drawn. A computer's window takes any room there is. */
export function fitFrame(breakpoint: Breakpoint, room: number): { width: number; scale: number } {
  const device = DEVICE[breakpoint].width;
  const width = breakpoint === "lg" ? Math.max(device, room) : device;
  return { width, scale: room > 0 ? Math.min(1, room / width) : 1 };
}

export function DeviceSwitcher({ value, onChange }: { value: Breakpoint; onChange: (next: Breakpoint) => void }) {
  return (
    <div
      className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border p-0.5"
      role="group"
      aria-label="Screen size: what the preview shows and which styles you edit"
    >
      {BREAKPOINT_ORDER.map((bp) => {
        const { name, width, icon: Icon } = DEVICE[bp];
        const applies = bp === "base" ? "every screen size" : `screens ${width} px wide and up`;
        return (
          <button
            key={bp}
            type="button"
            title={`${name} preview. Style changes you make here apply to ${applies}.`}
            aria-pressed={value === bp}
            onClick={() => onChange(bp)}
            className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${value === bp ? "bg-brand/10 font-medium text-foreground" : "text-muted hover:bg-hover"}`}
          >
            <Icon aria-hidden className="h-4 w-4" />
            {name}
          </button>
        );
      })}
    </div>
  );
}

export function PreviewFrame({
  ref,
  src,
  title,
  breakpoint,
  onLoad,
  onScale,
  tools,
}: {
  ref: Ref<HTMLIFrameElement>;
  src: string;
  title: string;
  breakpoint: Breakpoint;
  onLoad: () => void;
  /** How much smaller the page is drawn. What the preview draws over the page is sized by it. */
  onScale?: (scale: number) => void;
  /** Beside the caption, over the page. */
  tools?: ReactNode;
}) {
  const [room, setRoom] = useState({ width: 0, height: 0 });
  /** Watches the space itself: a side panel hidden or a window resized changes it with no render here. */
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const read = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watcher = new ResizeObserver(read);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, []);

  const { width, scale } = fitFrame(breakpoint, room.width - BORDER);
  useEffect(() => onScale?.(scale), [scale, onScale]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tools}
        <p className="flex-1 text-right text-xs text-muted">
          {DEVICE[breakpoint].name}, {Math.round(width)} px wide{scale < 1 ? `, shown at ${Math.floor(scale * 100)}%` : ""}
        </p>
      </div>
      <div ref={measure} className="relative min-h-0 flex-1 overflow-hidden">
        <iframe
          ref={ref}
          title={title}
          src={src}
          onLoad={onLoad}
          // Its own origin; allow-same-origin gives it *that* origin, never the dashboard's.
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          className="absolute top-0 box-content origin-top-left rounded border border-border bg-white shadow-[var(--shadow-sm)]"
          style={{
            width,
            height: room.height ? room.height / scale - BORDER : "100%",
            left: Math.max(0, (room.width - (width + BORDER) * scale) / 2),
            transform: scale < 1 ? `scale(${scale})` : undefined,
          }}
        />
      </div>
    </div>
  );
}

/**
 * What a click in the preview does (D175). Editing, it selects, so a link does
 * not lead away from the page being worked on. Browsing, the page behaves as it
 * does for a shopper.
 */
export type PreviewMode = "edit" | "browse";

export function PreviewModeSwitcher({ value, canEdit, onChange }: { value: PreviewMode; canEdit: boolean; onChange: (next: PreviewMode) => void }) {
  const modes = [
    {
      id: "edit" as const,
      name: canEdit ? "Edit" : "Inspect",
      icon: MousePointer2,
      title: canEdit
        ? "Click an element to select it, drag it to move it, double-click a heading or button to change its words."
        : "Click an element to see its properties.",
    },
    { id: "browse" as const, name: "Browse", icon: Eye, title: "Use the page as a shopper does: links and buttons work." },
  ];
  return (
    <div className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface p-0.5" role="group" aria-label="What a click in the preview does">
      {modes.map(({ id, name, icon: Icon, title }) => (
        <button
          key={id}
          type="button"
          title={title}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${value === id ? "bg-brand/10 font-medium text-foreground" : "text-muted hover:bg-hover"}`}
        >
          <Icon aria-hidden className="h-3.5 w-3.5" />
          {name}
        </button>
      ))}
    </div>
  );
}

/** A point in this window as the page in the frame counts it, before the frame was drawn smaller. */
export function toFramePoint(frame: HTMLIFrameElement, clientX: number, clientY: number): { x: number; y: number } {
  const r = frame.getBoundingClientRect();
  const scale = frame.offsetWidth ? r.width / frame.offsetWidth : 1;
  return { x: (clientX - r.left) / scale - frame.clientLeft, y: (clientY - r.top) / scale - frame.clientTop };
}

/**
 * Drag something from the editor onto the page in the preview.
 *
 * Followed with pointer events here, not the browser's own drag and drop:
 * browsers do not deliver that to a frame of another origin on the same page.
 * A press that never moves is still a click.
 */
export function followDrag(
  e: ReactPointerEvent<HTMLElement>,
  on: { start: () => boolean; move: (x: number, y: number) => void; drop: (x: number, y: number) => void; cancel: () => void },
) {
  // A finger scrolls the list it is on; tapping still adds.
  if (e.button !== 0 || e.pointerType === "touch") return;
  const el = e.currentTarget;
  const from = { x: e.clientX, y: e.clientY };
  let dragging = false;
  const move = (m: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(m.clientX - from.x) + Math.abs(m.clientY - from.y) < 6) return;
      if (!on.start()) return end();
      dragging = true;
      el.setPointerCapture?.(m.pointerId);
    }
    on.move(m.clientX, m.clientY);
  };
  const up = (m: PointerEvent) => {
    if (dragging) {
      // The click that follows would add the block a second time.
      const eat = (c: Event) => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", eat, true), 60);
      on.drop(m.clientX, m.clientY);
    }
    end();
  };
  const cancel = () => {
    if (dragging) on.cancel();
    end();
  };
  const key = (k: KeyboardEvent) => {
    if (k.key !== "Escape" || !dragging) return;
    k.stopPropagation();
    cancel();
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}
