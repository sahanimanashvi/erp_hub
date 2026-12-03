"use client";

import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { PeriodRegister } from "@skolar/ui";
import { Heading } from "@principal/lib/ledger-ui";

/** Period Attendance: any class's periods for a day, from the timetable, and who was in each. */
export default function PrincipalPeriodAttendancePage() {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const [section, setSection] = useState("");
  const options = useMemo(() => {
    const cls = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    // In the order /sections returns them: class teaching order (Nursery, LKG,
    // UKG, Class 1 … 12), then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
    return (sectionsQ.data?.items ?? []).map((s) => ({ id: s.id, label: `${cls.get(s.class_id) ?? "—"} - ${s.name}` }));
  }, [classesQ.data, sectionsQ.data]);
  const loadPeriods = useCallback((date: string) => (section ? api.attendancePeriods(date, { sectionId: section }) : Promise.resolve([])), [section]);
  const loadSheet = useCallback((s: string, n: number, d: string) => api.periodSheet(s, n, d), []);
  const save = useCallback((b: Parameters<typeof api.savePeriodSheet>[0]) => api.savePeriodSheet(b), []);
  return (
    <div className="w-full space-y-5">
      <Heading title="Period Attendance" />
      <PeriodRegister
        loadPeriods={loadPeriods} loadSheet={loadSheet} save={save} reloadKey={section}
        emptyText={section ? "This class has no periods on the timetable for this day." : "Choose a class."}
        toolbar={
          <label className="text-sm font-semibold text-slate-700">
            Class
            <select value={section} onChange={(e) => setSection(e.target.value)} className="mt-1 block h-11 w-56 rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none focus:border-brand-500">
              <option value="">Choose…</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        }
      />
    </div>
  );
}
