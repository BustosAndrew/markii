"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Check, Pause, Play, ShoppingBag, Sparkles, Store } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { StoreAnimation } from "./store-animation";
import { chapters, storyFrame } from "./story-timeline";
import styles from "./sale-story.module.css";

type Finish = { title: "Cherry" | "Olive"; priceMinor: number };

function Thumbnail({ finish }: { finish: Finish["title"] }) {
  return (
    <svg aria-hidden="true" className={styles.photo} viewBox="-46 -39 92 78">
      <use href={finish === "Cherry" ? "#milo-cherry" : "#milo-olive"} />
    </svg>
  );
}

export function SaleStory({ name, currency, finishes }: {
  name: string;
  currency: string;
  finishes: [Finish, Finish];
}) {
  const frame = useRef<HTMLElement>(null);
  const animation = useRef<SVGSVGElement>(null);
  const [step, setStep] = useState(0);
  const [cue, setCue] = useState(0);
  const [visible, setVisible] = useState(false);
  const [playback, setPlayback] = useState<"manual" | "playing" | "paused">("manual");
  const playing = playback === "playing";
  const manual = playback === "manual";
  const [cherry, olive] = finishes;
  const money = (amount: number) => formatMinor(amount, currency);
  const total = cherry.priceMinor + olive.priceMinor;

  function syncTime(time: number) {
    const current = storyFrame(time);
    setStep(current.step);
    setCue(current.cue);
    frame.current?.style.setProperty("--progress", String(current.progress));
  }

  function seek(time: number) {
    animation.current?.setCurrentTime?.(time);
    syncTime(time);
  }

  function jumpTo(index: number) {
    animation.current?.pauseAnimations?.();
    setPlayback("manual");
    seek(chapters[index].still);
  }

  const setMotion = useEffectEvent((reduce: boolean) => {
    if (reduce) jumpTo(0);
    else setPlayback("playing");
  });

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setMotion(motion.matches);
    syncMotion();
    motion.addEventListener("change", syncMotion);
    let inView = false;
    const syncVisibility = () => {
      setVisible(inView && !document.hidden);
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncVisibility();
    });
    if (frame.current) observer.observe(frame.current);
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", syncVisibility);
      motion.removeEventListener("change", syncMotion);
    };
  }, []);

  useEffect(() => {
    const svg = animation.current;
    if (!svg) return;
    if (!playing || !visible) {
      svg.pauseAnimations?.();
      return;
    }
    svg.unpauseAnimations();
    let id: number;
    const update = () => {
      syncTime(svg.getCurrentTime());
      id = requestAnimationFrame(update);
    };
    update();
    return () => {
      cancelAnimationFrame(id);
      svg.pauseAnimations();
    };
  }, [playing, visible]);

  const product = step === 2 ? olive : cherry;
  const result = ["Live", "Paid", cue === 1 ? "In stock" : "Paid"][step];

  return (
    <figure ref={frame} aria-label="Example: from listing to sale" className={styles.story}>
      <figcaption className="sr-only">
        Example store. A maker publishes the {name} at Milo Studio. A shopper buys the Cherry lamp from the storefront.
        An AI agent buys the Olive lamp for a customer with a $100 budget. The two paid orders total {money(total)}.
      </figcaption>
      <div aria-hidden="true">
        <div className={styles.diagram}>
          <StoreAnimation ref={animation} />
          <span key={step} className={styles.callout} data-step={step}>
            {chapters[step].label}
          </span>
        </div>
        <div className={styles.sheet} key={step}>
          {step < 3 ? (
            <>
              <div className={styles.heading}>
                {step === 0 && <><Store size={17} /> Milo Studio <small>Example store</small></>}
                {step === 1 && <><ShoppingBag size={17} /> Shopper checkout <small>Milo Studio</small></>}
                {step === 2 && <><Sparkles size={17} /> “Buy an olive desk lamp under $100”</>}
              </div>
              {step === 2 && cue === 0 ? (
                <p className={styles.search}>Checking prices and stock…</p>
              ) : (
                <div className={styles.product}>
                  <Thumbnail finish={product.title} />
                  <div>
                    <p className="font-medium">{name}</p>
                    <p className={styles.detail}>{step !== 0 && product.title + " · "}{money(product.priceMinor)}</p>
                  </div>
                  {cue > 0 ? (
                    <span className={styles.success}>
                      <Check size={15} /> {result}
                    </span>
                  ) : (
                    <span className={styles.pending}>
                      {step === 0 ? "Publish" : "Buy now"}
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className={styles.heading}>
                {cue === 2 ? "2 paid orders" : cue === 1 ? "1 paid order" : "Incoming orders"}
                <span className="ml-auto">{cue === 2 ? money(total) : cue === 1 && money(cherry.priceMinor)}</span>
              </div>
              {finishes.slice(0, cue).map(({ title, priceMinor }, index) => (
                <div className={styles.order} key={title}>
                  <Thumbnail finish={title} />
                  {title} · {chapters[index + 1].label}
                  <span><Check size={15} /> Paid {money(priceMinor)}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
      <div role="group" aria-label="Example sale playback" className={styles.controls}>
        {chapters.map(({ label }, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={step === index}
            onClick={() => jumpTo(index)}
          >
            {label}
            {step === index && (
              <span
                aria-hidden="true"
                className={styles.timer}
                style={{ transform: manual ? "scaleX(1)" : "scaleX(var(--progress, 0))" }}
              />
            )}
          </button>
        ))}
        <button
          type="button"
          aria-label={playing ? "Pause example" : "Play example"}
          onClick={() => {
            if (playing) {
              setPlayback("paused");
              return;
            }
            if (manual) seek(chapters[step].start);
            setPlayback("playing");
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
      </div>
    </figure>
  );
}
