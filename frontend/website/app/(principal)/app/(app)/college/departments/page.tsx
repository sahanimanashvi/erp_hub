"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CollegeDepartment } from "@skolar/api";
import { Plus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** Teaching departments (Physics, Commerce…) and who heads each. */
export default function CollegeDepartmentsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["college", "departments"], queryFn: api.collegeDepartments });
  const [editing, setEditing] = useState<CollegeDepartment | "new" | null>(null);
  return (
    <div className="w-full space-y-5">
      <Heading title="Departments"
        action={<button type="button" onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Add department</button>} />
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (q.data ?? []).length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No departments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Department</th><th className="px-3 py-3">Code</th><th className="px-3 py-3">Head (HOD)</th>
                  <th className="px-3 py-3 text-right">Programmes</th><th className="rounded-r-xl px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(q.data ?? []).map((d) => (
                  <tr key={d.id} className={d.active ? "" : "opacity-60"}>
                    <td className="px-3 py-2.5"><span className="font-medium text-ink-900">{d.name}</span>{d.description && <span className="block text-xs text-slate-400">{d.description}</span>}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">{d.code}</td>
                    <td className="px-3 py-2.5">{d.hod ?? <span className="text-slate-400">Not set</span>}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{d.programmes}</td>
                    <td className="px-3 py-2.5 text-right"><button type="button" onClick={() => setEditing(d)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing && <DepartmentForm d={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); notify(m); qc.invalidateQueries({ queryKey: ["college"] }); }} />}
      <Toast message={toast} />
    </div>
  );
}

function DepartmentForm({ d, onClose, onDone }: { d: CollegeDepartment | null; onClose: () => void; onDone: (m: string) => void }) {
  const staff = useQuery({ queryKey: ["staff-all"], queryFn: api.staff, staleTime: 60_000 });
  const [f, setF] = useState({ name: d?.name ?? "", code: d?.code ?? "", hod_staff_id: d?.hod_staff_id ?? "", description: d?.description ?? "", active: d?.active ?? true });
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: () => api.saveCollegeDepartment({ ...f, name: f.name.trim(), code: f.code.trim(), hod_staff_id: f.hod_staff_id || null, description: f.description.trim() || null }, d?.id),
    onSuccess: () => onDone(d ? `${f.name} saved` : `${f.name} added`),
    onError: (e) => setErr(errText(e, "Could not save")),
  });
  return (
    <CollegeModal title={d ? d.name : "Add a department"} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={120} placeholder="Computer Science" className={inp} /></Field>
        <Field label="Code"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} maxLength={20} placeholder="CS" className={inp} /></Field>
        <div className="sm:col-span-2">
          <Field label="Head of department">
            <select value={f.hod_staff_id} onChange={(e) => setF({ ...f, hod_staff_id: e.target.value })} className={inp}>
              <option value="">Not set</option>
              {(staff.data?.items ?? []).filter((s) => s.status === "active").map((s) => <option key={s.id} value={s.id}>{s.first_name} {s.last_name ?? ""} · {s.designation}</option>)}
            </select>
          </Field>
        </div>
        <div className="sm:col-span-2"><Field label="Description"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={1000} className={inp} /></Field></div>
        <label className="flex items-center gap-2 text-sm text-ink-800"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use</label>
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || f.name.trim().length < 2 || !f.code.trim()} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
      </div>
    </CollegeModal>
  );
}
