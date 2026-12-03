"use client";

/**
 * The portal's saved preferences.
 *
 * Everything on the Settings page used to be decorative — 26 toggles, a
 * payment-method picker and five "app preferences" that fired no request and
 * reverted on reload. A parent was shown a control over what the school sent
 * them that they simply did not have.
 *
 * The store behind them is erp-service's per-user preference document
 * (`GET`/`PUT /api/erp/preferences/{key}`), which already existed for exactly
 * this purpose and which the student portal already uses. It is keyed on the
 * caller's user id and deliberately NOT school-scoped: a preference follows the
 * person across the schools they belong to.
 *
 * These are presentation preferences and never authorisation: nothing here
 * grants access to anything, which is why the document is open-ended. A
 * preference that has to be ENFORCED (two-factor authentication, say) does not
 * belong here — it needs real support in the service that enforces it, and
 * until that exists the portal must not claim it is on.
 */

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { formatDay, formatDayTime, formatTime, type DatePrefs } from "@parent/lib/dates";

/** One document for this portal's switches. A distinct key rather than reusing
 *  the student portal's "notifications", because preferences are per USER and a
 *  shared key would let one portal's shape overwrite another's. */
export const PREF_DOC_KEY = "parent-portal";
const DOC_KEY = PREF_DOC_KEY;

type Prefs = Record<string, boolean | string>;

export const PREFS_KEY = ["preferences", DOC_KEY] as const;

/** What a fresh account gets, so the page renders the same before and after
 *  the first save. Every one of these is a display default, not a promise. */
export const PREF_DEFAULTS: Record<string, boolean | string> = {
  // Alert channels, one key per row × channel.
  "notify.attendance.email": true,
  "notify.attendance.sms": true,
  "notify.attendance.app": true,
  "notify.assignment.email": true,
  "notify.assignment.sms": false,
  "notify.assignment.app": true,
  "notify.exam.email": true,
  "notify.exam.sms": true,
  "notify.exam.app": true,
  "notify.fee.email": true,
  "notify.fee.sms": true,
  "notify.fee.app": true,
  "notify.ptm.email": true,
  "notify.ptm.sms": false,
  "notify.ptm.app": true,
  "notify.announcement.email": true,
  "notify.announcement.sms": false,
  "notify.announcement.app": true,
  // Privacy.
  "privacy.teachersMayContact": true,
  "privacy.shareEmergencyContact": true,
  "privacy.profileVisibility": "School only",
  "privacy.consentSchoolUpdates": true,
  // Children.
  "children.allLinked": true,
  // Payment & billing.
  "billing.autoReminder": true,
  "billing.reminderDays": "3 days before",
  "billing.autoDownloadInvoices": false,
  "billing.preferredMethod": "UPI",
  // App.
  "app.language": "English",
  // The readable "27 Oct 2026" every page used before a format could be chosen.
  "app.dateFormat": "DD Mon YYYY",
  "app.timeZone": "Asia/Kolkata",
  // Security. Login alerts are a real, saved preference; 2FA is deliberately
  // absent — see the file header.
  "security.loginAlerts": true,
};

export function usePreferences() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: PREFS_KEY,
    queryFn: () => api.getPreference<Prefs>(DOC_KEY),
  });

  const saved = useMemo(() => q.data?.value ?? {}, [q.data]);
  const values = useMemo(
    () => ({ ...PREF_DEFAULTS, ...saved }) as Record<string, unknown>,
    [saved],
  );

  // PUT replaces the whole document, so the merge happens here: send what is
  // saved plus the one field that changed, never just the field.
  const save = useMutation({
    mutationFn: (patch: Prefs) =>
      api.putPreference<Prefs>(DOC_KEY, { ...(saved as Prefs), ...patch }),
    // Optimistic, then reconciled: a toggle that snaps back after a round trip
    // reads as broken even when the write succeeded.
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: PREFS_KEY });
      const prev = qc.getQueryData<{ key: string; value: Prefs; updated_at: string | null }>(PREFS_KEY);
      qc.setQueryData(PREFS_KEY, {
        key: DOC_KEY,
        value: { ...(prev?.value ?? {}), ...patch },
        updated_at: prev?.updated_at ?? null,
      });
      return { prev };
    },
    onError: (_e, _patch, ctx) => {
      if (ctx?.prev) qc.setQueryData(PREFS_KEY, ctx.prev);
    },
    onSettled: (data) => {
      if (data) qc.setQueryData(PREFS_KEY, data);
    },
  });

  const bool = useCallback((key: string) => values[key] === true, [values]);
  const text = useCallback(
    (key: string) => String(values[key] ?? PREF_DEFAULTS[key] ?? ""),
    [values],
  );
  const set = useCallback(
    (key: string, value: boolean | string) => save.mutate({ [key]: value }),
    [save],
  );
  /** Several switches in one write: Account's "All notifications" and
   *  per-channel switches (Parent TEST 2 BUG-06). The same PUT as `set`, so the
   *  row switches and the master switch can never save to different places. */
  const setMany = useCallback(
    (patch: Record<string, boolean | string>) => save.mutate(patch),
    [save],
  );

  return {
    isLoading: q.isLoading,
    isError: q.isError,
    /** True while a write is in flight — the page shows a "Saving…" hint. */
    isSaving: save.isPending,
    saveFailed: save.isError,
    bool,
    text,
    set,
    setMany,
    values,
  };
}

/**
 * Formatters bound to the parent's Date format and Time zone (Settings > App
 * Preferences). Those were saved and read by nothing, so every page kept its own
 * format in the browser's zone (PP-059). Every parent page formats through this.
 */
export function useDates() {
  const prefs = usePreferences();
  const format = prefs.text("app.dateFormat");
  const timeZone = prefs.text("app.timeZone");
  return useMemo(() => {
    const p: DatePrefs = { format, timeZone };
    return {
      day: (v: string | Date | null | undefined, opts?: { year?: boolean; weekday?: boolean }, fallback?: string) =>
        formatDay(v, p, opts, fallback),
      dayTime: (v: string | Date | null | undefined, opts?: { year?: boolean; weekday?: boolean }, fallback?: string) =>
        formatDayTime(v, p, opts, fallback),
      time: (v: string | Date | null | undefined, fallback?: string) => formatTime(v, p, fallback),
    };
  }, [format, timeZone]);
}
