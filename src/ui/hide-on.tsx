"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Shows its children except on the given paths: the team's menu stays out of the way while someone sets up their account. */
export function HideOn({ paths, children }: { paths: string[]; children: ReactNode }) {
  const pathname = usePathname();
  return paths.includes(pathname) ? null : children;
}
