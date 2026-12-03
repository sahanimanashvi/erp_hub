"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HostelRegistration, type HostelRegistrationCandidate, type StudentRecord } from "@skolar/api";
import { BedDouble, Plus, X } from "lucide-react";
import { FilterBar, FilterSelect } from "@skolar/ui";
import { Toast, useToast } from "@principal/components/actions";
import { StudentPicker } from "@principal/components/StudentPicker";
import { PhoneInput, isIndianPhone, sanitizePhone } from "@principal/components/forms";
import { useModuleRecords } from "@principal/lib/records";
import { roomTypeChoices, roomTypeOption, type SetupRoomTypeData } from "@principal/lib/hostel-room-types";
import { compareClasses } from "@principal/lib/class-order";
import Link from "@principal/link";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

/**
 * Hostel Registration (sheet round 11, BUG-134 step 8): a student asks for a place in the hostel for a session,
 * with the room type and meal plan wanted. From here the warden gives them a bed in Rooms & Beds (step 9), which
 * marks the registration allotted; checking the student out (step 13) closes it. Students whose admission form
 * said Hostel Required: Yes are listed until they are registered.
 */

const STATUS: Record<HostelRegistration["status"], { label: string; tone: string }> = {
  applied: { label: "Waiting for a bed", tone: "bg-amber-50 text-amber-700" },
  allotted: { label: "In a bed", tone: "bg-emerald-50 text-emerald-700" },
  left: { label: "Left the hostel", tone: "bg-slate-100 text-slate-600" },
  cancelled: { label: "Cancelled", tone: "bg-slate-100 text-slate-500" },
};
const VIEWS = [
  { value: "open", label: "Waiting or in a bed" },
  { value: "applied", label: "Waiting for a bed" },
  { value: "allotted", label: "In a bed" },
  { value: "closed", label: "Left or cancelled" },
  { value: "all", label: "All" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const sameName = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** Hostel Setup's active room types and meal plans, with their monthly charges. */
function useCharges() {
  const active = (d: { status?: unknown }) => d.status !== "Inactive";
  const types = useModuleRecords<SetupRoomTypeData>("hostel-room-type");
  const meals = useModuleRecords<{ name?: string; fee?: number; status?: string }>("hostel-meal");
  return {
    // A name set up as both AC and Non-AC is two types, "Standard (AC)" and
    // "Standard (Non-AC)", each with its own fee, as on Rooms & Beds (sheet Pushkar BUG-168).
    roomTypes: roomTypeChoices(types.rows.map((r) => r.data)),
    meals: meals.rows.map((r) => r.data).filter(active).filter((d) => String(d.name ?? "").trim()).map((d) => ({ name: String(d.name).trim(), fee: Number(d.fee) || 0 })),
  };
}

export default function HostelRegistrationsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [view, setView] = useState<View>("open");
  const [form, setForm] = useState<null | { candidate: HostelRegistrationCandidate | null }>(null);
  const [cancelling, setCancelling] = useState<HostelRegistration | null>(null);
  const q = useQuery({ queryKey: ["hostel", "registrations", view], queryFn: () => api.hostelRegistrations(view) });
  const cand = useQuery({ queryKey: ["hostel", "registration-candidates"], queryFn: api.hostelRegistrationCandidates });
  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ["hostel"] });
    notify(msg);
  };
  const c = q.data?.counts;

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Hostel Registration"
        action={<button type="button" onClick={() => setForm({ candidate: null })} className={btnPrimary}><Plus className="h-4 w-4" /> Register a student</button>}
      />
      <p className="text-sm text-slate-500">
        Register a student for the hostel, then give them a bed in <Link href="/hostel/rooms" className="font-semibold text-brand-600 hover:text-brand-700">Rooms &amp; Beds</Link>. Their hostel fee is billed under <Link href="/hostel/billing" className="font-semibold text-brand-600 hover:text-brand-700">Hostel Fees</Link>.
      </p>
      {c && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(["applied", "allotted", "left", "cancelled"] as const).map((k) => (
            <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{STATUS[k].label}</p>
              <p className="mt-1 text-xl font-bold text-ink-900">{c[k]}</p>
            </div>
          ))}
        </div>
      )}

      {(cand.data?.length ?? 0) > 0 && (
        <Panel title={`Asked for the hostel at admission (${cand.data!.length})`}>
          <p className="mb-3 text-sm text-slate-500">These students' admission form says Hostel Required: Yes, and they are not registered yet.</p>
          <ul className="divide-y divide-slate-100" data-testid="reg-candidates">
            {cand.data!.slice(0, 50).map((s) => (
              <li key={s.student_id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span><span className="font-medium text-ink-900">{s.name}</span> <span className="text-slate-500">{[s.class_name, s.admission_no].filter(Boolean).join(" · ")}</span></span>
                <button type="button" onClick={() => setForm({ candidate: s })} className="text-sm font-semibold text-brand-600 hover:text-brand-700">Register</button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="Registrations">
        <FilterBar active={view === "open" ? 0 : 1} onClear={() => setView("open")}>
          <FilterSelect label="Show" value={view} onChange={(v) => setView((v || "open") as View)} allLabel="Waiting or in a bed" options={VIEWS.filter((v) => v.value !== "open").map((v) => ({ value: v.value, label: v.label }))} />
        </FilterBar>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : !q.data?.items.length ? (
          <p className="py-8 text-center text-sm text-slate-500">No registrations here yet. Register a student to start.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm" data-testid="reg-table">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Student</th>
                  <th className="px-3 py-3">Session</th>
                  <th className="px-3 py-3">Wants</th>
                  <th className="px-3 py-3">Applied</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Bed</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.data.items.map((g) => (
                  <tr key={g.id}>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-ink-900">{g.name}</span>
                      <span className="block text-xs text-slate-400">{[g.class_name, g.admission_no].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="px-3 py-2.5">{g.session ?? "—"}{g.wanted_from ? <span className="block text-xs text-slate-400">from {fmtDay(g.wanted_from)}</span> : null}</td>
                    <td className="px-3 py-2.5">{[g.room_type, g.meal_plan].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="px-3 py-2.5">{fmtDay(g.applied_on)}</td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${STATUS[g.status].tone}`}>{STATUS[g.status].label}</span>
                      {g.closed_reason && <span className="block text-xs text-slate-400">{g.closed_reason}</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      {g.bed ? (
                        <>
                          {g.bed.block} {g.bed.room_no}, bed {g.bed.bed_no}
                          <span className="block text-xs text-slate-400">
                            {g.bed.room_fee != null ? `Room ${money(g.bed.room_fee)} + mess ${money(g.bed.mess_fee ?? 0)} = ` : ""}{money(g.bed.monthly_fee)} a month
                          </span>
                        </>
                      ) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {g.status === "applied" && (
                        <span className="inline-flex items-center gap-3">
                          <Link href={`/hostel/rooms?registration=${g.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-600 hover:text-brand-700"><BedDouble className="h-4 w-4" /> Give a bed</Link>
                          <button type="button" onClick={() => setCancelling(g)} className="text-sm font-semibold text-rose-600 hover:text-rose-700">Cancel</button>
                        </span>
                      )}
                      {g.status === "allotted" && <Link href="/hostel/rooms" className="text-sm font-semibold text-brand-600 hover:text-brand-700">Rooms &amp; Beds</Link>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {form && <RegisterForm candidate={form.candidate} onClose={() => setForm(null)} onDone={(m) => { setForm(null); done(m); }} />}
      {cancelling && <CancelForm reg={cancelling} onClose={() => setCancelling(null)} onDone={(m) => { setCancelling(null); done(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function Modal({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{title}</h2>
            {sub && <p className="mt-1 text-sm text-slate-500">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function RegisterForm({ candidate, onClose, onDone }: { candidate: HostelRegistrationCandidate | null; onClose: () => void; onDone: (m: string) => void }) {
  const charges = useCharges();
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const presetQ = useQuery({ queryKey: ["student", candidate?.student_id], queryFn: () => api.student(candidate!.student_id), enabled: !!candidate });
  const [picked, setPicked] = useState<StudentRecord | null>(null);
  const student = picked ?? presetQ.data ?? null;

  const years = yearsQ.data?.items ?? [];
  const [yearPicked, setYearPicked] = useState("");
  const yearId = yearPicked || candidate?.academic_year_id || years.find((y) => y.is_current)?.id || "";
  const year = years.find((y) => y.id === yearId);
  const [classId, setClassId] = useState("");
  const allClasses = classesQ.data?.items ?? [];
  const ofYear = allClasses.filter((c) => c.academic_year_id === yearId);
  const classes = (yearId && ofYear.length ? ofYear : allClasses).slice().sort(compareClasses);
  const sectionIds = (sectionsQ.data?.items ?? []).filter((s) => s.class_id === classId).map((s) => s.id);
  const classStudentsQ = useQuery({ queryKey: ["students-in-class", classId, sectionIds.join(",")], queryFn: () => api.studentsInSections(sectionIds), enabled: !!classId && sectionIds.length > 0 });
  const classStudents = (classStudentsQ.data ?? []).filter((st) => st.status === "active")
    .sort((x, y) => `${x.first_name} ${x.last_name ?? ""}`.localeCompare(`${y.first_name} ${y.last_name ?? ""}`));

  const [from, setFrom] = useState("");
  const [roomType, setRoomType] = useState("");
  const [meal, setMeal] = useState("");
  const [guardian, setGuardian] = useState(candidate?.guardian_name ?? "");
  const [phone, setPhone] = useState(sanitizePhone(candidate?.guardian_phone ?? ""));
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState("");
  const roomFee = charges.roomTypes.find((t) => t.label === roomType)?.fee ?? 0;
  const mealFee = charges.meals.find((m) => sameName(m.name, meal))?.fee ?? 0;
  const fromProblem = from && year && ((year.start_date && from < year.start_date) || (year.end_date && from > year.end_date)) ? `The start date must fall inside the ${year.name} session.` : "";
  const problem = !student ? "Choose the student." : fromProblem ? fromProblem : phone && !isIndianPhone(phone) ? "Enter a valid 10-digit mobile number for the guardian." : "";

  const save = useMutation({
    mutationFn: () => api.registerForHostel({
      student_id: student!.id, academic_year_id: yearId || null, wanted_from: from || null, room_type: roomType || null, meal_plan: meal || null,
      guardian_name: guardian.trim() || null, guardian_phone: phone || null, notes: notes.trim() || null,
    }),
    onSuccess: (g) => onDone(`${g.name} is registered for the hostel`),
    onError: (e) => setErr(errText(e, "Could not register the student")),
  });
  const stName = (st: StudentRecord) => `${st.first_name} ${st.last_name ?? ""}`.trim();
  const studentLine = useMemo(() => (student ? `${stName(student)}${student.admission_no ? ` · ${student.admission_no}` : ""}` : ""), [student]);

  return (
    <Modal title="Register a student for the hostel" sub="The room type and meal plan wanted, for the warden giving out beds." onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label="Session">
          <select value={yearId} onChange={(e) => { setYearPicked(e.target.value); setClassId(""); setFrom(""); }} className={inp} data-testid="reg-session">
            {!yearId && <option value="">{yearsQ.isLoading ? "Loading sessions…" : "Choose a session"}</option>}
            {years.map((y) => <option key={y.id} value={y.id}>{y.is_current ? `${y.name} (current)` : y.name}</option>)}
          </select>
        </Field>
        {student ? (
          <Field label="Student">
            <div className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm">
              <span className="font-medium text-ink-900" data-testid="reg-student">{studentLine}</span>
              {!candidate && <button type="button" onClick={() => setPicked(null)} className="text-sm font-semibold text-brand-600 hover:text-brand-700">Change</button>}
            </div>
          </Field>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Class">
                <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inp} data-testid="reg-class">
                  <option value="">{classesQ.isLoading ? "Loading classes…" : "Choose a class"}</option>
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Student">
                <select value="" disabled={!classId} onChange={(e) => setPicked(classStudents.find((st) => st.id === e.target.value) ?? null)} className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} data-testid="reg-pick-student">
                  <option value="">{!classId ? "Choose a class first" : classStudentsQ.isLoading ? "Loading students…" : classStudents.length ? "Choose a student" : "No students in this class"}</option>
                  {classStudents.map((st) => <option key={st.id} value={st.id}>{stName(st)} · {st.admission_no}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Or find by name">
              <StudentPicker value={picked} onChange={setPicked} />
            </Field>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Room type wanted" hint={charges.roomTypes.length ? undefined : "No room types in Hostel Setup"}>
            <select value={roomType} onChange={(e) => setRoomType(e.target.value)} className={inp} data-testid="reg-room-type">
              <option value="">Any</option>
              {charges.roomTypes.map((t) => <option key={t.label} value={t.label}>{roomTypeOption(t, money)}</option>)}
            </select>
          </Field>
          <Field label="Meal plan" hint={charges.meals.length ? undefined : "No meal plans in Hostel Setup"}>
            <select value={meal} onChange={(e) => setMeal(e.target.value)} className={inp} data-testid="reg-meal">
              <option value="">No mess</option>
              {charges.meals.map((m) => <option key={m.name} value={m.name}>{`${m.name} · ${money(m.fee)}/month`}</option>)}
            </select>
          </Field>
        </div>
        {(roomType || meal) && (
          <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600" data-testid="reg-estimate">
            Expected monthly fee: room {money(roomFee)} + mess {money(mealFee)} = <strong className="text-ink-900">{money(roomFee + mealFee)}</strong>. It is set when the bed is given.
          </p>
        )}
        <Field label="Wanted from" hint={year?.start_date && year?.end_date ? `${fmtDay(year.start_date)} to ${fmtDay(year.end_date)}` : undefined}>
          <input type="date" value={from} min={year?.start_date ?? undefined} max={year?.end_date ?? undefined} onChange={(e) => setFrom(e.target.value)} className={inp} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Guardian name">
            <input value={guardian} maxLength={120} onChange={(e) => setGuardian(e.target.value)} className={inp} />
          </Field>
          <Field label="Guardian mobile">
            <PhoneInput value={phone} onChange={setPhone} />
          </Field>
        </div>
        <Field label="Notes">
          <input value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Needs a lower bed" className={inp} />
        </Field>
      </div>
      {(err || (problem && student)) && <p className="mt-3 text-sm text-rose-600">{err || problem}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !!problem} onClick={() => save.mutate()} className={btnPrimary}>Register</button>
      </div>
    </Modal>
  );
}

function CancelForm({ reg, onClose, onDone }: { reg: HostelRegistration; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const go = useMutation({
    mutationFn: () => api.cancelHostelRegistration(reg.id, reason.trim()),
    onSuccess: () => onDone(`${reg.name}'s hostel registration is cancelled`),
    onError: (e) => setErr(errText(e, "Could not cancel the registration")),
  });
  return (
    <Modal title={`Cancel ${reg.name}'s registration`} onClose={onClose}>
      <div className="mt-4">
        <Field label="Reason">
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Will be a day scholar" className={inp} />
        </Field>
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Back</button>
        <button type="button" disabled={go.isPending || reason.trim().length < 2} onClick={() => go.mutate()} className="inline-flex h-11 items-center rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">Cancel registration</button>
      </div>
    </Modal>
  );
}
