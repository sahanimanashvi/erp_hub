"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { BookOpen, ChevronDown, Info, Loader2, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSessionNames, useClassNames, useSubjectNames, useSessionLabel } from "@principal/lib/academics";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const YEAR_SEM = ["Full Year", "Semester 1", "Semester 2"];

function Sel({ value, onChange, options, labelOf, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{labelOf ? labelOf(o) : o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-red-500"> *</span>}</label>;
}

type ElectiveMappingDoc = { mappings: Record<string, Record<string, boolean>> };

export default function ElectiveMappingPage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const CLASSES = useClassNames();
  // Electives are subjects the school actually offers.
  const SUBJECTS = useSubjectNames();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");
  const [cls, setCls] = useState("");
  const [term, setTerm] = useState("");
  // studentId -> { subject -> selected }. Defaults to an empty map until hydrated.
  const [mapping, setMapping] = useState<Record<string, Record<string, boolean>>>({});
  const [busy, setBusy] = useState(false);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // Students of the chosen class only (its sections), in section + roll order.
  const sectionNameById = useMemo(() => {
    const classIds = new Set((classesQ.data?.items ?? []).filter((c) => c.name === cls).map((c) => c.id));
    return new Map((sectionsQ.data?.items ?? []).filter((s) => classIds.has(s.class_id)).map((s) => [s.id, s.name] as const));
  }, [classesQ.data, sectionsQ.data, cls]);
  const students = useMemo(
    () => (studentsQ.data?.items ?? [])
      .filter((s) => !!s.section_id && sectionNameById.has(s.section_id))
      .sort((a, b) => (sectionNameById.get(a.section_id ?? "") ?? "").localeCompare(sectionNameById.get(b.section_id ?? "") ?? "") || (Number(a.roll_no) || 0) - (Number(b.roll_no) || 0)),
    [studentsQ.data, sectionNameById],
  );

  // Persisted elective mapping document (stored as a single settings doc).
  const settingQ = useQuery({
    queryKey: ["setting", "elective_mapping"],
    queryFn: () => api.getSetting<ElectiveMappingDoc>("elective_mapping"),
  });

  // Hydrate the in-page state once from the persisted doc (falls back to defaults).
  const hydrated = useRef(false);
  useEffect(() => {
    if (!hydrated.current && settingQ.data) {
      hydrated.current = true;
      const saved = settingQ.data.value?.mappings;
      if (saved && Object.keys(saved).length > 0) setMapping(saved);
    }
  }, [settingQ.data]);

  const ready = Boolean(session && cls);
  const toggle = (sid: string, subj: string) =>
    setMapping((prev) => ({ ...prev, [sid]: { ...prev[sid], [subj]: !prev[sid]?.[subj] } }));

  const mappedCount = Object.values(mapping).filter((m) => Object.values(m).some(Boolean)).length;

  async function save() {
    setBusy(true);
    try {
      await api.putSetting<ElectiveMappingDoc>("elective_mapping", { mappings: mapping });
      await qc.invalidateQueries({ queryKey: ["setting", "elective_mapping"] });
      notify(mappedCount > 0 ? `Elective mapping saved for ${mappedCount} student${mappedCount === 1 ? "" : "s"} ✓` : "Elective mapping saved ✓");
    } catch {
      notify("Couldn't save elective mapping. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Elective Subjects"}</PageTitle>

      {/* Select Class */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-ink-900"><BookOpen className="h-4 w-4 text-brand-600" /> Select Class</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Session</Lbl><Sel value={session} onChange={setSession} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select Session" /></div>
          <div><Lbl req>Class</Lbl><Sel value={cls} onChange={setCls} options={CLASSES} placeholder="Select Class" /></div>
          <div><Lbl>Class (Year / Semester)</Lbl><Sel value={term} onChange={setTerm} options={YEAR_SEM} placeholder="Select Year / Semester" /></div>
        </div>
      </section>

      {!ready ? (
        <div className="flex items-start gap-3 rounded-xl border border-brand-100 bg-brand-50/60 px-4 py-3 text-sm text-brand-800">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          Select a Session and Class above to load students and map their elective subjects.
        </div>
      ) : (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-ink-900">Students — {cls} <span className="font-normal text-slate-400">· {session}{term ? ` · ${term}` : ""}</span></h2>
            <button onClick={save} disabled={students.length === 0 || busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-40">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {busy ? "Saving…" : "Save Mapping"}
            </button>
          </div>

          {studentsQ.isLoading ? (
            <div className="flex items-center justify-center gap-3 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading students…</div>
          ) : students.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">No students in {cls}.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Section</th>
                    <th className="px-4 py-3">Roll No.</th>
                    <th className="px-4 py-3">Mapped</th>
                    {SUBJECTS.map((s) => <th key={s} className="px-3 py-3 text-center">{s}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={s.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-ink-800">{`${s.first_name} ${s.last_name ?? ""}`.trim()}</td>
                      <td className="px-4 py-3 text-ink-700">{sectionNameById.get(s.section_id ?? "") ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-700">{s.roll_no ?? "—"}</td>
                      <td className="px-4 py-3 text-xs text-ink-700" data-testid="mapped-list">{SUBJECTS.filter((subj) => mapping[s.id]?.[subj]).join(", ") || <span className="text-slate-400">—</span>}</td>
                      {SUBJECTS.map((subj) => (
                        <td key={subj} className="px-3 py-3 text-center">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                            checked={!!mapping[s.id]?.[subj]}
                            onChange={() => toggle(s.id, subj)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <Toast message={toast} />
    </div>
  );
}
