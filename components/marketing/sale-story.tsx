"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Bot, Check, MousePointer2, Pause, Play, Search, Upload } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { Lamp, type LampFinish } from "./lamp";
import styles from "./sale-story.module.css";

const chapters = [
  { label: "Upload", start: 0, end: 4.417, poster: "/marketing/milo-scene-0.webp" },
  { label: "Discovery", start: 4.417, end: 8.25, poster: "/marketing/milo-scene-1.webp" },
  { label: "Sales", start: 8.25, end: 13.38, poster: "/marketing/milo-scene-2.webp" },
];

type Finish = { title: LampFinish; priceMinor: number };

function chapterForTime(time: number) {
  const index = chapters.findIndex(({ end }) => time < end);
  return index === -1 ? chapters.length - 1 : index;
}

function chapterProgress(time: number, index: number) {
  const { start, end } = chapters[index];
  if (end <= start) return 0;
  return Math.min(1, Math.max(0, (time - start) / (end - start)));
}

export function SaleStory({ name, currency, finishes }: {
  name: string;
  currency: string;
  finishes: Finish[];
}) {
  const frame = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [step, setStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const [playback, setPlayback] = useState<"manual" | "playing" | "paused">("manual");
  const playing = playback === "playing";
  const money = (amount: number) => formatMinor(amount, currency);
  const total = finishes.reduce((sum, finish) => sum + finish.priceMinor, 0);

  const syncTime = (time: number) => {
    const next = chapterForTime(time);
    setStep(next);
    setProgress(chapterProgress(time, next));
  };

  const jumpTo = (index: number) => {
    const target = chapters[index].start + 0.05;
    setStep(index);
    setProgress(0);
    setPlayback("manual");
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    try {
      video.currentTime = target;
    } catch {
      // Video metadata has not loaded yet; the poster still shows the chosen scene.
    }
  };

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setPlayback(motion.matches ? "manual" : "playing");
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
    const video = videoRef.current;
    if (!video) return;
    if (playing && visible) {
      const attempt = video.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.catch(() => {
          setPlayback("paused");
        });
      }
    } else {
      video.pause();
    }
  }, [playing, visible]);

  return (
    <figure
      ref={frame}
      aria-label="Example: from listing to sale"
      className={styles.story}
      data-running={playing && visible}
      data-manual={playback === "manual"}
    >
      <figcaption className="absolute top-3 left-3 z-10 rounded-full bg-surface px-3 py-1.5 text-xs font-medium">
        Example store
        <span className="sr-only">: A maker uploads the {name}. A shopper and an AI shopping agent find different finishes. Two customers pay by card, totaling {money(total)}.</span>
      </figcaption>
      <div aria-hidden="true">
        <div className={styles.stage}>
          <video
            ref={videoRef}
            className={styles.video}
            width={848}
            height={480}
            muted
            loop
            playsInline
            preload="metadata"
            poster={chapters[step].poster}
            onTimeUpdate={(event) => syncTime(event.currentTarget.currentTime)}
          >
            <source src="/marketing/milo-store-story.mp4" type="video/mp4" />
            <track kind="descriptions" src="/marketing/milo-store-story.vtt" srcLang="en" label="Scene descriptions" />
          </video>
          {playback === "manual" && (
            <Image
              src={chapters[step].poster}
              alt=""
              width={848}
              height={480}
              className={styles.still}
            />
          )}
        </div>
        <div className={styles.sheet} key={step}>
          {step === 0 && (
            <>
              <div className="flex items-center gap-2 font-semibold">
                <Upload size={17} /> Add a product
                <span className="ml-auto text-xs font-normal text-foreground/70">Milo Studio</span>
              </div>
              <div className="mt-3 flex items-center gap-3">
                <div className={styles.photo}><Lamp finish={finishes[0].title} thumbnail /></div>
                <div className="flex-1">
                  <p className="font-medium">{name}</p>
                  <p className="text-xs text-foreground/75">From {money(finishes[0].priceMinor)}</p>
                  <div className={styles.upload} />
                </div>
                <div className={styles.publish}>
                  <span>Publish</span>
                  <span><Check size={15} /> Live</span>
                  <MousePointer2 className={styles.pointer} size={24} fill="currentColor" stroke="white" />
                </div>
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <p className="font-semibold">How shoppers found the lamp</p>
              <div className={styles.row}><Search size={17} /> Shopper search<span>“Cherry table lamp”</span></div>
              <div className={styles.row}><Bot size={18} /> AI agent<span>“Olive lamp in stock”</span></div>
            </>
          )}
          {step === 2 && (
            <>
              <p className="flex justify-between font-semibold">2 paid orders <span>{money(total)}</span></p>
              {finishes.map(({ title, priceMinor }) => (
                <div className={styles.row} key={title}>
                  <div className="h-7 w-9 overflow-hidden rounded"><Lamp finish={title} thumbnail /></div>
                  {title} · Card
                  <span><Check size={15} className="text-success-text" /> Paid {money(priceMinor)}</span>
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
                style={{ transform: `scaleX(${playback === "manual" ? 1 : progress})` }}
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
            const video = videoRef.current;
            if (video && playback === "manual") {
              try { video.currentTime = chapters[step].start + 0.05; } catch {}
            }
            setPlayback("playing");
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
      </div>
    </figure>
  );
}
