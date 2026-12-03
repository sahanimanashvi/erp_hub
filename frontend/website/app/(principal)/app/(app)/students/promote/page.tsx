"use client";

/**
 * Students → Promote (master spec §14 and §61).
 *
 * This screen used to promote by overwriting each student's section_id and
 * writing a "promotion-history" record alongside it — its own comment said why:
 * "updateStudent overwrites section_id, so without this the previous placement is
 * lost". §61 is explicit that the old enrollment must remain unchanged, so
 * promotion now goes through the enrollment engine, which writes a NEW enrollment
 * for the new session and marks the old one promoted without touching its class,
 * section or roll number.
 *
 * Two behaviours the engine gives this screen, both of which it could not have
 * before: a dry run that shows exactly who would move before anything is written,
 * and a promotion that can be run twice safely — anyone already enrolled in the
 * target session is skipped and named.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, type PromotionResult } from "@skolar/api";
import { ChevronDown, GraduationCap, Loader2, ShieldCheck } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClassOrder, nextRung, promotionStep } from "@principal/lib/promotion-steps";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

function SelId({ value, onChange, options, placeholder }: {
  value: string; onChange: (v: string) => void;
  options: { id: string; label: string }[]; placeholder: string;
}) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.id} value={o.id} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

export default function PromoteStudentPage() {
  const [toast, notify] = useToast();
  const [fromSession, setFromSession] = useState("");
  const [fromSection, setFromSection] = useState("");
  const [toSession, setToSession] = useState("");
  const [toSection, setToSection] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<PromotionResult | null>(null);
  // Hold back anyone with fees past their due date; they are listed as skipped.
  const [holdDue, setHoldDue] = useState(false);

  const yearsQ = useQuery({ queryKey: ["years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const sessions = useMemo(
    // The active session is marked in the pickers; `name` stays plain for the sentences below.
    () => (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, name: y.name, label: y.is_current ? `${y.name} (Current Session)` : y.name })),
    [yearsQ.data],
  );
  // Every section with its class, in class order. Classes belong to a session, so
  // each picker offers only the sections of its own session (a class made before
  // classes had a session fits any) — the list used to mix every session's
  // "Class 5 - A" together, and a child could be moved into last year's class.
  // Class order is the school's ladder (Nursery, LKG, UKG, 1 ... 12), not the
  // stored level alone, which is 0 on most classes.
  const ladder = useMemo(() => (classesQ.data?.items ?? []).map((c) => ({ name: c.name, level: c.level ?? 0 })), [classesQ.data]);
  const allSections = useMemo(() => {
    const classById = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c] as const));
    return (sectionsQ.data?.items ?? [])
      .map((s) => {
        const c = classById.get(s.class_id);
        return { id: s.id, label: `${c?.name ?? "—"} - ${s.name}`, level: c?.level ?? 0, yearId: c?.academic_year_id ?? null, className: c?.name ?? "", name: s.name, klass: c ? { name: c.name, level: c.level ?? 0 } : null };
      })
      .sort((a, b) => compareClassOrder({ name: a.className, level: a.level }, { name: b.className, level: b.level }) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [classesQ.data, sectionsQ.data]);
  const sectionsOf = (yearId: string) => (yearId ? allSections.filter((s) => !s.yearId || s.yearId === yearId) : []);
  const fromOptions = sectionsOf(fromSession);
  const fromSec = allSections.find((o) => o.id === fromSection);
  // Into the next class up or the same class again, nothing else (Principal
  // BUG-016: Class 1 could be "promoted" straight into Class 7). The API
  // refuses the rest as well.
  const allowedFrom = (fromId: string) => {
    const from = allSections.find((o) => o.id === fromId)?.klass;
    return (o: (typeof allSections)[number]) => !from || !o.klass || promotionStep(from, o.klass, ladder) !== "not-allowed";
  };
  const toOptions = sectionsOf(toSession).filter(allowedFrom(fromSection));
  const atTop = !!fromSec?.klass && nextRung(fromSec.klass, ladder) === null;
  const toSec = allSections.find((o) => o.id === toSection);
  const fromLabel = fromSec?.label ?? "";
  const toLabel = toSec?.label ?? "";
  const toSessionLabel = sessions.find((o) => o.id === toSession)?.name ?? "";
  const ready = !!fromSession && !!fromSection;
  // Which way the move goes: up one class, or the same class again (held back).
  const direction: "promote" | "repeat" | null =
    fromSec?.klass && toSec?.klass ? (promotionStep(fromSec.klass, toSec.klass, ladder) === "repeat" ? "repeat" : "promote") : null;
  const directionText = direction === "repeat" ? "They repeat the same class (held back)." : "";

  // The cohort to promote: the active enrollments of that session and section —
  // read from the enrollment engine, so a student who has already left is not
  // offered and last year's placement is not mistaken for this year's.
  const cohortQ = useQuery({
    queryKey: ["enrollments", fromSession, fromSection],
    queryFn: () => api.enrollments({
      // The API pages at most 100 at a time (200 was refused outright, so the list never loaded).
      academic_year_id: fromSession, section_id: fromSection, status: "active", limit: 100,
    }),
    enabled: ready,
  });
  const cohort = cohortQ.data?.items ?? [];
  const duesQ = useQuery({
    queryKey: ["fee-dues", fromSession, fromSection],
    queryFn: () => api.studentFeeDues(fromSession, fromSection),
    enabled: ready,
  });
  const dues = duesQ.data ?? {};
  const owing = cohort.filter((e) => (dues[e.student_id]?.due_now ?? 0) > 0).length;

  const allOn = cohort.length > 0 && cohort.every((e) => sel.has(e.student_id));
  const toggle = (id: string) => setSel((p) => {
    const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n;
  });
  const toggleAll = () => setSel(allOn ? new Set() : new Set(cohort.map((e) => e.student_id)));

  const plan = () => ({
    from_academic_year_id: fromSession,
    to_academic_year_id: toSession,
    from_section_id: fromSection,
    to_section_id: toSection,
    student_ids: Array.from(sel),
    hold_fee_due: holdDue,
  });

  const dryRun = useMutation({
    mutationFn: () => api.promoteStudents({ ...plan(), dry_run: true }),
    onSuccess: (r) => { setPreview(r); setError(""); setConfirm(true); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not check the promotion."),
  });

  const promote = useMutation({
    mutationFn: () => api.promoteStudents(plan()),
    onSuccess: async (r) => {
      setConfirm(false);
      setPreview(null);
      setSel(new Set());
      notify(
        r.skipped
          ? `${r.promoted} promoted to ${r.session_name}. ${r.skipped} skipped (already enrolled there, or held back for fees).`
          : `${r.promoted} student(s) promoted to ${r.session_name}.`,
      );
      await cohortQ.refetch();
    },
    onError: (e) => {
      setConfirm(false);
      setError(e instanceof Error ? e.message : "Could not promote. Nothing was changed.");
    },
  });

  // Checked before the dry run so a blocked attempt gets a specific message
  // rather than a round trip that fails.
  const check = () => {
    if (sel.size === 0) return setError("Select at least one student to promote.");
    if (!toSession) return setError("Choose the session to promote into.");
    if (toSession === fromSession) return setError("Choose a different session to promote into.");
    if (!toSection) return setError("Choose the class and section they move into.");
    if (toSec && !allowedFrom(fromSection)(toSec)) return setError(`Students of ${fromSec?.className ?? "this class"} can only move up one class, or repeat it.`);
    setError("");
    dryRun.mutate();
  };

  const busy = dryRun.isPending || promote.isPending;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Promote Students"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          <GraduationCap className="h-4 w-4 text-brand-600" /> Who is moving, and where to
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <Lbl>From session</Lbl>
            <SelId value={fromSession} onChange={(x) => {
                     setFromSession(x); setSel(new Set()); setError("");
                     // A section of the old session does not belong to the new one.
                     if (!sectionsOf(x).some((s) => s.id === fromSection)) setFromSection("");
                   }}
                   options={sessions} placeholder={yearsQ.isLoading ? "Loading sessions…" : "Select…"} />
          </div>
          <div>
            <Lbl>From class and section</Lbl>
            <SelId value={fromSection} onChange={(x) => {
                     setFromSection(x); setSel(new Set()); setError("");
                     // A target that is not the next class (or the same one) for the new choice goes.
                     const target = allSections.find((s) => s.id === toSection);
                     if (target && !allowedFrom(x)(target)) setToSection("");
                   }}
                   options={fromOptions} placeholder={sectionsQ.isLoading ? "Loading sections…" : fromSession ? "Select…" : "Choose the session first"} />
          </div>
          <div>
            <Lbl>Into session</Lbl>
            <SelId value={toSession} onChange={(x) => {
                     setToSession(x); setError("");
                     if (!sectionsOf(x).some((s) => s.id === toSection)) setToSection("");
                   }}
                   options={sessions.filter((s) => s.id !== fromSession)} placeholder="Select…" />
          </div>
          <div>
            <Lbl>Into class and section</Lbl>
            <SelId value={toSection} onChange={(x) => { setToSection(x); setError(""); }}
                   options={toOptions} placeholder={toSession ? (toOptions.length ? "Select…" : fromSec ? `That session has no ${atTop ? fromSec.className : "next class or same class"} yet` : "That session has no classes yet") : "Choose the session first"} />
            {fromSec && (
              <p className="mt-1.5 text-xs text-slate-500" data-testid="promote-step-hint">
                {atTop
                  ? `${fromSec.className} is the highest class, so they can only repeat it. Mark leavers as Graduated in Students > Bulk Update.`
                  : `Only the next class up, or ${fromSec.className} again to hold them back.`}
              </p>
            )}
          </div>
        </div>
        {ready && toLabel && (
          <p className="mt-3 text-sm text-slate-500">
            Moving the selected students from <b className="text-slate-700">{fromLabel}</b> to{" "}
            <b className="text-brand-700">{toLabel}</b> for {toSessionLabel || "the chosen session"}.
            {directionText && <b className="ml-1 text-amber-700">{directionText}</b>}
          </p>
        )}
      </section>

      {ready && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-ink-900">
              {fromLabel || "This section"} — {cohort.length} enrolled
            </h2>
            <button
              type="button"
              onClick={check}
              disabled={busy}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Check and promote ({sel.size})
            </button>
          </div>
          {owing > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-100 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
              <span>{owing} student{owing === 1 ? " has" : "s have"} fees past their due date (shown below).</span>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={holdDue} onChange={(e) => setHoldDue(e.target.checked)} className="h-4 w-4 rounded border-amber-300" />
                Hold them back until the fees are paid
              </label>
            </div>
          )}
          {error && (
            <p className="mb-3 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700" role="alert" data-testid="promote-error">
              {error}
            </p>
          )}
          {cohortQ.isLoading ? (
            <p className="flex items-center gap-2 py-6 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the class list…
            </p>
          ) : cohortQ.isError ? (
            <p className="py-6 text-center text-sm text-red-600">Could not load the class list. Reload to try again.</p>
          ) : cohort.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">
              Nobody is actively enrolled in {fromLabel || "that section"} for that session.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">
                      <input type="checkbox" checked={allOn} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                    </th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Roll no.</th>
                    <th className="px-4 py-3">Admission no.</th>
                    <th className="px-4 py-3">Fees due</th>
                    <th className="px-4 py-3">Promote to</th>
                  </tr>
                </thead>
                <tbody>
                  {cohort.map((e) => (
                    <tr key={e.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <input type="checkbox" checked={sel.has(e.student_id)} onChange={() => toggle(e.student_id)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                      </td>
                      <td className="px-4 py-3 font-medium text-ink-800">{e.student_name ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-700">{e.roll_no ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-700">{e.admission_no ?? "—"}</td>
                      <td className="px-4 py-3">
                        {(dues[e.student_id]?.due_now ?? 0) > 0 ? (
                          <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                            ₹{Math.round(dues[e.student_id]!.due_now).toLocaleString("en-IN")} due
                          </span>
                        ) : (dues[e.student_id]?.outstanding ?? 0) > 0 ? (
                          <span className="text-xs text-slate-500">₹{Math.round(dues[e.student_id]!.outstanding).toLocaleString("en-IN")} not yet due</span>
                        ) : (
                          <span className="text-xs text-slate-400">Clear</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {toLabel
                          ? <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${direction === "repeat" ? "bg-amber-50 text-amber-700" : "bg-brand-50 text-brand-700"}`}>
                              {toLabel}{direction === "repeat" ? " (repeats)" : ""}
                            </span>
                          : <span className="text-xs text-slate-400">Choose a target section…</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {confirm && preview && (
        <ConfirmModal
          title={direction === "repeat" ? "Hold these students back" : "Promote these students"}
          // The dry run's own numbers, so the dialog states what will happen
          // rather than what was asked for.
          message={
            `${preview.promoted} student(s) will get a new enrollment in ${preview.session_name}` +
            (toLabel ? ` (${toLabel})` : "") +
            (directionText ? `. ${directionText.replace(/\.$/, "")}` : "") +
            (preview.skipped
              ? `. ${preview.skipped} will be skipped: ${preview.skipped_students
                  .slice(0, 3)
                  .map((s) => `${s.student_name} — ${s.reason}`)
                  .join("; ")}${preview.skipped_students.length > 3 ? "; …" : ""}`
              : ". Their current enrollment is kept exactly as it is.") +
            (!holdDue && (preview.fee_due_students ?? []).some((f) => f.due_now > 0)
              ? ` ${(preview.fee_due_students ?? []).filter((f) => f.due_now > 0).length} of them owe fees past their due date.`
              : "")
          }
          confirmLabel={direction === "repeat" ? "Hold back" : "Promote"}
          confirmIcon={<GraduationCap className="h-4 w-4" />}
          onClose={() => { setConfirm(false); setPreview(null); }}
          onConfirm={() => promote.mutate()}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
