"use client";

import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AuthProvider, useAuth } from "@principal/lib/auth";
import { SchoolProvider } from "@principal/lib/schools";

// Query keys like ["staff"] or ["students", sectionId] carry no school, so the
// cache outlived a sign-out: signing in to a newly created school straight
// after another one showed the previous school's lists until they went stale.
// Any change of school empties the cache so every screen starts fresh.
function ResetCacheOnSchoolChange() {
  const qc = useQueryClient();
  const { activeSchool } = useAuth();
  const schoolId = activeSchool?.school_id ?? null;
  const prev = useRef(schoolId);
  useEffect(() => {
    if (prev.current === schoolId) return;
    const had = prev.current;
    prev.current = schoolId;
    // null -> school is a fresh sign-in or a reload; the cache was emptied on
    // the way out (or never filled), so there is nothing to throw away.
    if (schoolId === null) qc.clear();
    else if (had !== null) void qc.resetQueries();
  }, [schoolId, qc]);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        // Cache-first so navigating between modules is instant: cached data is
        // shown immediately (no spinner), quietly revalidated after 60s, and we
        // don't refetch (flicker) just because the window regained focus.
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 60_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <ResetCacheOnSchoolChange />
        <SchoolProvider>{children}</SchoolProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
