"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ExamRecord } from "@skolar/api";
import { inp } from "@principal/lib/ledger-ui";

/** Choose a formal exam, labelled with its class and section, newest first. */
export function ExamPicker({ value, onChange, onlyWithResults = false }: { value: string; onChange: (id: string, exam: ExamRecord | undefined) => void; onlyWithResults?: boolean }) {
  const examsQ = useQuery({ queryKey: ["formal-exams", "picker"], queryFn: () => api.formalExams({ limit: 100 }) });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const options = useMemo(() => {
    const cls = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    const sec = new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s] as const));
    return (examsQ.data?.items ?? [])
      .filter((e) => !onlyWithResults || e.marks_status !== "scheduled" || e.result_status !== "upcoming")
      .map((e) => {
        const s = e.section_id ? sec.get(e.section_id) : undefined;
        const where = s ? `${cls.get(s.class_id) ?? ""} - ${s.name}` : e.class_id ? cls.get(e.class_id) ?? "" : "";
        return { e, label: `${e.name}${where ? ` · ${where}` : ""}${e.start_date ? ` · ${e.start_date.slice(0, 7)}` : ""}` };
      })
      .sort((a, b) => (b.e.start_date ?? "").localeCompare(a.e.start_date ?? "") || a.label.localeCompare(b.label, undefined, { numeric: true }));
  }, [examsQ.data, classesQ.data, sectionsQ.data, onlyWithResults]);
  return (
    <select value={value} onChange={(ev) => onChange(ev.target.value, options.find((o) => o.e.id === ev.target.value)?.e)} className={inp} aria-label="Exam">
      <option value="">{examsQ.isLoading ? "Loading exams…" : "Choose an exam…"}</option>
      {options.map((o) => (
        <option key={o.e.id} value={o.e.id}>{o.label}</option>
      ))}
    </select>
  );
}
