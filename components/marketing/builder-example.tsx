"use client";

import { useState } from "react";
import Image from "next/image";
import { MessageSquareText, MousePointer2, PanelsTopLeft, ShoppingBag } from "lucide-react";
import { THEMES } from "@markii/renderer/themes";
import ceramics from "./ceramics.webp";
import cooking from "./cooking.webp";
import landscape from "./landscape.webp";

const examples = [
  {
    label: "By hand",
    theme: THEMES.bloom,
    store: "Field Clay",
    headline: "Bowls for everyday tables.",
    photo: ceramics,
    prompt: "Place a product photo beside your headline, then adjust the colors and spacing. No AI required.",
    description: "Handmade bowls beside the headline “Bowls for everyday tables.”",
  },
  {
    label: "AI + template",
    theme: THEMES.studio,
    store: "Harbor Prints",
    headline: "Prints from the water.",
    photo: landscape,
    prompt: "“Adapt the Studio template for my print shop. Lead with the lake photograph and a big serif headline.”",
    description: "A wide lake photograph below the headline “Prints from the water.”",
  },
  {
    label: "AI from scratch",
    theme: THEMES.noir,
    store: "Weeknight Kitchen",
    headline: "Cook with us this month.",
    photo: cooking,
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

const [split, wide, dark] = examples;

export function BuilderExample() {
  const [index, setIndex] = useState(0);
  const { theme, prompt, description, store } = examples[index];
  const Icon = index === 0 ? PanelsTopLeft : MessageSquareText;
  return (
    <figure className="min-w-0">
      <figcaption className="mb-3 text-sm font-medium">
        Compare example store designs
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
          <div className={`absolute inset-0 grid grid-cols-2 items-center gap-[5%] p-[5%] motion-safe:transition-opacity motion-safe:duration-300 ${index === 0 ? "opacity-100" : "opacity-0"}`}>
            <p className="text-[10cqw] leading-none tracking-tight">{split.headline}</p>
            <div className="relative aspect-square outline-2 outline-offset-4 outline-brand">
              <Photo src={split.photo} alt="" />
              <MousePointer2 size={28} className="absolute right-1/5 -bottom-3 fill-foreground text-white" />
            </div>
          </div>
          <div className={`absolute inset-0 flex flex-col motion-safe:transition-opacity motion-safe:duration-300 ${index === 1 ? "opacity-100" : "opacity-0"}`}>
            <p className="py-[4%] text-center text-[8cqw] leading-none tracking-tight">{wide.headline}</p>
            <div className="min-h-0 flex-1"><Photo src={wide.photo} alt="" /></div>
          </div>
          <div className={`absolute inset-0 flex flex-col motion-safe:transition-opacity motion-safe:duration-300 ${index === 2 ? "opacity-100" : "opacity-0"}`}>
            <p className="px-[5%] py-[4%] text-[6cqw] leading-none font-medium tracking-tight">{dark.headline}</p>
            <div className="min-h-0 flex-1"><Photo src={dark.photo} alt="" /></div>
          </div>
        </div>
      </div>
    </figure>
  );
}
