"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * "Ask AI" on one property in the inspector (D175). The button shows only while
 * the property is pointed at or focused, so a panel of twenty properties is not
 * a panel of twenty buttons. It opens a small box; what is typed goes to the
 * brand agent as a chat message about this block and this property.
 */

/** Sends a request about the property. Null when the agent cannot be asked: no button is drawn. */
export const AskAiContext = createContext<((property: string, text: string) => void) | null>(null);

const WIDTH = 280;

export function Askable({ property, children, className = "" }: { property: string; children: ReactNode; className?: string }) {
  const ask = useContext(AskAiContext);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (!ask) return <div className={className}>{children}</div>;

  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) button.current?.focus();
  };
  return (
    <div className={`group/ask relative ${className}`}>
      {children}
      <button
        ref={button}
        type="button"
        title={`Ask AI to change: ${property}`}
        aria-label={`Ask AI to change ${property}`}
        aria-expanded={at !== null}
        onClick={() => {
          const r = button.current!.getBoundingClientRect();
          setAt({ top: r.bottom + 4, left: Math.max(8, Math.min(r.right, window.innerWidth - 8) - WIDTH) });
        }}
        className={`absolute -top-0.5 right-0 rounded bg-surface p-0.5 text-brand transition-opacity hover:bg-hover focus-visible:opacity-100 group-focus-within/ask:opacity-100 group-hover/ask:opacity-100 [@media(hover:none)]:opacity-100 ${at ? "opacity-100" : "opacity-0"}`}
      >
        <Sparkles aria-hidden className="h-3.5 w-3.5" />
      </button>
      {at ? (
        <AskBox
          property={property}
          at={at}
          onClose={close}
          onSend={(text) => {
            close(false);
            ask(property, text);
          }}
        />
      ) : null}
    </div>
  );
}

function AskBox({ property, at, onClose, onSend }: { property: string; at: { top: number; left: number }; onClose: (refocus: boolean) => void; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLFormElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    // Fixed to the window, so it would be left behind by the panel scrolling under it.
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) closeRef.current(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("scroll", away, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("scroll", away, true);
    };
  }, []);
  const send = () => {
    if (text.trim()) onSend(text.trim());
  };
  return (
    <form
      ref={box}
      role="dialog"
      aria-label={`Ask AI to change ${property}`}
      // Kept on screen when the property is near the bottom.
      style={{ top: `min(${at.top}px, calc(100dvh - 11rem))`, left: at.left, width: WIDTH }}
      className="fixed z-50 space-y-2 rounded-[var(--radius-card)] border border-border bg-surface-elevated p-2.5 shadow-lg"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose(true);
        }
      }}
    >
      <p className="text-xs font-medium text-foreground">Ask AI: {property}</p>
      <textarea
        autoFocus
        rows={3}
        maxLength={2000}
        value={text}
        aria-label={`What should change about ${property}?`}
        placeholder="Describe the change…"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        className="block max-h-40 w-full resize-none overflow-y-auto rounded-[var(--radius-control)] border border-border bg-surface px-2 py-1.5 text-sm text-foreground outline-none focus:border-brand"
      />
      <div className="flex justify-end">
        <Button type="submit" className="px-2.5 py-1 text-xs" disabled={!text.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}
