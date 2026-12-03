"use client";

/**
 * Daily Diary, as a student or parent reads it: the entries their class's
 * teachers and the principal wrote, newest day first (sheet round 11, BUG-159).
 * A parent reads the class of the child picked in the top bar.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpenText, Loader2 } from "lucide-react";
import { api } from "@skolar/api";
import { fmtDiaryDate } from "./DiaryWriter";

export function DiaryFeed({ forParent = false, studentId }: { forParent?: boolean; studentId?: string | null }) {
  const q = useQuery({ queryKey: ["diary", "mine"], queryFn: () => api.myDiary() });
  const entries = useMemo(
    () => (q.data ?? []).filter((e) => !forParent || !studentId || e.student_id === studentId),
    [q.data, forParent, studentId],
  );

  return (
    <>
      <div className="mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Daily Diary</h1>
          <p className="mt-1 text-sm text-slate-500">
            {forParent ? "What your child's class did each day, from the school." : "What your class did each day, from your teachers."}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-100 bg-white shadow-sm">
        {q.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the diary...</p>
        ) : q.isError ? (
          <p className="py-16 text-center text-sm text-slate-500">Couldn&apos;t load the diary. Refresh to try again.</p>
        ) : entries.length === 0 ? (
          <p className="py-16 text-center text-sm text-slate-400">No diary entries yet.</p>
        ) : (
          <ul className="divide-y divide-slate-50" data-testid="diary-feed">
            {entries.map((e) => (
              <li key={`${e.id}-${e.student_id ?? ""}`} className="flex gap-3 px-5 py-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><BookOpenText className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-ink-800">{fmtDiaryDate(e.date)}</p>
                    <span className="text-xs text-slate-400">
                      {e.class_name} - Section {e.section_name}
                      {forParent && e.student_name ? ` · ${e.student_name}` : ""}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{e.diary}</p>
                  {(e.author || e.updated_at) && (
                    <p className="mt-1.5 text-xs text-slate-400">
                      {e.author ? `By ${e.author}` : ""}{e.updated_at ? `${e.author ? " · " : ""}Updated` : ""}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
