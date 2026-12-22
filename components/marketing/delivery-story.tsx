"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { DeliveryAnimation, deliveryDuration, deliverySteps } from "./delivery-animation";

/** Says who does the work at each step: Markii never packs or ships anything. */
const steps = [
  { who: "Markii", title: "An order comes in", body: "A customer buys a candle. They get a receipt, and your stock count goes down." },
  { who: "You", title: "Pack it", body: "The order shows what to pack and where it’s going. Buy the label from any carrier." },
  { who: "You + Markii", title: "Send it off", body: "Add the tracking number and Markii emails it to the customer." },
  { who: "Markii", title: "Keep the record", body: "The order stays in your dashboard, ready if they need a refund or buy again." },
];

export function DeliveryStory() {
  const figure = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setPlaying(!motion.matches);
      if (motion.matches) {
        svg.current?.pauseAnimations?.();
        svg.current?.setCurrentTime?.(deliverySteps[0].still);
        setStep(0);
      }
    };
    sync();
    motion.addEventListener("change", sync);
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.intersectionRatio >= 0.5), { threshold: 0.5 });
    if (figure.current) observer.observe(figure.current);
    return () => {
      motion.removeEventListener("change", sync);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const drawing = svg.current;
    if (!drawing) return;
    if (!playing || !visible) {
      drawing.pauseAnimations?.();
      return;
    }
    drawing.unpauseAnimations();
    const timer = setInterval(() => {
      const now = drawing.getCurrentTime() % deliveryDuration;
      setStep(deliverySteps.findLastIndex(({ start }) => now >= start));
    }, 100);
    return () => {
      clearInterval(timer);
      drawing.pauseAnimations();
    };
  }, [playing, visible]);

  function show(index: number) {
    setPlaying(false);
    svg.current?.pauseAnimations?.();
    svg.current?.setCurrentTime?.(deliverySteps[index].still);
    setStep(index);
  }

  return (
    <div className="grid items-center gap-8 md:grid-cols-[1.25fr_1fr] md:gap-10 lg:gap-14">
      <div ref={figure} className="relative">
        <DeliveryAnimation ref={svg} />
        <button
          type="button"
          onClick={() => setPlaying(!playing)}
          aria-label={playing ? "Pause the delivery animation" : "Play the delivery animation"}
          className="absolute right-0 bottom-0 grid size-11 place-items-center rounded-full border border-border bg-surface text-foreground/75 hover:text-foreground"
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
      </div>
      <ol>
        {steps.map(({ who, title, body }, index) => (
          <li key={title}>
            <button
              type="button"
              aria-current={step === index ? "step" : undefined}
              onClick={() => show(index)}
              className={cn(
                "w-full border-l-2 py-3 pl-5 text-left transition-colors",
                step === index ? "border-brand" : "border-border hover:border-foreground/40",
              )}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-lg font-semibold tracking-tight">{title}</span>
                <span className="text-sm text-foreground/70">{who}</span>
              </span>
              <span className="mt-1 block leading-7 text-foreground/75">{body}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
