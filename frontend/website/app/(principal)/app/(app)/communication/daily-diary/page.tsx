"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { useSessionLabel } from "@principal/lib/academics";
import { compareClasses } from "@principal/lib/class-order";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { DiaryWriter, type DiaryClassOption } from "@/components/diary/DiaryWriter";

/**
 * Daily Diary (sheet round 11, BUG-159..161). The entries are the ones this
 * screen has always saved (record store "comm-daily-diary"); they are now
 * written through /api/erp/diary, which keeps one per section per day, rings
 * the section's students and parents, and lets the principal edit or delete
 * any entry. Teachers write their own classes' diary in the staff portal, and
 * students and parents read it on theirs.
 */
export default function DailyDiaryPage() {
  const [toast, notify] = useToast();
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const label = useSessionLabel();

  const years = useMemo(
    () => [...(yearsQ.data?.items ?? [])].sort((a, b) => Number(b.is_current) - Number(a.is_current)),
    [yearsQ.data],
  );
  // The session decides which classes are offered: a class belongs to one.
  const [yearId, setYearId] = useState("");
  useEffect(() => {
    if (!yearId && years.length) setYearId(years.find((y) => y.is_current)?.id ?? years[0]!.id);
  }, [years, yearId]);

  const classes = useMemo<DiaryClassOption[]>(() => {
    const byClass = new Map<string, { id: string; name: string }[]>();
    for (const s of sectionsQ.data?.items ?? []) {
      const list = byClass.get(s.class_id) ?? [];
      list.push({ id: s.id, name: s.name });
      byClass.set(s.class_id, list);
    }
    return [...(classesQ.data?.items ?? [])]
      .filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId)
      .sort(compareClasses)
      .map((c) => ({ id: c.id, name: c.name, sections: (byClass.get(c.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)) }))
      .filter((c) => c.sections.length > 0);
  }, [classesQ.data, sectionsQ.data, yearId]);

  const sessionPicker = (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Session:</label>
      <div className="relative">
        <select aria-label="Session" value={yearId} onChange={(e) => setYearId(e.target.value)}
          className="w-full appearance-none rounded-xl border border-slate-200 px-3.5 py-2.5 pr-9 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
          {years.map((y) => <option key={y.id} value={y.id}>{label(y.name)}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Daily Diary"}</PageTitle>
      <DiaryWriter
        classes={classes}
        loadingClasses={classesQ.isLoading || sectionsQ.isLoading}
        sessionPicker={sessionPicker}
        sessionName={years.find((y) => y.id === yearId)?.name}
        emptyClassesNote="This session has no classes with sections yet."
        notify={notify}
      />
      <Toast message={toast} />
    </div>
  );
}
