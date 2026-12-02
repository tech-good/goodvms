"use client";

import { useEffect, useState } from "react";

// CHK-2, CHK-3: the check-in display, on a screen at the venue. It asks the
// server for the new code as each one ends, needs no sign-in, and keeps
// going for as long as check-in is open.

export type DisplayState =
  | {
      state: "live";
      size: number;
      path: string;
      short: string;
      url: string;
      nextIn: number;
    }
  | { state: "early" | "ended" | "stopped" | "unknown"; nextIn?: number };

type Labels = {
  lead: string;
  qr: string;
  typeCode: string;
  ended: string;
  stopped: string;
  early: string;
  earlyHint: string;
  reconnecting: string;
};

export function CheckInDisplay({
  displayId,
  initial,
  labels,
}: {
  displayId: string;
  initial: DisplayState;
  labels: Labels;
}) {
  const [view, setView] = useState<DisplayState>(initial);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (
      view.state === "ended" ||
      view.state === "stopped" ||
      view.state === "unknown"
    )
      return;
    // Just after the code changes; or every 30 seconds until check-in opens.
    const wait =
      view.state === "live" ? Math.max(500, view.nextIn + 300) : 30_000;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/check-in/${displayId}`, {
          cache: "no-store",
        });
        const next = (await res.json()) as DisplayState & {
          changesAt?: number;
        };
        setOffline(false);
        setView(
          next.state === "live"
            ? {
                ...next,
                nextIn: (next as { nextIn?: number }).nextIn ?? 30_000,
              }
            : next,
        );
      } catch {
        // A dropped connection at the venue: try again shortly.
        setOffline(true);
        setView((v) => (v.state === "live" ? { ...v, nextIn: 5_000 } : v));
      }
    }, wait);
    return () => clearTimeout(timer);
  }, [view, displayId]);

  if (view.state !== "live") {
    // Before it opens, or after: one large message in the middle of the screen, and no
    // instruction to scan a code that isn't there.
    const text =
      view.state === "early"
        ? labels.early
        : view.state === "stopped"
          ? labels.stopped
          : labels.ended;
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <p className="text-4xl font-bold sm:text-6xl">{text}</p>
        {view.state === "early" ? (
          <p className="text-xl text-muted">{labels.earlyHint}</p>
        ) : null}
      </div>
    );
  }
  return (
    <>
      <p className="text-center text-xl">{labels.lead}</p>
      {/* Side by side on a landscape screen, so the code and the short code both fit without scrolling. */}
      <div className="flex flex-col items-center gap-6 landscape:flex-row landscape:gap-12">
        <svg
          viewBox={`0 0 ${view.size} ${view.size}`}
          data-url={view.url}
          role="img"
          aria-label={labels.qr}
          className="aspect-square w-[min(85vw,58vh,36rem)] rounded-lg bg-white"
          shapeRendering="crispEdges"
        >
          <rect width={view.size} height={view.size} fill="#ffffff" />
          <path d={view.path} fill="#000000" />
        </svg>
        <div className="flex flex-col items-center gap-4">
          <p className="text-center text-lg">{labels.typeCode}</p>
          <p
            className="font-mono text-5xl font-bold tracking-[0.3em] sm:text-7xl"
            data-short-code={view.short}
            aria-live="polite"
          >
            {view.short}
          </p>
          {offline ? <p className="text-muted">{labels.reconnecting}</p> : null}
        </div>
      </div>
    </>
  );
}
