"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChevronDown, Info, Save, SlidersHorizontal } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSessionNames, useSessionLabel } from "@principal/lib/academics";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// Every status a student row can hold (StudentUpdate.status). The page used to
// offer only Active / Inactive and showed anything else as Inactive, so Save All
// rewrote every graduated and transferred pupil in the class as inactive.
const STATUS_LABELS: Record<string, string> = {
  active: "Active", inactive: "Inactive", graduated: "Graduated", transferred: "Transferred",
};
const STATUSES = Object.values(STATUS_LABELS);
const statusValue = (label: string) =>
  Object.entries(STATUS_LABELS).find(([, l]) => l === label)?.[0] ?? label.toLowerCase();
const statusLabel = (value: string) => STATUS_LABELS[value] ?? value;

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

type Edit = { roll: string; section: string; status: string };

export default function BulkUpdatePage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");
  const [cls, setCls] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  // Rows Save All refused, with why: highlighted, and named in the message.
  const [problems, setProblems] = useState<Record<string, string>>({});

  const queryClient = useQueryClient();
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });

  // The chosen session's classes. Class names repeat every session, so matching
  // the name alone put last year's "Class 8" pupils in this year's table.
  const yearId = useMemo(
    () => (yearsQ.data?.items ?? []).find((y) => y.name === session)?.id ?? null,
    [yearsQ.data, session],
  );
  const sessionClasses = useMemo(
    () => (classesQ.data?.items ?? [])
      .filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId)
      .sort(compareClasses),
    [classesQ.data, yearId],
  );
  const CLASSES = useMemo(() => [...new Set(sessionClasses.map((c) => c.name))], [sessionClasses]);

  // Sections of the chosen class: the students listed, and the Section options,
  // are scoped to it — the whole school never lands in one editable table.
  const classSections = useMemo(() => {
    const classIds = new Set(sessionClasses.filter((c) => c.name === cls).map((c) => c.id));
    return (sectionsQ.data?.items ?? []).filter((s) => classIds.has(s.class_id));
  }, [sessionClasses, sectionsQ.data, cls]);
  const classSectionIds = useMemo(() => new Set(classSections.map((s) => s.id)), [classSections]);
  const sectionNameById = useMemo(() => new Map(classSections.map((s) => [s.id, s.name] as const)), [classSections]);
  const students = useMemo(
    () => (studentsQ.data?.items ?? [])
      .filter((s) => !!s.section_id && classSectionIds.has(s.section_id))
      .sort((a, b) => (sectionNameById.get(a.section_id ?? "") ?? "").localeCompare(sectionNameById.get(b.section_id ?? "") ?? "") || (Number(a.roll_no) || 0) - (Number(b.roll_no) || 0)),
    [studentsQ.data, classSectionIds, sectionNameById],
  );

  // Map the section letter shown in the dropdown (Section.name) to its real id
  // within this class, so an edited section can be persisted as `section_id`.
  const sectionIdByLetter = useMemo(() => {
    const m = new Map<string, string>();
    for (const sec of classSections) if (!m.has(sec.name)) m.set(sec.name, sec.id);
    return m;
  }, [classSections]);
  const sectionOptions = useMemo(() => [...sectionIdByLetter.keys()].sort(), [sectionIdByLetter]);

  useEffect(() => {
    if (!session || !cls) { setLoaded(false); return; }
    const init: Record<string, Edit> = {};
    for (const s of students) {
      init[s.id] = { roll: s.roll_no ?? "", section: sectionNameById.get(s.section_id ?? "") ?? "", status: statusLabel(s.status) };
    }
    setEdits(init);
    setProblems({});
    setLoaded(true);
  }, [session, cls, students, sectionNameById]);
  const setEdit = (id: string, k: keyof Edit, v: string) =>
    setEdits((prev) => {
      const base: Edit = prev[id] ?? { roll: "", section: "", status: "Active" };
      return { ...prev, [id]: { ...base, [k]: v } };
    });

  const nameOf = (s: { first_name: string; last_name?: string | null }) => `${s.first_name} ${s.last_name ?? ""}`.trim();

  /**
   * Roll numbers two rows of the table would share once saved, per section.
   *
   * A roll is unique within a section for a session, and the server refuses the
   * second holder - but rows are saved one by one, so the first was already
   * written: a refused Save All kept half the class's changes and said only
   * "This record conflicts with an existing one". Checked here, nothing is saved
   * until every clash in the table is gone.
   */
  function duplicateRolls(): Record<string, string> {
    const holders = new Map<string, typeof students>();
    for (const s of students) {
      const e = edits[s.id];
      const roll = (e?.roll ?? s.roll_no ?? "").trim();
      if (!roll) continue;
      const section = (e?.section && sectionIdByLetter.get(e.section)) || s.section_id || "";
      const key = `${section}\u0000${roll.toLowerCase()}`;
      holders.set(key, [...(holders.get(key) ?? []), s]);
    }
    const out: Record<string, string> = {};
    for (const [key, list] of holders) {
      if (list.length < 2) continue;
      const roll = key.split("\u0000")[1];
      const section = sectionNameById.get(key.split("\u0000")[0]!) ?? "";
      for (const s of list) {
        const others = list.filter((o) => o.id !== s.id).map(nameOf).join(", ");
        out[s.id] = `Roll ${roll} in section ${section} is also given to ${others}`;
      }
    }
    return out;
  }

  async function saveAll() {
    const clashes = duplicateRolls();
    if (Object.keys(clashes).length) {
      setProblems(clashes);
      const names = students.filter((s) => clashes[s.id]).map(nameOf);
      notify(`Nothing saved: ${names.join(", ")} share a roll number. Give each a different roll and save again.`);
      return;
    }
    setProblems({});
    // Diff each row against its server record; only send the fields that changed.
    const changed = students
      .map((s) => {
        const e = edits[s.id];
        if (!e) return null;
        const body: Record<string, unknown> = {};
        if (e.roll !== (s.roll_no ?? "")) body.roll_no = e.roll;
        const nextStatus = statusValue(e.status);
        if (nextStatus !== s.status) body.status = nextStatus;
        if (e.section) {
          const sid = sectionIdByLetter.get(e.section);
          if (sid && sid !== s.section_id) body.section_id = sid;
        }
        return Object.keys(body).length ? { id: s.id, body } : null;
      })
      .filter((x): x is { id: string; body: Record<string, unknown> } => x !== null);

    if (changed.length === 0) {
      notify("No changes to save");
      return;
    }

    setBusy(true);
    try {
      // Every row is tried and each answer kept, so a refusal names its student
      // and the rows that did save are not left to be guessed at.
      const results = await Promise.allSettled(changed.map((c) => api.updateStudent(c.id, c.body)));
      await queryClient.invalidateQueries({ queryKey: ["students"] });
      const failed: Record<string, string> = {};
      results.forEach((r, i) => {
        if (r.status === "rejected") {
          failed[changed[i]!.id] = r.reason instanceof Error ? r.reason.message : "Could not save";
        }
      });
      setProblems(failed);
      const saved = changed.length - Object.keys(failed).length;
      const byId = new Map(students.map((s) => [s.id, s] as const));
      const failedNames = Object.keys(failed).map((id) => (byId.get(id) ? nameOf(byId.get(id)!) : id));
      if (!failedNames.length) notify(`${saved} student${saved === 1 ? "" : "s"} updated`);
      else notify(`${saved} saved; not saved: ${failedNames.join(", ")} (see the highlighted rows)`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Bulk Edit"}</PageTitle>

      {/* Filter */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><SlidersHorizontal className="h-4 w-4 text-brand-600" /> Bulk Edit</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <div><Lbl req>Session</Lbl><Sel value={session} onChange={setSession} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select…" /></div>
          <div><Lbl req>Class</Lbl><Sel value={cls} onChange={setCls} options={CLASSES} placeholder="Select…" /></div>
        </div>
      </section>

      {!loaded ? (
        <div className="flex items-start gap-3 rounded-xl border border-brand-100 bg-brand-50/60 px-4 py-3 text-sm text-brand-800">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          Select a <span className="font-semibold">Session</span> and <span className="font-semibold">Class</span> to edit the student list.
        </div>
      ) : (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-ink-900">Editing <span className="font-normal text-slate-400">· {cls} · {session}</span></h2>
            <button onClick={saveAll} disabled={students.length === 0 || busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-40">
              <Save className="h-4 w-4" /> {busy ? "Saving…" : "Save All"}
            </button>
          </div>

          {students.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">No students in {cls}.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3 w-40">Roll No.</th>
                    <th className="px-4 py-3 w-44">Section</th>
                    <th className="px-4 py-3 w-44">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => {
                    const e = edits[s.id] ?? { roll: s.roll_no ?? "", section: "", status: statusLabel(s.status) };
                    const problem = problems[s.id];
                    return (
                      <tr key={s.id} data-problem={problem ? "true" : undefined} className={`border-b border-slate-50 last:border-0 ${problem ? "bg-rose-50" : "hover:bg-slate-50/60"}`}>
                        <td className="px-4 py-3 font-medium text-ink-800">
                          {nameOf(s)}
                          {problem && <p className="mt-0.5 text-xs font-normal text-rose-600">{problem}</p>}
                        </td>
                        <td className="px-4 py-3">
                          <input value={e.roll} onChange={(ev) => setEdit(s.id, "roll", ev.target.value)} placeholder="Roll" aria-invalid={problem ? true : undefined} className={`${inp} ${problem ? "border-rose-300" : ""}`} />
                        </td>
                        <td className="px-4 py-3">
                          <Sel value={e.section} onChange={(v) => setEdit(s.id, "section", v)} options={sectionOptions} placeholder="Section" />
                        </td>
                        <td className="px-4 py-3">
                          <Sel value={e.status} onChange={(v) => setEdit(s.id, "status", v)} options={STATUSES} placeholder="Status" />
                        </td>
                      </tr>
                    );
                  })}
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
