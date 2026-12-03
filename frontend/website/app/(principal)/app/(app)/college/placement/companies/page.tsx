"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PlacementCompany } from "@skolar/api";
import { Plus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** The companies that recruit from the college, with a contact for each. */
export default function PlacementCompaniesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["college", "companies"], queryFn: api.placementCompanies });
  const [editing, setEditing] = useState<PlacementCompany | "new" | null>(null);
  return (
    <div className="w-full space-y-5">
      <Heading title="Recruiting Companies"
        action={<button type="button" onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Add company</button>} />
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : !(q.data ?? []).length ? <p className="py-6 text-center text-sm text-slate-500">No companies yet.</p> : (
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Company</th><th className="px-3 py-3">Contact</th><th className="px-3 py-3 text-right">Drives</th><th className="px-3 py-3 text-right">Hired</th><th className="rounded-r-xl px-3 py-3" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(q.data ?? []).map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2"><span className="font-medium text-ink-900">{c.name}</span><span className="block text-xs text-slate-400">{[c.sector, c.website].filter(Boolean).join(" · ")}</span></td>
                  <td className="px-3 py-2 text-slate-600">{[c.contact_name, c.contact_email, c.contact_phone].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.drives}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.hires}</td>
                  <td className="px-3 py-2 text-right"><button type="button" onClick={() => setEditing(c)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {editing && <CompanyForm c={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); qc.invalidateQueries({ queryKey: ["college", "companies"] }); notify(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function CompanyForm({ c, onClose, onDone }: { c: PlacementCompany | null; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState({ name: c?.name ?? "", sector: c?.sector ?? "", website: c?.website ?? "", contact_name: c?.contact_name ?? "", contact_email: c?.contact_email ?? "", contact_phone: c?.contact_phone ?? "", notes: c?.notes ?? "" });
  const [err, setErr] = useState("");
  const m = useMutation({ mutationFn: () => api.savePlacementCompany({ ...f, sector: f.sector || null, website: f.website || null, contact_name: f.contact_name || null,
    contact_email: f.contact_email || null, contact_phone: f.contact_phone || null, notes: f.notes || null }, c?.id),
    onSuccess: (r) => onDone(`${r.name} ${c ? "saved" : "added"}`), onError: (e) => setErr(errText(e, "Could not save")) });
  const field = (k: keyof typeof f, label: string, ph = "") => <Field label={label}><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} placeholder={ph} className={inp} /></Field>;
  return (
    <CollegeModal title={c ? c.name : "Add a company"} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {field("name", "Name", "Infosys")}{field("sector", "Sector", "IT services")}{field("website", "Website")}{field("contact_name", "Contact person")}
        {field("contact_email", "Contact email")}{field("contact_phone", "Contact phone")}
        <div className="sm:col-span-2">{field("notes", "Notes")}</div>
      </div>
      {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={f.name.trim().length < 2 || m.isPending} onClick={() => m.mutate()} className={btnPrimary}>Save</button>
      </div>
    </CollegeModal>
  );
}
