"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "@principal/navigation";
import { NAV } from "@principal/components/shell/Sidebar";

/**
 * The page's heading lives in the top bar, not above the page's content. A page
 * names itself with <PageTitle>, which renders nothing where it sits and hands
 * its text to the bar. Titles stack, so a sub-view that names itself wins while
 * it is open and the page's own title comes back when it closes. A page that
 * names nothing gets its sidebar label.
 */

type Entry = { id: string; title: string };
const Ctx = createContext<{ set: (id: string, title: string | null) => void; titles: Entry[] } | null>(null);

export function PageTitleProvider({ children }: { children: ReactNode }) {
  const [titles, setTitles] = useState<Entry[]>([]);
  const set = useCallback((id: string, title: string | null) => {
    setTitles((prev) => {
      const rest = prev.filter((e) => e.id !== id);
      return title ? [...rest, { id, title }] : rest;
    });
  }, []);
  const value = useMemo(() => ({ set, titles }), [set, titles]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function PageTitle({ children }: { children: string }) {
  const ctx = useContext(Ctx);
  const id = useId();
  const set = ctx?.set;
  useEffect(() => {
    set?.(id, children);
    return () => set?.(id, null);
  }, [set, id, children]);
  return null;
}

/** The sidebar label of the page whose link is the longest prefix of this path. */
function navLabel(pathname: string): string {
  let best = { href: "", label: "" };
  for (const m of NAV) {
    const links = [...(m.href ? [{ href: m.href, label: m.label }] : []), ...(m.children ?? [])];
    for (const c of links) {
      const hit = pathname === c.href || pathname.startsWith(`${c.href}/`);
      if (hit && c.href.length > best.href.length) best = c;
    }
  }
  return best.label;
}

export function useCurrentPageTitle(): string {
  const titles = useContext(Ctx)?.titles ?? [];
  const pathname = usePathname();
  return titles[titles.length - 1]?.title || navLabel(pathname);
}
