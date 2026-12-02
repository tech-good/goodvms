"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

// PUB-20: a menu item that opens a list of the next few events or
// programmes. A <details> element, so it works without JavaScript; with
// it, the list closes on leaving the page, on Escape, and on a click
// outside.

export function MenuDropdown({ label, items, all }: { label: string; items: { title: string; path: string }[]; all: { label: string; href: string } }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) {
        el.open = false;
        if (e instanceof KeyboardEvent) el.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details ref={ref} className="group relative">
      <summary className="flex cursor-pointer list-none items-center gap-1 font-medium underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden">
        {label}
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="m5 8 5 5 5-5" />
        </svg>
      </summary>
      <div className="absolute end-0 z-20 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-surface p-2 shadow-lg">
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.path}>
              <Link href={item.path} className="block rounded-md px-3 py-2 hover:bg-paper">
                {item.title}
              </Link>
            </li>
          ))}
          <li className="mt-1 border-t border-line pt-1">
            <Link href={all.href} className="block rounded-md px-3 py-2 font-medium text-accent hover:bg-paper">
              {all.label}
            </Link>
          </li>
        </ul>
      </div>
    </details>
  );
}
