"use client";

import { usePathname } from "next/navigation";
import { useReveal } from "@/lib/useReveal";

/** Mounted once in the root layout: arms the scroll reveal on every route. */
export function RevealController() {
  useReveal(usePathname() ?? "");
  return null;
}
