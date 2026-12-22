"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import { MessageSquareText, MousePointer2, PanelsTopLeft, ShoppingBag } from "lucide-react";
import { THEMES } from "@markii/renderer/themes";
import ceramics from "./ceramics.webp";
import cooking from "./cooking.webp";
import landscape from "./landscape.webp";
import { Lamp } from "./lamp";

const miloExamples = [
  {
    label: "By hand",
    theme: THEMES.bloom,
    store: "Milo Studio",
    prompt: "Place a product photo beside your headline, then adjust the colors and spacing. No AI required.",
    description: "An Olive lamp beside the headline “A softer light.”",
  },
  {
    label: "AI + template",
    theme: THEMES.studio,
    store: "Milo Studio",
    prompt: "“Adapt the Studio template for my lighting shop. Lead with the Cherry lamp and a big serif headline.”",
    description: "A wide Cherry lamp photograph below the headline “Light for late nights.”",
  },
  {
    label: "AI from scratch",
    theme: THEMES.noir,
    store: "Milo Studio",
    prompt: "“Build a homepage for my lamp collection. Use a dark background and show all three finishes side by side.”",
    description: "A dark gallery with Cherry, Olive and Ink lamps in three columns.",
  },
];

const shopExamples = [
  {
    label: "By hand",
    theme: THEMES.bloom,
    store: "Field Clay",
    prompt: "Place a product photo beside your headline, then adjust the colors and spacing. No AI required.",
    description: "Handmade bowls beside the headline “Bowls for everyday tables.”",
  },
  {
    label: "AI + template",
    theme: THEMES.studio,
    store: "Harbor Prints",
    prompt: "“Adapt the Studio template for my print shop. Lead with the lake photograph and a big serif headline.”",
    description: "A wide lake photograph below the headline “Prints from the water.”",
  },
  {
    label: "AI from scratch",
    theme: THEMES.noir,
    store: "Weeknight Kitchen",
    prompt: "“Build a homepage for my cooking membership. Use a dark background and lead with the class photo.”",
    description: "A dark homepage with a cooking class photo under the headline “Cook with us this month.”",
  },
];

function Photo({ src, alt }: { src: typeof ceramics; alt: string }) {
  return (
    <Image
      src={src}
      width={1080}
      height={720}
      unoptimized
      alt={alt}
      className="block h-full w-full object-cover"
    />
  );
}

export function BuilderExample({ variant = "milo" }: { variant?: "milo" | "shops" }) {
  const examples = variant === "shops" ? shopExamples : miloExamples;
  const [index, setIndex] = useState(0);
  const example = examples[index];
  const { theme, prompt, description, store } = example;
  const Icon = index === 0 ? PanelsTopLeft : MessageSquareText;
  let preview: ReactNode;
  if (variant === "shops") {
    preview = (
      <>
        <div className={`absolute inset-0 grid grid-cols-2 items-center gap-[5%] p-[5%] motion-safe:transition-opacity motion-safe:duration-300 ${index === 0 ? "opacity-100" : "opacity-0"}`}>
          <p className="text-[10cqw] leading-none tracking-tight">Bowls for everyday tables.</p>
          <div className="relative aspect-square outline-2 outline-offset-4 outline-brand">
            <Photo src={ceramics} alt="" />
            <MousePointer2 size={28} className="absolute right-1/5 -bottom-3 fill-foreground text-white" />
          </div>
        </div>
        <div className={`absolute inset-0 flex flex-col motion-safe:transition-opacity motion-safe:duration-300 ${index === 1 ? "opacity-100" : "opacity-0"}`}>
          <p className="py-[4%] text-center text-[8cqw] leading-none tracking-tight">Prints from the water.</p>
          <div className="min-h-0 flex-1"><Photo src={landscape} alt="" /></div>
        </div>
        <div className={`absolute inset-0 flex flex-col motion-safe:transition-opacity motion-safe:duration-300 ${index === 2 ? "opacity-100" : "opacity-0"}`}>
          <p className="px-[5%] py-[4%] text-[6cqw] leading-none font-medium tracking-tight">Cook with us this month.</p>
          <div className="min-h-0 flex-1"><Photo src={cooking} alt="" /></div>
        </div>
      </>
    );
  } else {
    preview = (
      <>
        <div className={`absolute inset-0 grid grid-cols-2 items-center gap-[5%] p-[5%] motion-safe:transition-opacity motion-safe:duration-300 ${index === 0 ? "opacity-100" : "opacity-0"}`}>
          <p className="text-[10cqw] leading-none tracking-tight">A softer light.</p>
          <div className="relative aspect-square outline-2 outline-offset-4 outline-brand">
            <Lamp finish="Olive" thumbnail />
            <MousePointer2 size={28} className="absolute right-1/5 -bottom-3 fill-foreground text-white" />
          </div>
        </div>
        <div className={`absolute inset-0 flex flex-col motion-safe:transition-opacity motion-safe:duration-300 ${index === 1 ? "opacity-100" : "opacity-0"}`}>
          <p className="py-[4%] text-center text-[8cqw] leading-none tracking-tight">Light for late nights.</p>
          <div className="min-h-0 flex-1"><Lamp finish="Cherry" thumbnail /></div>
        </div>
        <div className={`absolute inset-0 px-[5%] motion-safe:transition-opacity motion-safe:duration-300 ${index === 2 ? "opacity-100" : "opacity-0"}`}>
          <p className="py-[4%] text-[6cqw] leading-none font-medium tracking-tight">The Milo collection</p>
          <div className="grid grid-cols-3 gap-[3%]">
            {(["Cherry", "Olive", "Ink"] as const).map((finish) => (
              <div key={finish}>
                <div className="aspect-[4/5]"><Lamp finish={finish} thumbnail /></div>
                <p className="mt-[5%] text-[3.2cqw]">{finish}</p>
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <figure className="min-w-0">
      <figcaption className="mb-3 text-sm font-medium">
        {variant === "shops" ? "Compare example store designs" : "Compare example designs for Milo Studio"}
      </figcaption>
      <div role="group" aria-label="Example starting point" className="grid grid-cols-[0.8fr_1fr_1.2fr] rounded-[var(--radius-control)] bg-hover p-1">
        {examples.map(({ label }, i) => (
          <button
            key={label}
            type="button"
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
            className="min-h-11 rounded-[var(--radius-control)] px-1 text-xs font-medium text-foreground/75 hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm sm:text-sm"
          >
            {label}
          </button>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="true" className="my-4 flex gap-3 text-sm leading-6">
        <Icon size={18} className="mt-1 shrink-0 text-brand" />
        <p>{prompt}<span className="sr-only"> Draft: {description}</span></p>
      </div>
      <div
        aria-hidden="true"
        className="@container overflow-hidden rounded-[var(--radius-card)] border border-border shadow-md motion-safe:transition-colors motion-safe:duration-300"
        style={{ backgroundColor: theme.background, color: theme.foreground, fontFamily: theme.fontDisplay }}
      >
        <div className="flex items-center justify-between border-b border-current/15 px-[5%] py-[3%]">
          <span className="text-[5cqw] font-semibold">{store}</span>
          <ShoppingBag size={17} />
        </div>
        <div className="relative aspect-[5/3]">
          {preview}
        </div>
      </div>
    </figure>
  );
}
