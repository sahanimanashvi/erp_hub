"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ClassYearDetail } from "@skolar/api";
import { Loader2, Save, Layers } from "lucide-react";
import { SearchSelect } from "@principal/components/SearchSelect";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Draft state for one year card — everything is a string until submit. */
type YearForm = {
  year_no: number;
  name: string;
  code: string;
  max_internal_exam: string;
  best_internal_count: string;
  elective_subject_count: string;
  is_enabled: boolean;
};

const COUNTS = Array.from({ length: 11 }, (_, i) => ({ value: String(i), label: String(i) }));

const blank = (n: number): YearForm => ({
  year_no: n, name: "", code: "", max_internal_exam: "",
  best_internal_count: "", elective_subject_count: "", is_enabled: true,
});

function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

export default function ClassDetailsPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const [sessionId, setSessionId] = useState("");
  const [classId, setClassId] = useState("");
  const [years, setYears] = useState<YearForm[]>([]);

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const detailsQ = useQuery({
    queryKey: ["class-details", classId, sessionId],
    queryFn: () => api.classDetails(classId, sessionId || undefined),
    enabled: !!classId,
  });

  const sessions = yearsQ.data?.items ?? [];
  const classes = classesQ.data?.items ?? [];
  const klass = useMemo(() => classes.find((c) => c.id === classId), [classes, classId]);

  // How many year cards to show comes from the class's own No. of Sessions, so
  // a two-year course renders Year 1 and Year 2 without configuring it twice.
  const yearCount = Math.max(1, klass?.no_of_sessions ?? 1);

  // Rebuild the form whenever the class, session or saved rows change: start
  // from blanks for the right number of years, then overlay whatever is saved,
  // so an unsaved year stays editable instead of disappearing.
  useEffect(() => {
    if (!classId) return setYears([]);
    const saved = new Map((detailsQ.data ?? []).map((d: ClassYearDetail) => [d.year_no, d]));
    setYears(
      Array.from({ length: yearCount }, (_, i) => {
        const n = i + 1;
        const d = saved.get(n);
        if (!d) return { ...blank(n), name: n === 1 ? klass?.name ?? "" : "", code: n === 1 ? klass?.code ?? "" : "" };
        return {
          year_no: n,
          name: d.name ?? "",
          code: d.code ?? "",
          max_internal_exam: d.max_internal_exam == null ? "" : String(d.max_internal_exam),
          best_internal_count: d.best_internal_count == null ? "" : String(d.best_internal_count),
          elective_subject_count: d.elective_subject_count == null ? "" : String(d.elective_subject_count),
          is_enabled: d.is_enabled !== false,
        };
      }),
    );
  }, [classId, sessionId, detailsQ.data, yearCount, klass?.name, klass?.code]);

  const set = (i: number, patch: Partial<YearForm>) =>
    setYears((prev) => prev.map((y, idx) => (idx === i ? { ...y, ...patch } : y)));

  const num = (v: string) => (v === "" ? null : Number(v));

  const saveMut = useMutation({
    mutationFn: () =>
      api.saveClassDetails({
        class_id: classId,
        academic_year_id: sessionId || null,
        years: years.map((y) => ({
          year_no: y.year_no,
          name: y.name || null,
          code: y.code || null,
          max_internal_exam: num(y.max_internal_exam),
          best_internal_count: num(y.best_internal_count),
          elective_subject_count: num(y.elective_subject_count),
          is_enabled: y.is_enabled,
        })),
      }),
    onSuccess: () => {
      notify(`Saved ${years.length} year${years.length === 1 ? "" : "s"} ✓`);
      qc.invalidateQueries({ queryKey: ["class-details", classId, sessionId] });
    },
    onError: () => notify("Couldn't save — please try again."),
  });

  // "Best of" can never exceed the number of exams sat, or the result rule is
  // impossible to satisfy. Caught here rather than at submit so the field that
  // is wrong is the one flagged.
  const badBest = years.some(
    (y) => y.max_internal_exam !== "" && y.best_internal_count !== "" &&
      Number(y.best_internal_count) > Number(y.max_internal_exam),
  );

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Classes & Sections"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Classes & Sections</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Lbl>Select Session</Lbl>
            <SearchSelect
              value={sessionId}
              onChange={setSessionId}
              options={sessions.map((s) => ({ value: s.id, label: s.is_current ? `${s.name} (current)` : s.name }))}
              placeholder="Select…"
              emptyText="No session matches"
            />
          </div>
          <div>
            <Lbl>Select Class</Lbl>
            <SearchSelect
              value={classId}
              onChange={setClassId}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
              placeholder="Select…"
              emptyText="No class matches"
            />
          </div>
        </div>
      </section>

      {!classId ? (
        <section className="rounded-2xl border border-slate-100 bg-white py-14 text-center shadow-sm">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Layers className="h-6 w-6" /></span>
          <p className="mt-3 font-semibold text-ink-800">Pick a class to configure</p>
          <p className="mt-1 text-sm text-slate-500">Its year cards appear here, one per session the class runs for.</p>
        </section>
      ) : detailsQ.isLoading ? (
        <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
      ) : (
        <>
          {years.map((y, i) => (
            <section key={y.year_no} className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Year {y.year_no}</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div><Lbl>Name</Lbl><input value={y.name} onChange={(e) => set(i, { name: e.target.value })} className={inp} placeholder="Enter name" /></div>
                <div><Lbl>Class Code</Lbl><input value={y.code} onChange={(e) => set(i, { code: e.target.value })} className={inp} placeholder="Enter class code" /></div>
                <div>
                  <Lbl>Max Internal Exam</Lbl>
                  <SearchSelect value={y.max_internal_exam} onChange={(v) => set(i, { max_internal_exam: v })} options={COUNTS} placeholder="Select…" emptyText="No match" />
                </div>
                <div>
                  <Lbl>Best Internal Exam Select Count</Lbl>
                  <SearchSelect value={y.best_internal_count} onChange={(v) => set(i, { best_internal_count: v })} options={COUNTS} placeholder="Select…" emptyText="No match" />
                </div>
                <div>
                  <Lbl>No of Elective Subject</Lbl>
                  <SearchSelect value={y.elective_subject_count} onChange={(v) => set(i, { elective_subject_count: v })} options={COUNTS} placeholder="Select…" emptyText="No match" />
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                    <input type="checkbox" checked={y.is_enabled} onChange={(e) => set(i, { is_enabled: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
                    Enabled
                  </label>
                </div>
              </div>
              {y.max_internal_exam !== "" && y.best_internal_count !== "" &&
                Number(y.best_internal_count) > Number(y.max_internal_exam) && (
                  <p className="mt-3 text-sm font-medium text-rose-600">
                    Best-of count ({y.best_internal_count}) can&apos;t exceed the number of internal exams ({y.max_internal_exam}).
                  </p>
                )}
            </section>
          ))}

          <section className="flex items-center justify-end gap-3 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
            {badBest && <span className="text-sm text-rose-600">Fix the highlighted year before saving.</span>}
            <button
              type="button"
              onClick={() => saveMut.mutate()}
              disabled={saveMut.isPending || badBest}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Submit
            </button>
          </section>
        </>
      )}

      <Toast message={toast} />
    </div>
  );
}
