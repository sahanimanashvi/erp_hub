"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CollegeCourse, type CollegeExaminer, type ExaminerRole, type ExaminerStatus } from "@skolar/api";
import { FileSpreadsheet, Plus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

const ROLES: Array<{ key: ExaminerRole; label: string }> = [
  { key: "paper_setter", label: "Paper setter" }, { key: "moderator", label: "Moderator" }, { key: "internal_examiner", label: "Internal examiner" },
  { key: "external_examiner", label: "External examiner" }, { key: "evaluator", label: "Evaluator" },
];
const TONE: Record<ExaminerStatus, string> = {
  invited: "border-slate-200 bg-white text-slate-700", accepted: "border-emerald-200 bg-emerald-50 text-emerald-800",
  declined: "border-rose-200 bg-rose-50 text-rose-700 line-through", completed: "border-sky-200 bg-sky-50 text-sky-800",
};

/**
 * Examiners: for an exam session, who sets, moderates, examines and evaluates each course. Staff are told of their
 * duty and accept or decline it in the staff portal; an external examiner always comes from outside the college.
 */
export default function ExaminersPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const sessions = useQuery({ queryKey: ["college", "examiner-sessions"], queryFn: api.examinerSessions });
  const [session, setSession] = useState("");
  const [newSession, setNewSession] = useState("");
  useEffect(() => { if (!session && sessions.data?.length) setSession(sessions.data[0]!.session); }, [session, sessions.data]);
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [programme, setProgramme] = useState("");
  useEffect(() => { if (!programme && progs.data?.length) setProgramme(progs.data[0]!.id); }, [programme, progs.data]);
  const courses = useQuery({ queryKey: ["college", "courses", programme, undefined], queryFn: () => api.collegeCourses(programme), enabled: !!programme });
  const list = useQuery({ queryKey: ["college", "examiners", session], queryFn: () => api.examiners(session), enabled: !!session });
  const [appointing, setAppointing] = useState<{ course: CollegeCourse; role: ExaminerRole } | null>(null);
  const [editing, setEditing] = useState<CollegeExaminer | null>(null);
  const done = (m: string) => { qc.invalidateQueries({ queryKey: ["college"] }); notify(m); };
  const sessionNames = (sessions.data ?? []).map((s) => s.session);
  const appointments = list.data ?? [];

  return (
    <div className="w-full space-y-5">
      <Heading title="Examiners"
        action={appointments.length ? (
          <button type="button" className={btnGhost} onClick={() => downloadCsv(`examiners-${session}`, ["Course", "Title", "Programme", "Role", "Name", "Institution", "Email", "Phone", "Status", "Fee"],
            appointments.map((a) => [a.code, a.title, a.programme, a.role_label, a.name, a.institution ?? (a.external ? "" : "This college"), a.email ?? "", a.phone ?? "", a.status, a.fee ?? ""]))}>
            <FileSpreadsheet className="h-4 w-4" /> Appointment list
          </button>
        ) : undefined} />
      <Panel>
        <div className="grid gap-3 lg:grid-cols-3">
          <Field label="Exam session">
            <select value={session} onChange={(e) => setSession(e.target.value)} className={inp}>
              {!sessionNames.length && <option value="">{sessions.isLoading ? "Loading…" : "No session yet: start one"}</option>}
              {sessionNames.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Field label="Start a new session" hint="e.g. End-semester exams, November 2026">
                <input value={newSession} onChange={(e) => setNewSession(e.target.value)} maxLength={120} placeholder="End-semester exams, November 2026" className={inp} />
              </Field>
            </div>
            <button type="button" disabled={newSession.trim().length < 3} onClick={() => { setSession(newSession.trim()); setNewSession(""); }} className={`${btnGhost} mt-7`}>Use</button>
          </div>
          <Field label="Programme">
            <select value={programme} onChange={(e) => setProgramme(e.target.value)} className={inp}>
              {(progs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>
      </Panel>
      {!session ? <Panel><p className="py-6 text-center text-sm text-slate-500">Start an exam session to appoint examiners for it.</p></Panel>
        : courses.isLoading || list.isLoading ? <Loading /> : courses.isError ? <Failed error={courses.error} /> : (
        <Panel title={session}>
          {(courses.data ?? []).length === 0 ? <p className="py-6 text-center text-sm text-slate-500">This programme has no courses yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Course</th>{ROLES.map((r, i) => <th key={r.key} className={`px-2 py-3 ${i === ROLES.length - 1 ? "rounded-r-xl" : ""}`}>{r.label}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(courses.data ?? []).map((c) => (
                    <tr key={c.id} className="align-top">
                      <td className="px-3 py-2"><b className="font-mono text-xs">{c.code}</b> <span className="text-ink-900">{c.title}</span><span className="block text-xs text-slate-400">Semester {c.semester_no}</span></td>
                      {ROLES.map((r) => (
                        <td key={r.key} className="px-2 py-2">
                          <div className="flex flex-col items-start gap-1">
                            {appointments.filter((a) => a.course_id === c.id && a.role === r.key).map((a) => (
                              <button key={a.id} type="button" onClick={() => setEditing(a)} title={`${a.status}${a.institution ? ` · ${a.institution}` : ""}`}
                                className={`max-w-[11rem] truncate rounded-lg border px-2 py-0.5 text-xs font-medium ${TONE[a.status]}`}>{a.name}</button>
                            ))}
                            <button type="button" onClick={() => setAppointing({ course: c, role: r.key })} aria-label={`Appoint ${r.label} for ${c.code}`}
                              className="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"><Plus className="h-3.5 w-3.5" /> Add</button>
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">Grey: invited · green: accepted · blue: completed · struck out: declined. Click a name to change it.</p>
        </Panel>
      )}
      {appointing && <AppointModal session={session} {...appointing} onClose={() => setAppointing(null)} onDone={(m) => { setAppointing(null); done(m); }} />}
      {editing && <EditModal a={editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); done(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function AppointModal({ session, course, role, onClose, onDone }: { session: string; course: CollegeCourse; role: ExaminerRole; onClose: () => void; onDone: (m: string) => void }) {
  const staff = useQuery({ queryKey: ["staff"], queryFn: api.staff });
  const [external, setExternal] = useState(role === "external_examiner");
  const [staffId, setStaffId] = useState("");
  const [x, setX] = useState({ name: "", institution: "", email: "", phone: "" });
  const [fee, setFee] = useState("");
  const [err, setErr] = useState("");
  const label = ROLES.find((r) => r.key === role)!.label;
  const m = useMutation({
    mutationFn: () => api.appointExaminer({ session, course_id: course.id, role, staff_id: external ? null : staffId,
      external: external ? { name: x.name.trim(), institution: x.institution || null, email: x.email || null, phone: x.phone || null } : null, fee: fee ? Number(fee) : null }),
    onSuccess: (a) => onDone(`${a.name} appointed ${label.toLowerCase()} for ${course.code}`), onError: (e) => setErr(errText(e, "Could not appoint")),
  });
  const ok = external ? x.name.trim().length >= 2 : !!staffId;
  return (
    <CollegeModal title={`${label} · ${course.code} ${course.title}`} sub={session} onClose={onClose}>
      <div className="mt-4 space-y-3">
        {role !== "external_examiner" && (
          <div className="flex gap-2 text-sm">
            {[["From this college", false], ["From outside", true]].map(([t, v]) => (
              <button key={String(v)} type="button" aria-pressed={external === v} onClick={() => setExternal(v as boolean)}
                className={`rounded-full border px-3 py-1 font-medium ${external === v ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600"}`}>{t as string}</button>
            ))}
          </div>
        )}
        {!external ? (
          <Field label="Staff member">
            <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className={inp}>
              <option value="">Choose…</option>
              {(staff.data?.items ?? []).filter((s) => s.status === "active").map((s) => <option key={s.id} value={s.id}>{s.first_name} {s.last_name ?? ""} · {s.designation}</option>)}
            </select>
          </Field>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><input value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} maxLength={160} placeholder="Dr. Kavita Rao" className={inp} /></Field>
            <Field label="Institution"><input value={x.institution} onChange={(e) => setX({ ...x, institution: e.target.value })} maxLength={200} placeholder="St. Xavier's College" className={inp} /></Field>
            <Field label="Email"><input type="email" value={x.email} onChange={(e) => setX({ ...x, email: e.target.value })} maxLength={160} className={inp} /></Field>
            <Field label="Phone"><input value={x.phone} onChange={(e) => setX({ ...x, phone: e.target.value })} maxLength={30} className={inp} /></Field>
          </div>
        )}
        <Field label="Fee (₹)" hint="Optional"><input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} className={inp} /></Field>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={!ok || (!!fee && Number.isNaN(Number(fee))) || m.isPending} onClick={() => m.mutate()} className={btnPrimary}>Appoint</button>
        </div>
      </div>
    </CollegeModal>
  );
}

function EditModal({ a, onClose, onDone }: { a: CollegeExaminer; onClose: () => void; onDone: (m: string) => void }) {
  const [statusValue, setStatusValue] = useState<ExaminerStatus>(a.status);
  const [fee, setFee] = useState(a.fee === null ? "" : String(a.fee));
  const [err, setErr] = useState("");
  const save = useMutation({ mutationFn: () => api.updateExaminer(a.id, { status: statusValue, fee: fee ? Number(fee) : null }), onSuccess: () => onDone(`${a.name}: saved`),
    onError: (e) => setErr(errText(e, "Could not save")) });
  const del = useMutation({ mutationFn: () => api.removeExaminer(a.id), onSuccess: () => onDone(`${a.name} removed from ${a.code}`), onError: (e) => setErr(errText(e, "Could not remove")) });
  return (
    <CollegeModal compact title={`${a.name} · ${a.role_label}`} sub={`${a.code} ${a.title} · ${a.session}`} onClose={onClose}>
      <div className="mt-4 space-y-3">
        {a.external && <p className="text-sm text-slate-600">{[a.institution, a.email, a.phone].filter(Boolean).join(" · ") || "From outside the college"}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Status">
            <select value={statusValue} onChange={(e) => setStatusValue(e.target.value as ExaminerStatus)} className={inp}>
              {(["invited", "accepted", "declined", "completed"] as ExaminerStatus[]).map((s) => <option key={s} value={s}>{s[0]!.toUpperCase() + s.slice(1)}</option>)}
            </select>
          </Field>
          <Field label="Fee (₹)"><input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} className={inp} /></Field>
        </div>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="flex items-center justify-between gap-2">
          <button type="button" disabled={del.isPending} onClick={() => del.mutate()} className="text-sm font-semibold text-rose-600 hover:underline">Remove appointment</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
            <button type="button" disabled={save.isPending || (!!fee && Number.isNaN(Number(fee)))} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
          </div>
        </div>
      </div>
    </CollegeModal>
  );
}
