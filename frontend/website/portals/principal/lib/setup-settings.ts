"use client";

/**
 * Persistence for the Setup pages that keep their configuration as one JSON
 * document per screen.
 *
 * Several Setup screens (Subjects, Custom Fields, Roles, Certificate Templates,
 * Grading, HR, Print Header/Footer, Notification Templates) used to hold their
 * whole configuration in `useState` seeded from a module constant: Save closed
 * the modal, flashed "Saved", fired no request at all, and the change was gone
 * on the next reload. This hook is the missing half — it reads the screen's
 * document from `GET /api/erp/settings/{key}` once, hands it to the page so the
 * page can hydrate its state, and writes it back with `PUT` when the page saves.
 *
 * Usage — a screen with an explicit Save button:
 *
 *   const cfg = useSetupSetting<Doc>("grading_config", (v) => { ... hydrate ... });
 *   async function save() { await cfg.save({ grades, assessments }); }
 *
 * Usage — a screen that saves on every change (see Setup → Front Office):
 *
 *   useEffect(() => { if (cfg.loaded) void cfg.save({ fields }); }, [fields]);
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";

export type SetupSetting<T> = {
  /** True once the stored document has been read and handed to `hydrate`. */
  loaded: boolean;
  /** Write the whole document back. Resolves when the PUT has completed. */
  save: (value: T) => Promise<unknown>;
  saving: boolean;
  error: Error | null;
  /** Why the stored document could not be read; Save refuses until it can. */
  loadError: Error | null;
  retry: () => void;
};

export function useSetupSetting<T extends object>(
  key: string,
  hydrate: (value: T) => void,
): SetupSetting<T> {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["setting", key],
    queryFn: () => api.getSetting<T>(key),
  });
  const mutation = useMutation({
    mutationFn: (value: T) => api.putSetting(key, value),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", key] }),
  });

  const [loaded, setLoaded] = useState(false);
  // Keep the callback in a ref so a page can pass an inline closure without
  // re-running (and re-hydrating over the user's edits) on every render.
  const hydrateRef = useRef(hydrate);
  hydrateRef.current = hydrate;

  useEffect(() => {
    if (loaded || query.data === undefined) return;
    const value = query.data?.value as T | undefined;
    // An unconfigured key comes back as `{}`; leave the page's seed alone then.
    if (value && Object.keys(value).length > 0) hydrateRef.current(value);
    setLoaded(true);
  }, [query.data, loaded]);

  // Saving before the stored document has been read would write the page's
  // seed defaults over the school's real settings — which is exactly what
  // happened whenever the GET failed (offline, 403, a slow server).
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const save = useCallback(
    (value: T) => (loadedRef.current
      ? mutation.mutateAsync(value)
      : Promise.reject(new Error("The saved settings haven't loaded yet, so nothing was saved. Reload and try again."))),
    // mutateAsync is stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  return {
    loaded, save, saving: mutation.isPending, error: (mutation.error as Error) ?? null,
    loadError: (query.error as Error) ?? null, retry: () => { void query.refetch(); },
  };
}
