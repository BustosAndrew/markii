"use client";

import { useState, type ReactNode } from "react";
import { Bot, ShoppingBag } from "lucide-react";
import { THEMES, type ThemeTokens } from "@markii/renderer/themes";
import { cn } from "@/lib/utils";
import { Lamp, type LampFinish } from "./lamp";

type Variant = { option: string; color?: string; displayPrice: string; excerpt: string };

const choice = "flex min-h-10 items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-2 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm sm:px-3";

export function ProductPreview({
  name, variants, photo, optionGroup = "Choose a finish",
}: {
  name: string;
  variants: Variant[];
  photo?: ReactNode;
  optionGroup?: string;
}) {
  const [agent, setAgent] = useState(false);
  const [variant, setVariant] = useState(variants[0]);
  const image = photo ?? <Lamp finish={variant.option as LampFinish} />;
  return (
    <figure className="min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-md">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 p-3">
        <span className="pl-1 text-xs font-medium text-foreground/70">Example product</span>
        <div className="flex rounded-[var(--radius-control)] bg-hover p-1" role="group" aria-label="View product as">
          <button type="button" className={choice} aria-pressed={!agent} onClick={() => setAgent(false)}>
            <ShoppingBag size={16} /> Shopper
          </button>
          <button type="button" className={choice} aria-pressed={agent} onClick={() => setAgent(true)}>
            <Bot size={16} /> AI agent
          </button>
        </div>
      </figcaption>
      <div className="grid items-center bg-foreground">
        <div className={cn("col-start-1 row-start-1 min-w-0 self-stretch", agent && "invisible")}>
          {image}
        </div>
        <div className={cn("col-start-1 row-start-1 min-w-0 p-3 text-sm text-white lg:p-6", !agent && "invisible")}>
          <p className="mb-2 font-medium">Variant data · JSON-LD excerpt</p>
          <pre className="font-mono text-xs leading-4.5 break-words whitespace-pre-wrap text-white/85 lg:leading-5">{variant.excerpt}</pre>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 sm:p-5">
        <div aria-live="polite" aria-atomic="true">
          <p className="text-lg font-semibold tracking-tight">{name}</p>
          <p className="mt-1 text-sm text-foreground/75">{variant.displayPrice} · {variant.option}</p>
        </div>
        <div role="group" aria-label={optionGroup} className="flex">
          {variants.map((v) => (
            <button
              key={v.option}
              type="button"
              aria-label={v.option}
              title={v.option}
              aria-pressed={v === variant}
              className={cn(
                "group grid min-h-11 min-w-11 place-items-center rounded-full px-2 text-sm font-medium",
                v.color ? "" : "text-foreground/70 hover:text-foreground aria-pressed:bg-hover aria-pressed:text-foreground",
              )}
              onClick={() => setVariant(v)}
            >
              {v.color ? (
                <span
                  className="size-6 rounded-full outline-offset-3 group-hover:outline group-hover:outline-border group-aria-pressed:outline-2 group-aria-pressed:outline-foreground"
                  style={{ backgroundColor: v.color }}
                />
              ) : v.option}
            </button>
          ))}
        </div>
      </div>
    </figure>
  );
}

export function ThemePreview({ store, name, price, option, photo }: {
  store: string;
  name: string;
  price: string;
  option: string;
  photo: ReactNode;
}) {
  const [theme, setTheme] = useState<ThemeTokens>(THEMES.studio);
  const split = theme.layout.productPage === "split";
  return (
    <figure className="min-w-0 self-start">
      <figcaption className="mb-3 text-sm font-medium">Try a theme on this example store</figcaption>
      <div role="group" aria-label="Store theme" className="mb-4 grid grid-cols-4 rounded-[var(--radius-control)] bg-hover p-1">
        {Object.values(THEMES).map((t) => (
          <button type="button" key={t.id} className={choice} aria-pressed={theme.id === t.id} onClick={() => setTheme(t)}>
            {t.label}
          </button>
        ))}
      </div>
      <div
        className="flex flex-col overflow-hidden rounded-[var(--radius-card)] border shadow-md"
        style={{ background: theme.background, color: theme.foreground, borderColor: theme.border }}
      >
        <div
          className={cn("px-5 py-4 text-2xl font-semibold tracking-tight", theme.layout.header === "stacked" && "text-center")}
          style={{ fontFamily: theme.fontDisplay }}
        >
          {store}
        </div>
        <div className={cn("grid items-center", split && "grid-cols-[55%_1fr] gap-3 px-4 pb-5")}>
          <div style={{ borderRadius: theme.radius }} className={cn("overflow-hidden", split && "aspect-[5/6]")}>
            {photo}
          </div>
          <div className={cn("py-4", !split && "flex flex-wrap items-baseline justify-between gap-1 px-5")}>
            <p className="text-xl font-medium" style={{ fontFamily: theme.fontDisplay }}>{name}</p>
            <p className="text-sm">{price} · {option}</p>
          </div>
        </div>
      </div>
    </figure>
  );
}
