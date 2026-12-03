"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileSpreadsheet } from "lucide-react";
import { btnGhost, downloadCsv, Failed, Field, Heading, inp, Loading, Panel, Select, today } from "@principal/lib/ledger-ui";

/**
 * Subject-wise Attendance: for a class over a span, each student's attendance in every subject (periods attended of
 * periods held), and who is below the required percentage in which subject.
 */

const monthAgo = () => {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
};

export default function SubjectWiseAttendancePage() {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const [section, setSection] = useState("");
  const [from, setFrom] = useState(monthAgo());
  const [to, setTo] = useState(today());
  const [below, setBelow] = useState("75");
  const options = useMemo(() => {
    const cls = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    // In the order /sections returns them: class teaching order (Nursery, LKG,
    // UKG, Class 1 … 12), then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
    return (sectionsQ.data?.items ?? []).map((s) => ({ id: s.id, label: `${cls.get(s.class_id) ?? "—"} - ${s.name}` }));
  }, [classesQ.data, sectionsQ.data]);
  const q = useQuery({ queryKey: ["period-report", section, from, to, below], queryFn: () => api.periodAttendanceReport(section, from, to, Number(below) || 75), enabled: !!section });
  const d = q.data;
  const cut = Number(below) || 75;

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Subject-wise Attendance"
        action={d && d.students.length > 0 ? (
          <button type="button" className={btnGhost} onClick={() => downloadCsv(`subject-attendance-${from}-${to}`, ["Student", "Roll", ...d.subjects.map((s) => `${s} %`), "Overall %"],
            d.students.map((s) => [s.name, s.roll_no, ...d.subjects.map((k) => s.subjects[k]?.percent ?? ""), s.percent]))}>
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </button>
        ) : undefined}
      />
      <Panel>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Class">
            <Select value={section} onChange={setSection}>
              <option value="">Choose…</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="From"><input type="date" value={from} max={to || new Date().toLocaleDateString("en-CA")} onChange={(e) => setFrom(e.target.value)} className={inp} /></Field>
          <Field label="To"><input type="date" value={to} min={from || undefined} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setTo(e.target.value)} className={inp} /></Field>
          <Field label="Required (%)"><input type="number" min={0} max={100} value={below} onChange={(e) => setBelow(e.target.value)} className={inp} /></Field>
        </div>
      </Panel>
      {!section ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        d.students.length === 0 ? (
          <Panel><p className="py-8 text-center text-sm text-slate-500">No periods marked for this class in these dates. Teachers mark them in Period Attendance.</p></Panel>
        ) : (
          <>
            {d.short.length > 0 && (
              <Panel title={`Below ${cut}% in a subject`}>
                <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {d.short.map((x, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 rounded-xl bg-rose-50/60 px-3 py-2 text-sm">
                      <span><Link href={`/students/${x.student_id}`} className="font-medium text-ink-900 hover:underline">{x.name}</Link> <span className="text-slate-500">· {x.subject}</span></span>
                      <span className="font-semibold text-rose-700">{x.percent}% <span className="text-xs font-normal text-slate-500">({x.attended}/{x.held})</span></span>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Student</th>
                      {d.subjects.map((s) => <th key={s} className="px-3 py-3 text-right">{s}<span className="block font-normal text-slate-400">{d.periods_held[s] ?? 0} held</span></th>)}
                      <th className="rounded-r-xl px-3 py-3 text-right">Overall</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.students.map((s) => (
                      <tr key={s.student_id}>
                        <td className="px-3 py-2.5"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.roll_no ? `Roll ${s.roll_no}` : s.admission_no}</span></td>
                        {d.subjects.map((k) => {
                          const x = s.subjects[k];
                          return (
                            <td key={k} className={`px-3 py-2.5 text-right tabular-nums ${x?.percent !== null && x?.percent !== undefined && x.percent < cut ? "font-semibold text-rose-600" : ""}`}>
                              {x ? `${x.percent}%` : "—"}
                              {x && <span className="block text-[11px] font-normal text-slate-400">{x.attended}/{x.held}</span>}
                            </td>
                          );
                        })}
                        <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${s.percent !== null && s.percent < cut ? "text-rose-600" : "text-ink-900"}`}>{s.percent ?? "—"}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        )
      )}
    </div>
  );
}
