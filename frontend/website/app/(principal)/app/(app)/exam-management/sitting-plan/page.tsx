"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Armchair, Loader2, Save, Wand2 } from "lucide-react";
import { Card, ErrorState } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { ExamFilterCard, SORT_BY } from "@principal/components/ExamFilterCard";
import { HallPlansPanel } from "@principal/components/HallPlansPanel";
import { usePermissions } from "@principal/lib/permissions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { seatsTakenElsewhere, type SeatAllocation, type SittingPlanData } from "@principal/lib/exam-halls";

type Values = Record<string, string | boolean>;
type HallData = { name: string; building?: string; capacity: number; enabled: boolean };

const num = (v: string | null) => { const n = Number(v); return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY; };

/**
 * Seats a section for one exam across the school's halls.
 *
 * Students are taken in the chosen order and poured into the ticked halls,
 * hall by hall, seat 1 upwards, until each is full. A hall's free seats are
 * its capacity minus what was already given in it to any other section sitting
 * at the same time: the same exam, or another class's exam on the same days
 * (lib/exam-halls). Two sections can share a hall, but not a chair. Every
 * student appears exactly once by construction.
 */
function Planner({ values }: { values: Values }) {
  const [toast, notify] = useToast();
  const examId = String(values.exam ?? "");
  const sectionId = String(values.section ?? "");
  const sessionId = String(values.session ?? "");
  const classId = String(values.class ?? "");
  const sortBy = String(values.sortBy ?? "Name");
  const hallPlanId = String(values.hallPlan ?? "");

  const examsQ = useQuery({
    queryKey: ["exams", sectionId, sessionId],
    queryFn: () => api.formalExams({ section_id: sectionId, academic_year_id: sessionId || undefined }),
    enabled: !!sectionId,
  });
  const rosterQ = useQuery({ queryKey: ["roster", sectionId], queryFn: () => api.students(sectionId), enabled: !!sectionId });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const hallsQ = useQuery({ queryKey: ["records", "exam-hall-detail"], queryFn: () => api.moduleRecords("exam-hall-detail") });
  const plansQ = useQuery({ queryKey: ["records", "exam-hall-plan"], queryFn: () => api.moduleRecords("exam-hall-plan") });
  const store = useModuleRecords<SittingPlanData>("exam-sitting-plan");

  const exam = examsQ.data?.items.find((e) => e.id === examId);
  const className = classesQ.data?.items.find((c) => c.id === classId)?.name ?? "";
  const sectionName = sectionsQ.data?.items.find((s) => s.id === sectionId)?.name ?? "";
  const hallPlanName = (plansQ.data?.find((r) => r.id === hallPlanId)?.data as { name?: string } | undefined)?.name ?? null;

  const halls = useMemo(
    () => (hallsQ.data ?? [])
      .map((r) => ({ id: r.id, ...(r.data as HallData) }))
      .filter((h) => h.name && h.enabled !== false)
      .sort((a, b) => a.name.localeCompare(b.name)),
    [hallsQ.data],
  );
  const students = useMemo(() => {
    const list = (rosterQ.data?.items ?? []).map((s) => ({
      student_id: s.id, student_name: `${s.first_name} ${s.last_name ?? ""}`.trim(), roll_no: s.roll_no, admission_no: s.admission_no,
    }));
    const key = (r: typeof list[number]) =>
      sortBy === "Roll No" ? num(r.roll_no) : sortBy === "Admission No" ? r.admission_no : r.student_name;
    return list.sort((a, b) => {
      const ka = key(a), kb = key(b);
      return typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb));
    });
  }, [rosterQ.data, sortBy]);

  const existing = useMemo(
    () => store.rows.find((r) => r.data.exam_id === examId && r.data.section_id === sectionId),
    [store.rows, examId, sectionId],
  );
  // Seats each hall already gave to any section sitting at the same time:
  // this exam's other sections, and other classes' exams on the same days.
  const allExamsQ = useQuery({
    queryKey: ["exams", "all", sessionId],
    queryFn: () => api.formalExams({ academic_year_id: sessionId || undefined, limit: 100 }),
  });
  const examsById = useMemo(() => new Map((allExamsQ.data?.items ?? []).map((e) => [e.id, e] as const)), [allExamsQ.data]);
  const takenElsewhere = useMemo(
    () => seatsTakenElsewhere(store.rows, examsById, exam ?? examsById.get(examId), sectionId),
    [store.rows, examsById, exam, examId, sectionId],
  );
  const free = (h: { id: string; capacity: number }) => Math.max(0, (Number(h.capacity) || 0) - (takenElsewhere[h.id] ?? 0));

  const [chosen, setChosen] = useState<string[]>([]);
  const [draft, setDraft] = useState<SeatAllocation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seeded, setSeeded] = useState(false);

  // Start from the saved plan when there is one.
  useEffect(() => {
    if (seeded || store.isLoading) return;
    if (existing) {
      setChosen(existing.data.halls.map((h) => h.id));
      setDraft(existing.data.allocations);
    }
    setSeeded(true);
  }, [existing, seeded, store.isLoading]);

  function toggle(id: string) {
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
    setDraft(null); setError(null);
  }

  function generate() {
    setError(null);
    const picked = chosen.map((id) => halls.find((h) => h.id === id)).filter((h): h is NonNullable<typeof h> => Boolean(h));
    if (!picked.length) return setError("Tick at least one exam hall to seat the section in.");
    if (!students.length) return setError("This section has no students to seat.");
    const seats = picked.reduce((n, h) => n + free(h), 0);
    if (seats < students.length) {
      return setError(`The selected halls have ${seats} free seat${seats === 1 ? "" : "s"} but the section has ${students.length} students — add another hall.`);
    }
    const out: SeatAllocation[] = [];
    let i = 0;
    for (const h of picked) {
      const cap = free(h);
      for (let seat = 1; seat <= cap && i < students.length; seat += 1, i += 1) {
        out.push({ hall_id: h.id, hall_name: h.name, seat_no: seat, ...students[i]! });
      }
    }
    setDraft(out);
  }

  async function save() {
    if (!draft || !exam) return;
    const byHall: Record<string, number> = {};
    for (const a of draft) byHall[a.hall_id] = (byHall[a.hall_id] ?? 0) + 1;
    const data: SittingPlanData = {
      exam_id: examId, exam_name: exam.name, section_id: sectionId,
      section_label: `${className}${sectionName ? ` · Section ${sectionName}` : ""}`,
      hall_plan_id: hallPlanId || null, hall_plan_name: hallPlanName, sort_by: sortBy,
      halls: chosen.map((id) => halls.find((h) => h.id === id)).filter((h): h is NonNullable<typeof h> => Boolean(h))
        .map((h) => ({ id: h.id, name: h.name, capacity: Number(h.capacity) || 0, seated: byHall[h.id] ?? 0 })),
      allocations: draft,
      generated_at: new Date().toISOString(),
    };
    try {
      if (existing) await store.update({ id: existing.id, data });
      else await store.create(data);
      notify("Sitting plan saved ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the sitting plan");
    }
  }

  if (!examId) return null;
  if (hallsQ.isError || rosterQ.isError || store.isError) return <Card><ErrorState message="Couldn't load the halls or the roster for this section." /></Card>;
  if (hallsQ.isLoading || rosterQ.isLoading || store.isLoading) return <Card><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>;

  const grouped = (draft ?? []).reduce<Record<string, SeatAllocation[]>>((acc, a) => { (acc[a.hall_id] ??= []).push(a); return acc; }, {});
  const unsaved = draft !== null && (!existing || existing.data.allocations !== draft);

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">
            Halls for {exam?.name ?? "this exam"}
            <span className="ml-2 text-sm font-normal text-slate-400">{students.length} students · sorted by {sortBy.toLowerCase()}</span>
          </h2>
          {existing && !unsaved && <span className="text-xs text-slate-500">Saved plan · {fmtCreated(existing.data.generated_at)}</span>}
        </div>
        {halls.length === 0 ? (
          <p className="mt-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">No exam halls yet — add them under <span className="font-semibold">Exam Rooms</span> first.</p>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {halls.map((h) => {
              const on = chosen.includes(h.id);
              const fr = free(h);
              return (
                <li key={h.id}>
                  <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${on ? "border-brand-400 bg-brand-50/50" : "border-slate-200 hover:bg-slate-50"}`}>
                    <input type="checkbox" checked={on} onChange={() => toggle(h.id)} className="mt-1 h-4 w-4 accent-brand-600" aria-label={`Use ${h.name}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-ink-900">{h.name}</span>
                      <span className="block text-xs text-slate-500">{h.building || "—"} · capacity {h.capacity}{takenElsewhere[h.id] ? ` · ${takenElsewhere[h.id]} taken by others sitting then` : ""}</span>
                      <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${fr ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{fr} free</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <button onClick={generate} disabled={!halls.length} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
            <Wand2 className="h-4 w-4" /> {existing ? "Regenerate sitting plan" : "Generate sitting plan"}
          </button>
          <button onClick={save} disabled={!draft || store.saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
            {store.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save sitting plan
          </button>
        </div>
      </Card>

      {draft && (
        <div className="grid gap-5 lg:grid-cols-2" data-testid="sitting-plan">
          {Object.entries(grouped).map(([hallId, seats]) => {
            const h = halls.find((x) => x.id === hallId);
            return (
              <Card key={hallId} className="p-0">
                <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
                  <h3 className="flex items-center gap-2 font-semibold text-ink-900"><Armchair className="h-4 w-4 text-brand-600" /> {seats[0]?.hall_name}</h3>
                  <span className="text-sm text-slate-500">{seats.length} / {h?.capacity ?? "—"} seats</span>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-2">Seat</th><th className="px-5 py-2">Roll No</th><th className="px-5 py-2">Student</th><th className="px-5 py-2">Admission No</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {seats.map((a) => (
                      <tr key={a.student_id}>
                        <td className="px-5 py-2 font-semibold text-ink-800">{a.seat_no}</td>
                        <td className="px-5 py-2 text-ink-700">{a.roll_no ?? "—"}</td>
                        <td className="px-5 py-2 text-ink-800">{a.student_name}</td>
                        <td className="px-5 py-2 text-ink-700">{a.admission_no ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            );
          })}
        </div>
      )}
      <Toast message={toast} />
    </>
  );
}

export default function ExamSittingPlanPage() {
  // The hall plans a sitting plan is generated under are kept here too, below
  // the planner (Principal BUG-88); Exam Hall Plan redirects to them.
  const canEdit = usePermissions().can("exams.edit");
  return (
    <div className="w-full space-y-6">
    <ExamFilterCard
      heading="Seating Plan"
      cardTitle="Seating Plan"
      fields={[
        { kind: "select", key: "session", label: "Session", source: "sessions", required: true },
        { kind: "select", key: "class", label: "Class", source: "classes", required: true },
        { kind: "select", key: "section", label: "Section", source: "sections", required: true },
        { kind: "select", key: "sortBy", label: "Sort By", options: SORT_BY, required: true, default: "Name" },
        { kind: "select", key: "hallPlan", label: "Exam Hall Plan", source: "hallPlans" },
        { kind: "select", key: "exam", label: "Exam", source: "exams", required: true },
      ]}
    >
      {({ values, ready }) =>
        ready ? (
          <Planner key={`${values.exam}-${values.section}`} values={values} />
        ) : (
          <Card><p className="py-10 text-center text-sm text-slate-400">Pick a session, class, section and exam to seat the section.</p></Card>
        )
      }
    </ExamFilterCard>
    <HallPlansPanel readOnly={!canEdit} />
    </div>
  );
}
