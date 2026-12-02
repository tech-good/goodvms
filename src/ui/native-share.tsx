"use client";

import { useEffect, useState } from "react";

/** PUB-19: the device's own share sheet, where the browser offers one. Hidden otherwise. */
export function NativeShare({ url, title, label }: { url: string; title: string; label: string }) {
  const [can, setCan] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads a browser capability once
    setCan(typeof navigator.share === "function");
  }, []);
  if (!can) return null;
  // Its own list item, so there's no empty one where the browser has no share sheet.
  return (
    <li>
      <button
        type="button"
        onClick={() => void navigator.share({ title, url }).catch(() => undefined)}
        className="rounded-full bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink"
      >
        {label}
      </button>
    </li>
  );
}
