"use client";

import Link from "@principal/link";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Invoice, type StudentRecord } from "@skolar/api";
import { ChevronDown, Loader2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSessionNames, useSessionOptions } from "@principal/lib/academics";
import { MAX_AMOUNT, PAYMENT_MODES, apiErrorMessage, inr, num, parseAmount, useFeeHeads } from "@principal/lib/fees";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STUDENT_MODES = ["Session Wise Student", "Class Wise Student", "Class Wise Particular Student"] as const;
type Mode = (typeof STUDENT_MODES)[number];

/**
 * What the form does with the selected students once submitted:
 *  - "payment": create an ad-hoc fee (invoice) for each student AND record it as
 *    paid — Add Fee Payment, an over-the-counter collection.
 *  - "extra-fee": raise an extra invoice per student (adds to their payable).
 *  - "discount": knock a percentage (or ₹) off every open invoice of every
 *    selected student, capped at each invoice's balance.
 */
export type FeeFormAction = "payment" | "extra-fee" | "discount";

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}
function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

const opts = (arr: string[]) => arr.map((o) => ({ value: o, label: o }));
const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export function FeeStudentForm({ title, banner, feeCardTitle, amountLabel = "Fee Amount", successText, action = "extra-fee" }: {
  title: string; banner: string; feeCardTitle: string; amountLabel?: string; successText: string; action?: FeeFormAction;
}) {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const feeHeads = useFeeHeads();
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>("Session Wise Student");
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [studentId, setStudentId] = useState("");
  const [feeType, setFeeType] = useState("");
  const [amount, setAmount] = useState("");
  const [discountKind, setDiscountKind] = useState<"percent" | "amount">("percent");
  const [payMode, setPayMode] = useState("cash");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<string>("");

  const needClass = mode !== "Session Wise Student";
  const needStudent = mode === "Class Wise Particular Student";

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });

  // The chosen session decides who is in scope. "Session Wise" used to mean the
  // whole school, every session, and class names repeat each session.
  const yearId = useMemo(() => (yearsQ.data?.items ?? []).find((y) => y.name === session)?.id ?? null, [yearsQ.data, session]);
  const sessionClasses = useMemo(
    () => (classesQ.data?.items ?? []).filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId),
    [classesQ.data, yearId],
  );
  const CLASSES = useMemo(
    () => [...new Set([...sessionClasses].sort(compareClasses).map((c) => c.name))],
    [sessionClasses],
  );
  const classById = useMemo(() => new Map(sessionClasses.map((c) => [c.id, c.name] as const)), [sessionClasses]);
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) if (classById.has(s.class_id)) m.set(s.id, classById.get(s.class_id)!);
    return m;
  }, [sectionsQ.data, classById]);
  // A student is in the session when their section belongs to one of its classes.
  const students = useMemo(
    () => ((studentsQ.data?.items ?? []) as StudentRecord[]).filter((s) => !!s.section_id && sectionClass.has(s.section_id) && s.status === "active"),
    [studentsQ.data, sectionClass],
  );
  const classStudents = useMemo(() => (klass ? students.filter((s) => (s.section_id ? sectionClass.get(s.section_id) : "") === klass) : students), [students, klass, sectionClass]);
  const studentOptions = classStudents.map((s) => ({ value: s.id, label: `${fullName(s)}${s.admission_no ? ` (${s.admission_no})` : ""}` }));

  /** The students this submission touches. */
  const targets = useMemo<StudentRecord[]>(() => {
    if (needStudent) return classStudents.filter((s) => s.id === studentId);
    if (needClass) return classStudents;
    return students;
  }, [needStudent, needClass, classStudents, studentId, students]);

  const payMeta = PAYMENT_MODES.find((m) => m.value === payMode) ?? PAYMENT_MODES[0]!;

  function validate(): number | null {
    if (!session) { setError("Please select a session"); return null; }
    if (needClass && !klass) { setError("Please select a class"); return null; }
    if (needStudent && !studentId) { setError("Please select a student"); return null; }
    if (action !== "discount" && !feeType) { setError("Please select a fee type"); return null; }
    const parsed = action === "discount" && discountKind === "percent"
      ? parseAmount(amount, { label: "Discount %", max: 100 })
      : parseAmount(amount, { label: action === "discount" ? "Discount amount" : amountLabel, max: MAX_AMOUNT });
    if (!parsed.ok) { setError(parsed.error); return null; }
    if (action === "payment" && payMeta.refLabel && !reference.trim()) { setError(`${payMeta.refLabel} is required for ${payMeta.label}`); return null; }
    if (targets.length === 0) { setError("No students match the selection"); return null; }
    setError("");
    return parsed.value;
  }

  // How far a run got: it works student by student, so when one fails the
  // ones before it are already recorded and the message has to say so.
  const progress = useRef<{ done: number; total: number; unpaid: string | null }>({ done: 0, total: 0, unpaid: null });
  const runM = useMutation({
    mutationFn: async (value: number) => {
      let done = 0, skipped = 0, money = 0;
      progress.current = { done: 0, total: targets.length, unpaid: null };
      if (action === "discount") {
        for (const s of targets) {
          const invs = ((await api.invoicesForStudent(s.id)).items as Invoice[]).filter((i) => i.status !== "paid" && i.status !== "cancelled" && num(i.amount) - num(i.amount_paid) > 0);
          if (invs.length === 0) { skipped++; continue; }
          let touched = false;
          for (const inv of invs) {
            const balance = num(inv.amount) - num(inv.amount_paid);
            const cut = discountKind === "percent" ? Math.round(balance * value) / 100 : Math.min(value, balance);
            if (cut <= 0) continue;
            const updated = await api.discountInvoice(inv.id, discountKind === "percent" ? { percent: value, reason: feeType || "Bulk discount" } : { amount: cut, reason: feeType || "Bulk discount" });
            money += balance - (num(updated.amount) - num(updated.amount_paid));
            touched = true;
            if (discountKind === "amount") break; // a ₹ discount is per student, not per invoice
          }
          if (touched) done++; else skipped++;
          progress.current.done = done + skipped;
        }
        return { done, skipped, money };
      }
      for (const s of targets) {
        const inv = await api.issueInvoice({ student_id: s.id, student_name: fullName(s), title: feeType, amount: value, recipient_user_id: s.user_id ?? undefined });
        if (action === "payment") {
          progress.current.unpaid = inv.invoice_no ? `Invoice ${inv.invoice_no}` : `The invoice for ${fullName(s)}`;
          await api.payInvoice(inv.id, { amount: value, method: payMode, reference: reference.trim() || undefined });
          progress.current.unpaid = null;
        }
        done++;
        progress.current.done = done;
        money += value;
      }
      return { done, skipped, money };
    },
    onSuccess: async ({ done, skipped, money }) => {
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: ["student-invoices"] });
      await qc.invalidateQueries({ queryKey: ["billing-invoices"] });
      const summary = action === "discount"
        ? `${successText} ${done} student${done === 1 ? "" : "s"} discounted (${inr(money)} in total)${skipped ? `, ${skipped} had nothing outstanding` : ""}.`
        : `${successText} ${done} student${done === 1 ? "" : "s"} · ${inr(money)} ${action === "payment" ? "collected" : "added to dues"}.`;
      setResult(summary);
      notify(successText);
      setAmount(""); setReference("");
    },
    onError: async (e) => {
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: ["student-invoices"] });
      const { done, total, unpaid } = progress.current;
      const why = apiErrorMessage(e, "Could not apply. Please try again.");
      setError([
        why,
        done > 0 ? `Stopped after ${done} of ${total} students: those ${done} are already recorded, so do not submit them again.` : "",
        unpaid ? `${unpaid} was raised but not marked paid; collect or cancel it in Invoices.` : "",
      ].filter(Boolean).join(" "));
      await qc.invalidateQueries({ queryKey: ["billing-invoices"] });
    },
  });

  const value = parseAmount(amount, { max: action === "discount" && discountKind === "percent" ? 100 : undefined });
  const preview = value.ok ? value.value : 0;
  const confirmText = action === "discount"
    ? `Apply a ${discountKind === "percent" ? `${preview}%` : inr(preview)} discount to every open invoice of ${targets.length} student${targets.length === 1 ? "" : "s"}${klass ? ` in ${klass}` : ""}? This cannot be reverted.`
    : action === "payment"
      ? `Record ${inr(preview)} "${feeType}" as paid by ${payMeta.label}${reference.trim() ? ` (${reference.trim()})` : ""} for ${targets.length} student${targets.length === 1 ? "" : "s"}${klass ? ` in ${klass}` : ""}?`
      : `Add "${feeType}" of ${inr(preview)} to the payable of ${targets.length} student${targets.length === 1 ? "" : "s"}${klass ? ` in ${klass}` : ""}? This cannot be reverted.`;

  return (
    <div className="w-full space-y-5">
      <PageTitle>{title}</PageTitle>

      <div className="rounded-xl bg-amber-400 px-5 py-3.5 text-sm font-semibold text-amber-950 shadow-sm">{banner}</div>

      {/* Select Student */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Select Student</h2>
        <div className="mb-5 flex flex-wrap items-center gap-6">
          {STUDENT_MODES.map((m) => (
            <Radio key={m} label={m} checked={mode === m} onChange={() => { setMode(m); setStudentId(""); setError(""); setResult(""); }} />
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl>Select Session</Lbl><Sel value={session} onChange={(v) => { setSession(v); setError(""); }} options={SESSION_OPTS} placeholder="Select…" /></div>
          {needClass && <div><Lbl>Select Class</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); setStudentId(""); setError(""); }} options={opts(CLASSES)} placeholder="Select…" /></div>}
          {needStudent && <div><Lbl>Select Student</Lbl><Sel value={studentId} onChange={(v) => { setStudentId(v); setError(""); }} options={studentOptions} placeholder={studentsQ.isLoading ? "Loading…" : "Select…"} /></div>}
        </div>
        <p className="mt-3 text-sm text-slate-500" data-testid="target-count">
          {needStudent ? (targets[0] ? `1 student: ${fullName(targets[0])}` : "No student selected") : needClass ? (klass ? `${targets.length} student${targets.length === 1 ? "" : "s"} in ${klass}` : "Pick a class") : `${targets.length} student${targets.length === 1 ? "" : "s"} in the session`}
        </p>
      </section>

      {/* Fee Type & Amount */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">{feeCardTitle}</h2>
        <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <div>
            <Lbl>{action === "discount" ? "Reason / Fee Type (optional)" : "Select Fee Type"}</Lbl>
            <Sel value={feeType} onChange={(v) => { setFeeType(v); setError(""); }} options={opts(feeHeads.names)} placeholder={feeHeads.isLoading ? "Loading…" : "Select…"} />
            {!feeHeads.isLoading && feeHeads.names.length === 0 && (
              <p className="mt-1 text-xs text-slate-500">
                {feeHeads.isError ? "Couldn't load the fee heads." : "No fee heads yet."}{" "}
                <Link href="/setup/fee-structure" className="font-semibold text-brand-700 hover:underline">Set them up in Fee Structure</Link>
              </p>
            )}
          </div>
          {action === "discount" ? (
            <div>
              <Lbl>Discount</Lbl>
              <div className="flex gap-2">
                <input name="amount" type="text" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(""); }} placeholder={discountKind === "percent" ? "e.g. 10 (0–100)" : "e.g. 500"} className={inp} aria-invalid={!!error} />
                <select value={discountKind} onChange={(e) => setDiscountKind(e.target.value as "percent" | "amount")} className="rounded-xl border border-slate-200 px-3 text-sm text-ink-800">
                  <option value="percent">%</option>
                  <option value="amount">₹</option>
                </select>
              </div>
            </div>
          ) : (
            <div><Lbl>{amountLabel} (₹)</Lbl><input name="amount" type="text" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(""); }} placeholder="e.g. 1500" className={inp} aria-invalid={!!error} /></div>
          )}
          {action === "payment" && (
            <>
              <div><Lbl>Payment Mode</Lbl><Sel value={payMode} onChange={(v) => { setPayMode(v); setReference(""); setError(""); }} options={PAYMENT_MODES.map((m) => ({ value: m.value, label: m.label }))} placeholder="Select…" /></div>
              <div><Lbl>{payMeta.refLabel ?? "Reference (optional)"}</Lbl><input name="reference" value={reference} onChange={(e) => { setReference(e.target.value); setError(""); }} placeholder={payMeta.refPlaceholder ?? "e.g. counter slip no."} className={inp} /></div>
            </>
          )}
        </div>
        {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
        {result && !error && <p className="mt-3 text-sm font-medium text-emerald-700" data-testid="result">{result}</p>}
      </section>

      {/* Submit bar */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex justify-end">
          <button onClick={() => { if (validate() != null) setConfirm(true); }} disabled={runM.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {runM.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {runM.isPending ? "Applying…" : "Submit"}
          </button>
        </div>
      </section>

      {confirm && (
        <ConfirmModal title={title} message={confirmText} confirmLabel="Confirm" tone={action === "discount" ? "danger" : "brand"} onClose={() => setConfirm(false)} onConfirm={() => runM.mutate(preview)} />
      )}
      <Toast message={toast} />
    </div>
  );
}
