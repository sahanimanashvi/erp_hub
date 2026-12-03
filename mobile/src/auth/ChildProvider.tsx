/**
 * Active-child selection for parents, modelled on frontend/parent/lib/children.tsx.
 *
 * A parent may have several children; every parent screen is scoped to exactly
 * one at a time. The choice persists across launches so the app reopens where
 * the parent left off.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { StudentRecord } from "@skolar/api";
import { useMyChildren } from "../queries/hooks";

const K_SELECTED = "skolar.mobile.selectedChild";

interface ChildContextValue {
  children: StudentRecord[];
  activeChild: StudentRecord | null;
  setActiveChild: (id: string) => void;
  isLoading: boolean;
  error: unknown;
}

const ChildContext = createContext<ChildContextValue | null>(null);

export function ChildProvider({ children: node }: { children: ReactNode }) {
  const query = useMyChildren();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(K_SELECTED)
      .then((id) => setSelectedId(id))
      .catch(() => {
        // A missing preference is not an error — the default below applies.
      })
      .finally(() => setRestored(true));
  }, []);

  const list = useMemo(() => query.data ?? [], [query.data]);

  const activeChild = useMemo(() => {
    if (list.length === 0) return null;
    // Fall back to the first child if the stored id is stale (child moved school,
    // left, or the parent's memberships changed).
    return list.find((c) => c.id === selectedId) ?? list[0] ?? null;
  }, [list, selectedId]);

  const setActiveChild = useCallback((id: string) => {
    setSelectedId(id);
    AsyncStorage.setItem(K_SELECTED, id).catch(() => {
      // Selection still applies for this session.
    });
  }, []);

  const value = useMemo<ChildContextValue>(
    () => ({
      children: list,
      activeChild,
      setActiveChild,
      isLoading: query.isLoading || !restored,
      error: query.error,
    }),
    [list, activeChild, setActiveChild, query.isLoading, query.error, restored],
  );

  return <ChildContext.Provider value={value}>{node}</ChildContext.Provider>;
}

export function useChild(): ChildContextValue {
  const ctx = useContext(ChildContext);
  if (!ctx) throw new Error("useChild must be used within ChildProvider");
  return ctx;
}
