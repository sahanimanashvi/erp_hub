"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useAuth } from "@principal/lib/auth";

/** The school the principal is signed in to. */
export type School = {
  id: string;
  name: string;
  slug: string;
};

// Full K–12 class ladder used across the ERP (pre-primary → grade 12).
export const CLASS_LADDER = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
/** Canonical sort rank for a class name (Nursery first … 12 last). */
export const classRank = (name: string) => {
  const i = CLASS_LADDER.indexOf(name);
  return i === -1 ? 999 : i;
};

type Ctx = { active: School };
const SchoolCtx = createContext<Ctx | null>(null);

// This used to be a hardcoded pair of demo schools with Green Valley always
// active, so a freshly created school showed "Green Valley School" in the top
// bar and on every Setup page. The active school is the membership the
// principal signed in with — nothing else.
export function SchoolProvider({ children }: { children: ReactNode }) {
  const { activeSchool } = useAuth();
  const value = useMemo<Ctx>(
    () => ({
      active: {
        id: activeSchool?.school_id ?? "",
        name: activeSchool?.school_name ?? "",
        slug: activeSchool?.school_slug ?? "",
      },
    }),
    [activeSchool],
  );
  return <SchoolCtx.Provider value={value}>{children}</SchoolCtx.Provider>;
}

export function useSchools(): Ctx {
  const ctx = useContext(SchoolCtx);
  if (!ctx) throw new Error("useSchools must be used within SchoolProvider");
  return ctx;
}
