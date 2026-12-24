"use client";

import { useId, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { chooseTheme, THEME_EVENT, type Theme, type ThemeChoice } from "@/lib/theme";
import { cn } from "@/lib/utils";

function subscribe(onChange: () => void) {
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

/** What is showing now — for the few things CSS cannot reach, such as Stripe's frames. */
export function useTheme(): Theme {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"),
    () => "light",
  );
}

function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.themeChoice as ThemeChoice | undefined) ?? "auto",
    () => "auto",
  );
}

/**
 * `chosen` reads `<html>` rather than the radio's own state: a server-rendered radio says
 * Auto until React loads, which would show the wrong choice on every page load.
 */
const options = [
  {
    value: "light",
    label: "Light",
    icon: Sun,
    chosen: "[[data-theme-choice=light]_&]:bg-raised [[data-theme-choice=light]_&]:text-foreground [[data-theme-choice=light]_&]:shadow-sm",
  },
  {
    value: "dark",
    label: "Dark",
    icon: Moon,
    chosen: "[[data-theme-choice=dark]_&]:bg-raised [[data-theme-choice=dark]_&]:text-foreground [[data-theme-choice=dark]_&]:shadow-sm",
  },
  {
    value: "auto",
    label: "Auto",
    icon: Monitor,
    chosen: "[[data-theme-choice=auto]_&]:bg-raised [[data-theme-choice=auto]_&]:text-foreground [[data-theme-choice=auto]_&]:shadow-sm",
  },
] as const;

/** Light, dark or auto. Icons alone by default; `labels` spells them out where there is room. */
export function ThemeSwitch({ labels = false, className }: { labels?: boolean; className?: string }) {
  const name = useId();
  const choice = useThemeChoice();
  return (
    <fieldset
      className={cn(
        "inline-flex shrink-0 rounded-[var(--radius-control)] bg-hover p-0.5",
        className,
      )}
    >
      <legend className="sr-only">Color theme</legend>
      {options.map(({ value, label, icon: Icon, chosen }) => (
        <label
          key={value}
          title={value === "auto" ? "Auto: match this device" : label}
          className={cn(
            "relative flex min-h-8 min-w-9 flex-1 items-center justify-center gap-2 rounded-[10px] px-2 text-sm font-medium text-foreground/75 transition-colors hover:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-brand max-lg:min-h-10",
            chosen,
          )}
        >
          <input
            type="radio"
            name={name}
            value={value}
            checked={choice === value}
            onChange={() => chooseTheme(value)}
            className="absolute inset-0 appearance-none opacity-0"
          />
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className={labels ? undefined : "sr-only"}>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}
