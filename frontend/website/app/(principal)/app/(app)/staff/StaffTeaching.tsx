"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { api, type StaffRecord } from "@skolar/api";
import { Panel, PanelHead } from "@principal/components/ProfileBlocks";

/**
 * What an employee actually teaches, read from the timetable rather than from
 * what was typed on Add Employee.
 *
 * The profile's Subjects and Classes read only `profile.subjects` and
 * `profile.classes`, which exist only if the office filled them in. A teacher
 * the timetable gives seven classes showed "Classes 0" here, while the same
 * teacher's own Account page (which works it out from the timetable) said 7.
 * Both now follow one rule: the office's list where it has one, else the
 * timetable's.
 */

// day_of_week: 0=Mon … 5=Sat, as the Timetable page lays the week out.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type StaffTeaching = ReturnType<typeof useStaffTeaching>;

export function useStaffTeaching(staff: StaffRecord) {
  const slotsQ = useQuery({ queryKey: ["timetable-by-teacher", staff.id], queryFn: () => api.timetableByTeacher(staff.id) });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  return useMemo(() => {
    const sections = sectionsQ.data?.items ?? [];
    const className = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    const subjectName = new Map((subjectsQ.data?.items ?? []).map((s) => [s.id, s.name] as const));
    const sectionLabel = new Map<string, string>(sections.map((s) => [s.id, `${className.get(s.class_id) ?? "Class"} · ${s.name}`]));
    const slots = (slotsQ.data?.items ?? []).filter((s) => !s.is_break);
    const sortLabels = (xs: Iterable<string>) => [...new Set(xs)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    return {
      loading: slotsQ.isLoading,
      slots,
      periodsPerWeek: slots.length,
      sectionLabel: (id: string) => sectionLabel.get(id) ?? "—",
      subjectName: (id: string | null) => (id ? subjectName.get(id) ?? "—" : "—"),
      classes: sortLabels(slots.map((s) => sectionLabel.get(s.section_id)).filter(Boolean) as string[]),
      subjects: sortLabels(slots.map((s) => (s.subject_id ? subjectName.get(s.subject_id) : undefined)).filter((x): x is string => !!x)),
      classTeacherOf: sortLabels(sections.filter((s) => s.class_teacher_id === staff.id).map((s) => sectionLabel.get(s.id) ?? s.name)),
      coClassTeacherOf: sortLabels(sections.filter((s) => s.assistant_teacher_id === staff.id).map((s) => sectionLabel.get(s.id) ?? s.name)),
    };
  }, [slotsQ.data, slotsQ.isLoading, sectionsQ.data, classesQ.data, subjectsQ.data, staff.id]);
}

/** The employee's week: periods down the side, Monday to Saturday across. */
export function StaffTimetablePanel({ teaching }: { teaching: StaffTeaching }) {
  const { slots, loading } = teaching;
  const periods = [...new Set(slots.map((s) => s.period_no))].sort((a, b) => a - b);
  const at = new Map(slots.map((s) => [`${s.period_no}-${s.day_of_week}`, s] as const));
  const timeOf = (p: number) => {
    const s = slots.find((x) => x.period_no === p && x.start_time);
    return s?.start_time ? `${s.start_time.slice(0, 5)}${s.end_time ? `–${s.end_time.slice(0, 5)}` : ""}` : "";
  };
  const busiest = DAYS.map((d, i) => ({ d, n: slots.filter((s) => s.day_of_week === i).length })).sort((a, b) => b.n - a.n)[0];

  return (
    <Panel>
      <PanelHead
        icon={<CalendarClock className="h-5 w-5" />}
        title="Weekly Timetable"
        action={slots.length > 0 ? (
          <span className="text-sm text-slate-500">
            {slots.length} period{slots.length === 1 ? "" : "s"} a week{busiest && busiest.n ? ` · busiest ${busiest.d} (${busiest.n})` : ""}
          </span>
        ) : undefined}
      />
      {loading ? (
        <p className="p-5 text-sm text-slate-400">Loading…</p>
      ) : slots.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">No periods on the timetable for this employee.</p>
      ) : (
        <div className="overflow-x-auto p-5">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left">
                <th className="w-28">Period</th>
                {DAYS.map((d) => <th key={d}>{d}</th>)}
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p}>
                  <td className="align-top">
                    <span className="font-medium text-ink-900">Period {p}</span>
                    {timeOf(p) && <span className="block text-xs text-slate-500">{timeOf(p)}</span>}
                  </td>
                  {DAYS.map((_, day) => {
                    const s = at.get(`${p}-${day}`);
                    return (
                      <td key={day} className="align-top">
                        {s ? (
                          <>
                            <span className="block font-medium text-ink-900">{teaching.subjectName(s.subject_id)}</span>
                            <span className="block text-xs text-slate-500">{teaching.sectionLabel(s.section_id)}</span>
                          </>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
