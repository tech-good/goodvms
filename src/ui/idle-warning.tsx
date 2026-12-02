"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

// SESS-4: two minutes before an idle team session ends, ask whether to
// keep working. Activity in another tab also counts, so the time left is
// checked with the server first; checking doesn't count as activity. Times
// are durations, not times of day, so the device's clock needn't be right.

const WARN_MS = 2 * 60_000;

export function IdleWarning({
  remainingMs,
  keepAlive,
  labels,
}: {
  remainingMs: number;
  keepAlive: (input: unknown) => Promise<number | null>;
  labels: { title: string; body: string; keep: string };
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  // A fresh object each time, so the timers restart even for the same duration.
  const [left, setLeft] = useState(() => ({ ms: remainingMs }));

  const signedOut = useCallback(() => router.push("/team/sign-in?expired=1"), [router]);

  const check = useCallback(async () => {
    const res = await fetch("/api/session", { cache: "no-store" });
    const { remainingMs: ms } = (await res.json()) as { remainingMs: number | null };
    if (ms === null || ms <= 0) return signedOut();
    if (ms > WARN_MS + 5_000) {
      dialog.current?.close();
      setLeft({ ms });
    } else {
      if (!dialog.current?.open) dialog.current?.showModal();
      setLeft({ ms });
    }
  }, [signedOut]);

  useEffect(() => {
    // Once the warning is showing, only the end is left to wait for: checking
    // again at once would ask the server over and over until then.
    const warning = dialog.current?.open && left.ms <= WARN_MS + 5_000;
    const warn = warning ? undefined : setTimeout(() => void check(), Math.max(0, left.ms - WARN_MS));
    const end = setTimeout(() => void check(), left.ms + 1_000);
    return () => {
      clearTimeout(warn);
      clearTimeout(end);
    };
  }, [left, check]);

  async function keep() {
    const ms = await keepAlive({});
    if (ms === null) return signedOut();
    dialog.current?.close();
    setLeft({ ms });
  }

  return (
    <dialog ref={dialog} aria-labelledby="idle-title" className="m-auto max-w-sm rounded-lg border border-line bg-surface p-6 text-ink backdrop:bg-ink/40">
      <h2 id="idle-title" className="text-lg font-semibold">
        {labels.title}
      </h2>
      <p className="mt-2">{labels.body}</p>
      <button type="button" onClick={() => void keep()} className="mt-4 rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
        {labels.keep}
      </button>
    </dialog>
  );
}
