"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

/** The Skolar mark, shown until (or unless) the school has its own logo. */
export const SKOLAR_MARK = "/skolarbot-mark-portal.png";

/**
 * The school's logo, as saved on Setup -> General, or null when it has none.
 *
 * The principal portal's sidebar showed the school's logo while the staff,
 * student and parent sidebars kept the Skolar mark (Principal sheet round 11,
 * BUG-164). Those roles cannot read the General Settings document itself, so
 * this asks /api/erp/school-branding, which hands out the logo alone.
 */
export function useSchoolLogoUrl(): string | null {
  const q = useQuery({
    queryKey: ["school-branding"],
    queryFn: () => api.schoolBranding(),
    staleTime: 5 * 60_000,
    // A school without the endpoint (an older server) keeps the Skolar mark.
    retry: false,
  });
  return q.data?.logo_url || null;
}

/**
 * The sidebar's brand block for the staff, student and parent portals: the
 * school's logo and name once the school has a logo (and the name is known),
 * else Skolar Bot as before.
 * `portal` is the line under the name ("Student Portal").
 */
export function SchoolMark({ portal, schoolName }: { portal: string; schoolName?: string | null }) {
  const logo = useSchoolLogoUrl();
  const name = (schoolName ?? "").trim();
  if (logo && name) {
    return (
      <>
        {/* alt="": the school's name is spelled out beside it. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="" loading="eager" data-testid="school-logo" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
        <div className="min-w-0 leading-tight">
          <span className="line-clamp-2 text-sm font-bold leading-tight text-ink-900" title={name}>{name}</span>
          <span className="block truncate text-xs font-medium text-brand-500">{portal}</span>
        </div>
      </>
    );
  }
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={SKOLAR_MARK} alt="Skolar Bot" loading="eager" className="h-9 w-9 shrink-0 object-contain" />
      <div className="leading-tight">
        <span className="block text-lg font-bold text-ink-900">Skolar <span className="text-[#0c77f7]">Bot</span></span>
        <span className="block text-xs font-medium text-brand-500">{portal}</span>
      </div>
    </>
  );
}
