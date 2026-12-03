"use client";

import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type PaymentTransaction, type StudentRecord } from "@skolar/api";
import { ChevronDown, Download, Loader2, Printer } from "lucide-react";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { inr, modeLabel, num } from "@principal/lib/fees";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const FORMATS = ["EXCEL", "PDF"] as const;
type Format = (typeof FORMATS)[number];

const opts = (arr: string[]) => arr.map((o) => ({ value: o, label: o }));
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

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
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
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
function Card({ title, onSubmit, children }: { title: string; onSubmit: () => void; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
      <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">{title}</h2>
      {children}
      <div className="mt-4 flex justify-end">
        <button onClick={onSubmit} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700">Submit</button>
      </div>
    </section>
  );
}

type Report = { title: string; from: string; to: string; studentId?: string; klass?: string; format: Format };

export default function ReceiptDetailsPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const [toast, notify] = useToast();

  // Card 1 — Payment Receipt Preview/Excel
  const [session1, setSession1] = useState("");
  const [start1, setStart1] = useState("");
  const [end1, setEnd1] = useState("");
  const [format, setFormat] = useState<Format>("EXCEL");

  // Card 2 — Student Payment Receipt Preview/Excel
  const [session2, setSession2] = useState("");
  const [klass2, setKlass2] = useState("");
  const [student2, setStudent2] = useState("");
  const [start2, setStart2] = useState("");
  const [end2, setEnd2] = useState("");

  const [report, setReport] = useState<Report | null>(null);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, classById.get(s.class_id) ?? "");
    return m;
  }, [sectionsQ.data, classById]);
  const students = useMemo(() => (studentsQ.data?.items ?? []) as StudentRecord[], [studentsQ.data]);
  const studentOptions = useMemo(() => {
    const inClass = klass2 ? students.filter((s) => (s.section_id ? sectionClass.get(s.section_id) : "") === klass2) : students;
    return inClass.map((s) => ({ value: s.id, label: `${`${s.first_name} ${s.last_name ?? ""}`.trim()}${s.admission_no ? ` (${s.admission_no})` : ""}` }));
  }, [students, klass2, sectionClass]);
  const studentById = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  // The receipts: every successful payment in the window (joined with its invoice).
  const txQ = useQuery({
    queryKey: ["payment-transactions", report?.from, report?.to, report?.studentId ?? ""],
    queryFn: () => api.paymentTransactions({ date_from: report!.from, date_to: report!.to, student_id: report!.studentId, limit: 100 }),
    enabled: !!report,
  });
  const classOf = useCallback((r: PaymentTransaction) => {
    const st = r.student_id ? studentById.get(r.student_id) : undefined;
    return st?.section_id ? sectionClass.get(st.section_id) ?? "" : "";
  }, [studentById, sectionClass]);
  /*  Card 2's Class is a filter on the report, not only a narrower Student
   *  list. Picking Class 6 and no student used to list every receipt in the
   *  window — mostly Class 5 — under a heading that said "Class 6", because
   *  the class went into the title and nowhere else; only `studentId` reached
   *  the query (#518).
   *
   *  Filtered here rather than in the request because the class a receipt
   *  belongs to is not on the payment: it is resolved through the payer's
   *  enrolment, which is what `classOf` does for the Class column already. So
   *  the rows, the total and the Excel export all narrow together, and the
   *  heading can be trusted.  */
  const rows = useMemo(() => {
    const all = (txQ.data?.items ?? []) as PaymentTransaction[];
    return report?.klass ? all.filter((r) => classOf(r) === report.klass) : all;
  }, [txQ.data, report?.klass, classOf]);
  const total = rows.reduce((s, r) => s + num(r.amount), 0);
  const admOf = (r: PaymentTransaction) => (r.student_id ? studentById.get(r.student_id)?.admission_no ?? "" : "");

  function submit1() {
    if (!session1) return notify("Please select a session");
    if (!start1) return notify("Please select a payment start date");
    if (!end1) return notify("Please select a payment end date");
    if (end1 < start1) return notify("End date must be on or after the start date");
    setReport({ title: `Payment receipts · ${session1}`, from: start1, to: end1, format });
    notify(`Generating receipt ${format} ✓`);
  }
  function submit2() {
    if (!session2) return notify("Please select a session");
    if (!start2) return notify("Please select a payment start date");
    if (!end2) return notify("Please select a payment end date");
    if (end2 < start2) return notify("End date must be on or after the start date");
    setReport({ title: `Student payment receipts · ${session2}${klass2 ? ` · ${klass2}` : ""}`, from: start2, to: end2, studentId: student2 || undefined, klass: klass2 || undefined, format: "EXCEL" });
    notify("Generating student receipt ✓");
  }
  function exportExcel() {
    downloadCsv(
      `receipt-details-${report?.from}-${report?.to}`,
      ["Receipt No", "Date", "Student", "Adm No", "Class", "Fee Head", "Mode", "Reference", "Amount"],
      rows.map((r) => [r.receipt_no, fmtDateTime(r.created_at), r.student_name ?? "—", admOf(r), classOf(r), r.invoice_title, modeLabel(r.method), r.reference ?? "", num(r.amount)]),
    );
    notify("Receipt details exported ✓");
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Download Payment Receipt Excel"}</PageTitle>

      <Card title="Payment Receipt Preview/Excel" onSubmit={submit1}>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div><Lbl req>Select Session</Lbl><Sel value={session1} onChange={setSession1} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Payment Start Date</Lbl><input type="date" value={start1} onChange={(e) => setStart1(e.target.value)} placeholder="Enter Start Date" className={inp} /></div>
          <div><Lbl req>Payment End Date</Lbl><input type="date" value={end1} onChange={(e) => setEnd1(e.target.value)} placeholder="Enter End Date" className={inp} /></div>
          <div className="flex items-center gap-6 pb-2.5">
            {FORMATS.map((f) => <Radio key={f} label={f} checked={format === f} onChange={() => setFormat(f)} />)}
          </div>
        </div>
      </Card>

      <Card title="Student Payment Receipt Preview/Excel" onSubmit={submit2}>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel value={session2} onChange={setSession2} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl>Class :</Lbl><Sel value={klass2} onChange={(v) => { setKlass2(v); setStudent2(""); }} options={opts(CLASSES)} placeholder="Select…" /></div>
          <div><Lbl>Student :</Lbl><Sel value={student2} onChange={setStudent2} options={studentOptions} placeholder="Select…" /></div>
        </div>
        <div className="mt-4 grid items-end gap-4 sm:grid-cols-2">
          <div><Lbl req>Payment Start Date</Lbl><input type="date" value={start2} onChange={(e) => setStart2(e.target.value)} placeholder="Enter Start Date" className={inp} /></div>
          <div><Lbl req>Payment End Date</Lbl><input type="date" value={end2} onChange={(e) => setEnd2(e.target.value)} placeholder="Enter End Date" className={inp} /></div>
        </div>
      </Card>

      {report && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none" data-testid="receipt-report">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">{report.title} <span className="font-normal text-slate-400">· {report.from} → {report.to} · {rows.length} receipt{rows.length === 1 ? "" : "s"} · {inr(total)}</span></h2>
            <div className="flex gap-2 print:hidden">
              <button onClick={exportExcel} disabled={rows.length === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Excel</button>
              <button onClick={() => window.print()} disabled={rows.length === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Printer className="h-4 w-4" /> PDF / Print</button>
            </div>
          </div>
          {txQ.isLoading ? (
            <div className="grid place-items-center gap-2 py-12 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /><span className="text-sm">Loading receipts…</span></div>
          ) : txQ.isError ? (
            <p className="py-10 text-center text-sm text-rose-600">Could not load receipts.</p>
          ) : rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">No payments were collected in this window.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-3 py-3">Receipt No</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Student</th><th className="px-3 py-3">Adm No</th><th className="px-3 py-3">Class</th><th className="px-3 py-3">Fee Head</th><th className="px-3 py-3">Mode</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-receipt={r.receipt_no} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-3 py-3 font-semibold text-ink-800">{r.receipt_no}</td>
                      <td className="px-3 py-3 text-slate-500">{fmtDateTime(r.created_at)}</td>
                      <td className="px-3 py-3 text-ink-800">{r.student_name ?? "—"}</td>
                      <td className="px-3 py-3 text-ink-700">{admOf(r) || "—"}</td>
                      <td className="px-3 py-3 text-ink-700">{classOf(r) || "—"}</td>
                      <td className="px-3 py-3 text-ink-700">{r.invoice_title}</td>
                      <td className="px-3 py-3 text-ink-700">{modeLabel(r.method)}</td>
                      <td className="px-3 py-3 text-slate-500">{r.reference ?? "—"}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-emerald-600">{inr(num(r.amount))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-100 bg-slate-50/60 font-bold text-ink-800"><td className="px-3 py-3" colSpan={8}>Total collected</td><td className="px-3 py-3 text-right tabular-nums" data-total="collected">{inr(total)}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
