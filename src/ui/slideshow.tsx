"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";

// BRD-5, BRD-6: the home page's photos, behind its welcome. The slideshow
// moves on every few seconds unless the visitor asks for reduced motion;
// it stops while hovered or focused, and its pause button, arrows and dots
// work by keyboard (WCAG 2.2.2). The photos are decoration for the text
// over them, but each still has a description.

export type Slide = { src: string; small: string; alt: string };

const INTERVAL_MS = 7000;

export function Slideshow({ slides, children }: { slides: Slide[]; children: ReactNode }) {
  const t = useTranslations("Slideshow");
  const [current, setCurrent] = useState(0);
  /** The visitor's choice; starts off for those who ask for reduced motion. */
  const [playing, setPlaying] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  /** Set once a visitor moves between photos by hand, so screen readers announce the change. */
  const [manual, setManual] = useState(false);
  const total = slides.length;

  useEffect(() => {
    // Decided after the page loads, so the server and browser render alike.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads a media query once
    setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  const moving = playing && !hovered && !focused && total > 1;
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(() => setCurrent((c) => (c + 1) % total), INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [moving, total]);

  const go = (index: number) => {
    setManual(true);
    setCurrent((index + total) % total);
  };

  const control = "grid size-9 place-items-center rounded-full text-white hover:bg-white/20";

  return (
    <div
      className="on-photo relative isolate flex min-h-[38rem] flex-col justify-end overflow-hidden rounded-2xl bg-ink sm:min-h-[30rem]"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <div role="group" aria-roledescription="carousel" aria-label={t("label")} className="absolute inset-0">
        <div aria-live={manual && !moving ? "polite" : "off"} className="absolute inset-0 -z-10">
          {slides.map((slide, i) => (
            <div
              key={slide.src}
              role="group"
              aria-roledescription="slide"
              aria-label={t("slide", { n: i + 1, total })}
              aria-hidden={i !== current}
              className={`absolute inset-0 transition-opacity duration-1000 ease-in-out motion-reduce:transition-none ${i === current ? "opacity-100" : "opacity-0"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- bundled or re-encoded photos, already sized */}
              <img
                src={slide.src}
                srcSet={`${slide.small} 960w, ${slide.src} 1920w`}
                sizes="(min-width: 64rem) 64rem, 100vw"
                alt={slide.alt}
                fetchPriority={i === 0 ? "high" : "low"}
                loading={i === 0 ? "eager" : "lazy"}
                decoding="async"
                className="h-full w-full object-cover"
              />
            </div>
          ))}
          {/* Keeps the text readable over any photo, and tints it towards the organisation's colour. */}
          <div className="absolute inset-0 bg-accent/15 mix-blend-multiply" />
          <div className="absolute inset-0 bg-linear-to-t from-black/85 via-black/40 to-transparent sm:bg-linear-to-r sm:from-black/75 sm:via-black/30 sm:to-transparent" />
        </div>

        {total > 1 ? (
          <div className="absolute end-3 top-3 z-10 flex items-center gap-1 rounded-full bg-black/55 p-1 backdrop-blur-sm">
            <button type="button" className={control} aria-label={t("previous")} onClick={() => go(current - 1)}>
              <Chevron flip />
            </button>
            {slides.map((slide, i) => (
              <button
                key={slide.src}
                type="button"
                className="grid size-7 place-items-center rounded-full"
                aria-label={t("show", { n: i + 1 })}
                aria-current={i === current ? "true" : undefined}
                onClick={() => go(i)}
              >
                <span className={`block h-2 rounded-full transition-all motion-reduce:transition-none ${i === current ? "w-5 bg-white" : "w-2 bg-white/55"}`} />
              </button>
            ))}
            <button type="button" className={control} aria-label={t("next")} onClick={() => go(current + 1)}>
              <Chevron />
            </button>
            <button type="button" className={control} aria-label={playing ? t("pause") : t("play")} onClick={() => setPlaying((p) => !p)}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
          </div>
        ) : null}
      </div>

      <div className="relative flex flex-col gap-5 p-6 pt-20 text-white sm:max-w-2xl sm:p-10">{children}</div>
    </div>
  );
}

function Chevron({ flip }: { flip?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`size-5 ${flip ? "rotate-180 rtl:rotate-0" : "rtl:rotate-180"}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m8 4 6 6-6 6" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="currentColor">
      <rect x="5" y="4" width="3.5" height="12" rx="1" />
      <rect x="11.5" y="4" width="3.5" height="12" rx="1" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="currentColor">
      <path d="M6 4.5v11a1 1 0 0 0 1.5.86l9-5.5a1 1 0 0 0 0-1.72l-9-5.5A1 1 0 0 0 6 4.5Z" />
    </svg>
  );
}
