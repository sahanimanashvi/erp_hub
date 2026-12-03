"use client";

/**
 * The school's own branding — currently the logo uploaded on Setup → General.
 *
 * The logo used to be picked, previewed and then dropped: it lived in the page's
 * React state, was never part of the document Save writes, and so never reached
 * the top bar, a printed page or the next reload. It is now stored with the rest
 * of the General Settings document as a data URL, and this is what reads it.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

export type SchoolLogo = { url: string; name: string };

/** Largest logo we will store inline, in bytes. */
export const LOGO_MAX_BYTES = 512 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml", "image/gif"];

export function useSchoolLogo(): SchoolLogo | null {
  const q = useQuery({
    queryKey: ["setting", "general"],
    queryFn: () => api.getSetting<{ logoUrl?: string; logoName?: string }>("general"),
    staleTime: 60_000,
  });
  const v = q.data?.value;
  if (!v?.logoUrl) return null;
  return { url: v.logoUrl, name: v.logoName ?? "School logo" };
}
