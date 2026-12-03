"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";

interface ChildContextValue {
  children: StudentRecord[];
  activeChild: StudentRecord | null;
  setActiveChildId: (id: string) => void;
  isLoading: boolean;
  /**
   * The children call failed.
   *
   * Pages need this to tell "you have no children linked" apart from "the
   * server is down". With the backend unreachable every screen used to say
   * "No child is linked to your account yet", so a parent of two was told
   * they had none.
   */
  isError: boolean;
}

const ChildContext = createContext<ChildContextValue | null>(null);

/**
 * What to call a child to their face — "Here's how Riya is doing".
 *
 * Not simply `first_name`: a school types the whole name into one box and
 * admission splits it on the first space, so a record that opens with a
 * reference — "ADM-2025-127 Riya Sharma", a batch tag, an old roll number —
 * puts that reference where a given name belongs, and the portal greeted a
 * family by their child's admission number. A token with a digit in it is a
 * number, not a name.
 */
export function givenName(child: { first_name?: string | null; last_name?: string | null } | null): string {
  if (!child) return "";
  const full = `${child.first_name ?? ""} ${child.last_name ?? ""}`.trim();
  const word = full.split(/\s+/).find((w) => w && !/[0-9]/.test(w));
  return word ?? (child.first_name ?? "");
}

/**
 * Which child the portal is showing.
 *
 * The selection used to live in React state alone, so a parent of a second
 * child was thrown back to the first on every page refresh — pick Ananya, hit
 * reload, and /fees re-rendered for Aarav. It is persisted per browser now, and
 * Settings' "Default child" writes to the same key, so the two controls agree.
 */
const STORAGE_KEY = "skolar.parent.activeChildId";

function readStored(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Private-mode / blocked storage: fall back to session-only selection.
    return null;
  }
}

function writeStored(id: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore — the selection still works for this page view */
  }
}

export function ChildProvider({ children: node }: { children: ReactNode }) {
  const q = useQuery({ queryKey: ["my-children"], queryFn: () => api.myChildren() });
  const kids = q.data ?? [];
  // Read on mount rather than in useState's initialiser: the provider renders on
  // the server first, where localStorage does not exist.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    setActiveId(readStored());
    setRestored(true);
  }, []);

  useEffect(() => {
    if (!restored || kids.length === 0) return;
    // A stored id from a child who is no longer linked must not win over a real
    // one, otherwise the portal would render an empty shell forever.
    const known = activeId && kids.some((k) => k.id === activeId);
    if (!known) {
      setActiveId(kids[0]!.id);
      writeStored(kids[0]!.id);
    }
  }, [kids, activeId, restored]);

  const setActiveChildId = useCallback((id: string) => {
    setActiveId(id);
    writeStored(id);
  }, []);

  const activeChild = kids.find((k) => k.id === activeId) ?? kids[0] ?? null;

  return (
    <ChildContext.Provider
      value={{ children: kids, activeChild, setActiveChildId, isLoading: q.isLoading, isError: q.isError }}
    >
      {node}
    </ChildContext.Provider>
  );
}

export function useChildren(): ChildContextValue {
  const ctx = useContext(ChildContext);
  if (!ctx) throw new Error("useChildren must be used within ChildProvider");
  return ctx;
}
