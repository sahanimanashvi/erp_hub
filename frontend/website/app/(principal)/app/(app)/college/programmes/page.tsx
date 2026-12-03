"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CollegeBranch, type CollegeProgramme, type ProgrammeLevel } from "@skolar/api";
import { Plus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** The programmes the college teaches (B.Sc, B.Com, B.Tech, MBA…) and the branches within each. */

const LEVEL_LABEL: Record<ProgrammeLevel, string> = { ug: "Undergraduate", pg: "Postgraduate", diploma: "Diploma", certificate: "Certificate", phd: "Doctoral" };

export default function CollegeProgrammesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [editing, setEditing] = useState<CollegeProgramme | "new" | null>(null);
  const [branch, setBranch] = useState<{ p: CollegeProgramme; b: CollegeBranch | null } | null>(null);
  const done = (m: string) => { notify(m); qc.invalidateQueries({ queryKey: ["college"] }); };
  return (
    <div className="w-full space-y-5">
      <Heading title="Programmes & Branches"
        action={<button type="button" onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Add programme</button>} />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (q.data ?? []).length === 0 ? (
        <Panel><p className="py-8 text-center text-sm text-slate-500">No programmes yet.</p></Panel>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {(q.data ?? []).map((p) => (
            <div key={p.id} className={`rounded-2xl border border-slate-100 bg-white p-5 shadow-sm ${p.active ? "" : "opacity-60"}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-500">{p.department ?? "No department"} · {LEVEL_LABEL[p.level]}</p>
                  <p className="text-lg font-bold text-ink-900">{p.name}</p>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{p.code}</span>{p.degree ? ` · ${p.degree}` : ""} · {p.duration_years} years, {p.total_semesters} semesters{p.intake ? ` · intake ${p.intake}` : ""}{p.regulation ? ` · ${p.regulation}` : ""}
                  </p>
                </div>
                <button type="button" onClick={() => setEditing(p)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Edit</button>
              </div>
              <p className="mt-3 text-xs text-slate-500">{p.active_batches} batches running · {p.students} students</p>
              <div className="mt-3 border-t border-slate-50 pt-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-500">Branches</p>
                  <button type="button" onClick={() => setBranch({ p, b: null })} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"><Plus className="h-3.5 w-3.5" /> Branch</button>
                </div>
                {p.branches.length === 0 ? <p className="mt-1 text-xs text-slate-400">None (the programme has no specialisations).</p> : (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {p.branches.map((b) => (
                      <li key={b.id}>
                        <button type="button" onClick={() => setBranch({ p, b })} className={`rounded-lg border px-2.5 py-1 text-xs ${b.active ? "border-slate-200 text-ink-800" : "border-dashed border-slate-200 text-slate-400"} hover:border-brand-300`}>
                          <b className="font-mono">{b.code}</b> {b.name}{b.intake ? ` · ${b.intake}` : ""}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <ProgrammeForm p={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); done(m); }} />}
      {branch && <BranchForm {...branch} onClose={() => setBranch(null)} onDone={(m) => { setBranch(null); done(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function ProgrammeForm({ p, onClose, onDone }: { p: CollegeProgramme | null; onClose: () => void; onDone: (m: string) => void }) {
  const depts = useQuery({ queryKey: ["college", "departments"], queryFn: api.collegeDepartments });
  const [f, setF] = useState({
    name: p?.name ?? "", code: p?.code ?? "", department_id: p?.department_id ?? "", level: (p?.level ?? "ug") as ProgrammeLevel, degree: p?.degree ?? "",
    duration_years: String(p?.duration_years ?? 3), total_semesters: String(p?.total_semesters ?? ""), intake: p?.intake ? String(p.intake) : "", regulation: p?.regulation ?? "", active: p?.active ?? true,
  });
  const [err, setErr] = useState("");
  const years = Number(f.duration_years) || 3;
  const save = useMutation({
    mutationFn: () => api.saveCollegeProgramme({
      name: f.name.trim(), code: f.code.trim(), department_id: f.department_id || null, level: f.level, degree: f.degree.trim() || null,
      duration_years: years, total_semesters: Number(f.total_semesters) || years * 2, intake: f.intake ? Number(f.intake) : null, regulation: f.regulation.trim() || null, active: f.active,
    }, p?.id),
    onSuccess: () => onDone(p ? `${f.name} saved` : `${f.name} added`),
    onError: (e) => setErr(errText(e, "Could not save")),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <CollegeModal title={p ? p.name : "Add a programme"} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2"><Field label="Programme"><input value={f.name} onChange={set("name")} maxLength={160} placeholder="B.Sc Computer Science" className={inp} /></Field></div>
        <Field label="Code"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} maxLength={20} placeholder="BSCCS" className={inp} /></Field>
        <Field label="Department">
          <select value={f.department_id} onChange={set("department_id")} className={inp}>
            <option value="">None</option>
            {(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Level">
          <select value={f.level} onChange={set("level")} className={inp}>{(Object.keys(LEVEL_LABEL) as ProgrammeLevel[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}</select>
        </Field>
        <Field label="Degree"><input value={f.degree} onChange={set("degree")} maxLength={40} placeholder="B.Sc" className={inp} /></Field>
        <Field label="Years"><input type="number" min={1} max={7} value={f.duration_years} onChange={set("duration_years")} className={inp} /></Field>
        <Field label="Semesters" hint={`Blank: ${years * 2}`}><input type="number" min={1} max={14} value={f.total_semesters} onChange={set("total_semesters")} className={inp} /></Field>
        <Field label="Intake (seats)"><input type="number" min={0} value={f.intake} onChange={set("intake")} className={inp} /></Field>
        <div className="sm:col-span-2"><Field label="Regulation / scheme"><input value={f.regulation} onChange={set("regulation")} maxLength={60} placeholder="R2023 / CBCS" className={inp} /></Field></div>
        <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Offered</label>
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || f.name.trim().length < 2 || !f.code.trim()} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
      </div>
    </CollegeModal>
  );
}

function BranchForm({ p, b, onClose, onDone }: { p: CollegeProgramme; b: CollegeBranch | null; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState({ name: b?.name ?? "", code: b?.code ?? "", intake: b?.intake ? String(b.intake) : "", active: b?.active ?? true });
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: () => api.saveCollegeBranch({ name: f.name.trim(), code: f.code.trim(), intake: f.intake ? Number(f.intake) : null, active: f.active }, p.id, b?.id),
    onSuccess: () => onDone(`${f.name} ${b ? "saved" : "added"} to ${p.code}`),
    onError: (e) => setErr(errText(e, "Could not save")),
  });
  return (
    <CollegeModal compact title={b ? b.name : `Add a branch to ${p.name}`} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2"><Field label="Branch"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={120} placeholder="Artificial Intelligence" className={inp} /></Field></div>
        <Field label="Code"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} maxLength={20} placeholder="AI" className={inp} /></Field>
        <Field label="Intake"><input type="number" min={0} value={f.intake} onChange={(e) => setF({ ...f, intake: e.target.value })} className={inp} /></Field>
        <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Offered</label>
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !f.name.trim() || !f.code.trim()} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
      </div>
    </CollegeModal>
  );
}
