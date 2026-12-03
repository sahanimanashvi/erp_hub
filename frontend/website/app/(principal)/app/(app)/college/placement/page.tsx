"use client";

import { useEffect, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApplicationStatus, type DriveStatus, type PlacementDrive, type PlacementDriveInput } from "@skolar/api";
import { FileSpreadsheet, Pencil, Plus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

const DRIVE_TONE: Record<DriveStatus, string> = { open: "bg-emerald-50 text-emerald-700", closed: "bg-slate-100 text-slate-600", completed: "bg-sky-50 text-sky-700" };
const APP_TONE: Record<ApplicationStatus, string> = {
  applied: "border-slate-200", shortlisted: "border-amber-300 bg-amber-50", selected: "border-emerald-300 bg-emerald-50", rejected: "border-rose-200 bg-rose-50", withdrawn: "border-slate-200 bg-slate-50",
};

/** Placement drives: post a company's drive with who may apply, then shortlist, select (with the offer) or reject. */
export default function PlacementDrivesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const drives = useQuery({ queryKey: ["college", "drives"], queryFn: api.placementDrives });
  const [open, setOpen] = useState("");
  useEffect(() => { if (!open && drives.data?.length) setOpen(drives.data[0]!.id); }, [open, drives.data]);
  const [editing, setEditing] = useState<PlacementDrive | "new" | null>(null);
  const done = (m: string) => { qc.invalidateQueries({ queryKey: ["college"] }); notify(m); };
  return (
    <div className="w-full space-y-5">
      <Heading title="Placement Drives"
        action={<div className="flex gap-2"><Link href="/college/placement/companies" className={btnGhost}>Companies</Link><button type="button" onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Post a drive</button></div>} />
      {drives.isLoading ? <Loading /> : drives.isError ? <Failed error={drives.error} /> : !(drives.data ?? []).length ? (
        <Panel><p className="py-6 text-center text-sm text-slate-500">No drives yet. Add the recruiting companies, then post a drive.</p></Panel>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[1fr_1.6fr]">
          <Panel title="Drives">
            <ul className="divide-y divide-slate-100">
              {(drives.data ?? []).map((d) => (
                <li key={d.id}>
                  <button type="button" onClick={() => setOpen(d.id)} className={`w-full rounded-xl px-3 py-2.5 text-left ${open === d.id ? "bg-brand-50/60" : "hover:bg-slate-50"}`}>
                    <div className="flex items-center justify-between gap-2"><span className="font-semibold text-ink-900">{d.company}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${DRIVE_TONE[d.status]}`}>{d.status}</span></div>
                    <p className="text-sm text-slate-600">{d.role}{d.ctc_lpa ? ` · ${d.ctc_lpa} LPA` : ""}</p>
                    <p className="text-xs text-slate-400">{d.drive_date ? fmtDay(d.drive_date) : "Date to be set"} · {d.applicants} applied · {d.selected} selected</p>
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
          {open && <DriveDetail id={open} onEdit={(d) => setEditing(d)} notify={done} />}
        </div>
      )}
      {editing && <DriveForm d={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(m, id) => { setEditing(null); if (id) setOpen(id); done(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function DriveDetail({ id, onEdit, notify }: { id: string; onEdit: (d: PlacementDrive) => void; notify: (m: string) => void }) {
  const q = useQuery({ queryKey: ["college", "drive", id], queryFn: () => api.placementDrive(id) });
  const upd = useMutation({
    mutationFn: ({ app, status, offer }: { app: string; status: Exclude<ApplicationStatus, "withdrawn">; offer?: number | null }) => api.updatePlacementApplication(app, { status, offer_ctc_lpa: offer ?? null }),
    onSuccess: (r) => notify(`Marked ${r.status}${r.offer_ctc_lpa ? ` at ${r.offer_ctc_lpa} LPA` : ""}`), onError: (e) => notify(errText(e, "Could not update")),
  });
  const [offers, setOffers] = useState<Record<string, string>>({});
  const d = q.data;
  if (q.isLoading) return <Loading />;
  if (q.isError || !d) return <Failed error={q.error} />;
  return (
    <Panel title={`${d.company} · ${d.role}`}
      action={<div className="flex gap-2">
        {d.applications.length > 0 && <button type="button" className={btnGhost} onClick={() => downloadCsv(`applicants-${d.company}-${d.role}`, ["Student", "Reg no", "Programme", "Batch", "CGPA", "Backlogs", "Status", "Offer (LPA)"],
          d.applications.map((a) => [a.name, a.university_reg_no ?? a.admission_no ?? "", a.programme ?? "", a.batch ?? "", a.cgpa ?? "", a.backlogs, a.status, a.offer_ctc_lpa ?? ""]))}><FileSpreadsheet className="h-4 w-4" /> Excel</button>}
        <button type="button" onClick={() => onEdit(d)} className={btnGhost}><Pencil className="h-4 w-4" /> Edit</button>
      </div>}>
      <p className="mb-3 text-sm text-slate-600">
        {[d.ctc_lpa ? `${d.ctc_lpa} LPA` : null, d.location, d.drive_date ? `on ${fmtDay(d.drive_date)}` : null, d.apply_by ? `apply by ${fmtDay(d.apply_by)}` : null].filter(Boolean).join(" · ")}
        <span className="block text-xs text-slate-500">Eligibility: {[d.min_cgpa !== null ? `CGPA ${d.min_cgpa}+` : null, d.max_backlogs !== null ? `at most ${d.max_backlogs} backlog${d.max_backlogs === 1 ? "" : "s"}` : null, d.programme_ids.length ? `${d.programme_ids.length} programme${d.programme_ids.length === 1 ? "" : "s"}` : "all programmes"].filter(Boolean).join(", ")}</span>
      </p>
      {d.applications.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody has applied yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Student</th><th className="px-2 py-3 text-right">CGPA</th><th className="px-2 py-3 text-right">Backlogs</th><th className="px-2 py-3">Status</th><th className="rounded-r-xl px-2 py-3">Offer (LPA)</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.applications.map((a) => (
                <tr key={a.id}>
                  <td className="px-3 py-2"><span className="font-medium text-ink-900">{a.name}</span><span className="block text-xs text-slate-400">{a.programme} · {a.batch}</span></td>
                  <td className="px-2 py-2 text-right tabular-nums">{a.cgpa?.toFixed(2) ?? "—"}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{a.backlogs}</td>
                  <td className="px-2 py-2">
                    {a.status === "withdrawn" ? <span className="text-xs text-slate-400">Withdrawn</span> : (
                      <select value={a.status} aria-label={`${a.name} status`} disabled={upd.isPending}
                        onChange={(e) => upd.mutate({ app: a.id, status: e.target.value as Exclude<ApplicationStatus, "withdrawn">, offer: offers[a.id] ? Number(offers[a.id]) : null })}
                        className={`h-9 rounded-lg border px-2 text-xs font-semibold ${APP_TONE[a.status]}`}>
                        {(["applied", "shortlisted", "selected", "rejected"] as const).map((s) => <option key={s} value={s}>{s[0]!.toUpperCase() + s.slice(1)}</option>)}
                      </select>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {a.status === "selected" ? <b className="tabular-nums text-emerald-700">{a.offer_ctc_lpa ?? "—"}</b> : a.status !== "withdrawn" && a.status !== "rejected" ? (
                      <input value={offers[a.id] ?? ""} onChange={(e) => setOffers({ ...offers, [a.id]: e.target.value })} inputMode="decimal" placeholder={d.ctc_lpa ? String(d.ctc_lpa) : "—"}
                        aria-label={`${a.name} offer`} title="The offer if selected; blank uses the drive's CTC" className="h-9 w-20 rounded-lg border border-slate-200 px-2 text-right text-xs tabular-nums" />
                    ) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function DriveForm({ d, onClose, onDone }: { d: PlacementDrive | null; onClose: () => void; onDone: (m: string, id?: string) => void }) {
  const companies = useQuery({ queryKey: ["college", "companies"], queryFn: api.placementCompanies });
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [f, setF] = useState({
    company_id: d?.company_id ?? "", role: d?.role ?? "", ctc_lpa: d?.ctc_lpa?.toString() ?? "", location: d?.location ?? "", drive_date: d?.drive_date ?? "", apply_by: d?.apply_by ?? "",
    min_cgpa: d?.min_cgpa?.toString() ?? "", max_backlogs: d?.max_backlogs?.toString() ?? "", programme_ids: d?.programme_ids ?? [], description: d?.description ?? "", status: d?.status ?? ("open" as DriveStatus),
  });
  const [err, setErr] = useState("");
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const body = (): PlacementDriveInput => ({ company_id: f.company_id, role: f.role.trim(), ctc_lpa: num(f.ctc_lpa), location: f.location || null, drive_date: f.drive_date || null,
    apply_by: f.apply_by || null, min_cgpa: num(f.min_cgpa), max_backlogs: num(f.max_backlogs), programme_ids: f.programme_ids, description: f.description || null, status: f.status });
  const m = useMutation({ mutationFn: () => api.savePlacementDrive(body(), d?.id),
    onSuccess: (r) => onDone(d ? "Drive saved" : `Drive posted; ${r.notified ?? 0} eligible student${r.notified === 1 ? "" : "s"} told`, r.id), onError: (e) => setErr(errText(e, "Could not save")) });
  const bad = [f.ctc_lpa, f.min_cgpa, f.max_backlogs].some((v) => v.trim() !== "" && Number.isNaN(Number(v)));
  return (
    <CollegeModal title={d ? `${d.company} · ${d.role}` : "Post a placement drive"} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Company">
          <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })} className={inp}>
            <option value="">{(companies.data ?? []).length ? "Choose…" : "Add a company first"}</option>
            {(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Role"><input value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} maxLength={160} placeholder="Systems Engineer" className={inp} /></Field>
        <Field label="CTC (lakh a year)"><input inputMode="decimal" value={f.ctc_lpa} onChange={(e) => setF({ ...f, ctc_lpa: e.target.value })} placeholder="6.5" className={inp} /></Field>
        <Field label="Location"><input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} maxLength={120} placeholder="Pune" className={inp} /></Field>
        <Field label="Drive date"><input type="date" value={f.drive_date} onChange={(e) => setF({ ...f, drive_date: e.target.value })} className={inp} /></Field>
        <Field label="Apply by"><input type="date" value={f.apply_by} onChange={(e) => setF({ ...f, apply_by: e.target.value })} className={inp} /></Field>
        <Field label="Minimum CGPA" hint="Blank: no minimum"><input inputMode="decimal" value={f.min_cgpa} onChange={(e) => setF({ ...f, min_cgpa: e.target.value })} className={inp} /></Field>
        <Field label="Most backlogs" hint="Blank: no limit"><input inputMode="numeric" value={f.max_backlogs} onChange={(e) => setF({ ...f, max_backlogs: e.target.value })} className={inp} /></Field>
        <div className="sm:col-span-2">
          <div role="group" aria-labelledby="drive-open-to">
            <p id="drive-open-to" className="mb-1.5 text-sm font-medium text-ink-700">Open to <span className="font-normal text-slate-400">· none chosen: every programme</span></p>
            <div className="flex flex-wrap gap-2">
              {(progs.data ?? []).map((p) => {
                const on = f.programme_ids.includes(p.id);
                return <button key={p.id} type="button" aria-pressed={on} onClick={() => setF({ ...f, programme_ids: on ? f.programme_ids.filter((x) => x !== p.id) : [...f.programme_ids, p.id] })}
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600"}`}>{p.name}</button>;
              })}
            </div>
          </div>
        </div>
        <div className="sm:col-span-2"><Field label="About the role"><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={3} maxLength={4000} className={`${inp} h-auto py-2`} /></Field></div>
        {d && <Field label="Status"><select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as DriveStatus })} className={inp}><option value="open">Open</option><option value="closed">Closed to applications</option><option value="completed">Completed</option></select></Field>}
      </div>
      {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={!f.company_id || f.role.trim().length < 2 || bad || m.isPending} onClick={() => m.mutate()} className={btnPrimary}>{d ? "Save" : "Post drive"}</button>
      </div>
    </CollegeModal>
  );
}
