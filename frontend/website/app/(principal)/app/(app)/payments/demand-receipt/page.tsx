"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type Invoice, type StudentRecord } from "@skolar/api";
import { ChevronDown, Printer, Loader2 } from "lucide-react";
import { printIsolated } from "@principal/lib/print";
import { Toast, useToast } from "@principal/components/actions";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import { amountInWords, inr, invoiceHead, num } from "@principal/lib/fees";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const MONTHS = ["April", "May", "June", "July", "August", "September", "October", "November", "December", "January", "February", "March"];
const PER_PAGE = ["1", "2", "4"];
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
/** Calendar month index (0-11) of a session month name ("April" → 3). */
const monthIndex = (name: string) => (MONTHS.indexOf(name) + 3) % 12;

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
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>} :</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

type Demand = { student: StudentRecord; klass: string; section: string; lines: { head: string; title: string; due: string | null; amount: number }[]; total: number };

export default function DemandReceiptPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const { activeSchool } = useAuth();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [perPage, setPerPage] = useState("");
  const [studentFilter, setStudentFilter] = useState("");
  const [fromMonth, setFromMonth] = useState("");
  const [tillMonth, setTillMonth] = useState("");
  const [combined, setCombined] = useState(false);
  const [prevDue, setPrevDue] = useState(true);
  const [generated, setGenerated] = useState<{ klass: string; studentId: string; from: string; till: string; prevDue: boolean; combined: boolean; dueDate: string } | null>(null);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionInfo = useMemo(() => {
    const m = new Map<string, { klass: string; section: string }>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, { klass: classById.get(s.class_id) ?? "", section: s.name });
    return m;
  }, [sectionsQ.data, classById]);
  const classStudents = useMemo(() => {
    const list = (studentsQ.data?.items ?? []) as StudentRecord[];
    return klass ? list.filter((s) => (s.section_id ? sectionInfo.get(s.section_id)?.klass : "") === klass) : list;
  }, [studentsQ.data, klass, sectionInfo]);
  const studentOptions = classStudents.map((s) => ({ value: s.id, label: `${`${s.first_name} ${s.last_name ?? ""}`.trim()}${s.admission_no ? ` (${s.admission_no})` : ""}` }));

  // Demands are built from real open invoices — one query per student on the sheet.
  const targets = useMemo(() => {
    if (!generated) return [] as StudentRecord[];
    return generated.studentId ? classStudents.filter((s) => s.id === generated.studentId) : classStudents;
  }, [generated, classStudents]);
  const invoiceResults = useQueries({
    queries: targets.map((s) => ({ queryKey: ["student-invoices", s.id], queryFn: () => api.invoicesForStudent(s.id), enabled: !!generated })),
  });
  const loading = invoiceResults.some((r) => r.isLoading);

  const demands = useMemo<Demand[]>(() => {
    if (!generated) return [];
    const fromIdx = monthIndex(generated.from);
    const tillIdx = generated.till ? monthIndex(generated.till) : fromIdx;
    const inWindow = (inv: Invoice) => {
      if (!inv.due_date) return true;
      const m = new Date(inv.due_date + "T00:00:00").getMonth();
      const pos = (i: number) => (i + 12 - 3) % 12; // session order Apr=0 … Mar=11
      const p = pos(m), a = pos(fromIdx), b = pos(tillIdx);
      if (p >= a && p <= b) return true;
      return generated.prevDue && p < a; // earlier months still owing
    };
    return targets.map((s, i) => {
      const invs = ((invoiceResults[i]?.data?.items ?? []) as Invoice[]).filter((inv) => inv.status !== "cancelled" && num(inv.amount) - num(inv.amount_paid) > 0 && inWindow(inv));
      let lines = invs.map((inv) => ({ head: invoiceHead(inv.title), title: inv.title, due: inv.due_date, amount: num(inv.amount) - num(inv.amount_paid) }));
      if (generated.combined) {
        const byHead = new Map<string, { head: string; title: string; due: string | null; amount: number }>();
        for (const l of lines) {
          const cur = byHead.get(l.head);
          if (cur) cur.amount += l.amount; else byHead.set(l.head, { ...l, title: l.head });
        }
        lines = [...byHead.values()];
      }
      const info = s.section_id ? sectionInfo.get(s.section_id) : undefined;
      return { student: s, klass: info?.klass ?? generated.klass, section: info?.section ?? "", lines, total: lines.reduce((t, l) => t + l.amount, 0) };
    }).filter((d) => d.lines.length > 0);
  }, [generated, targets, invoiceResults, sectionInfo]);

  function submit() {
    if (!session) return notify("Please select a session");
    if (!klass) return notify("Please select a class");
    if (!dueDate) return notify("Please select a due date");
    if (!fromMonth) return notify("Please select a month");
    setGenerated({ klass, studentId: studentFilter, from: fromMonth, till: tillMonth, prevDue, combined, dueDate });
    notify(`Demand receipt generated for ${klass} ✓`);
  }

  const perPageN = Number(perPage) || 2;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Fee Demand Slip"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Student Demand Fee Receipt</h2>

        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Session</Lbl><Sel value={session} onChange={setSession} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Class</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); setStudentFilter(""); setGenerated(null); }} options={CLASSES.map((c) => ({ value: c, label: c }))} placeholder="Select…" /></div>
          <div className="hidden lg:block" />
          <div><Lbl req>Due date</Lbl><input value={dueDate} onChange={(e) => setDueDate(e.target.value)} type="date" className={inp} /></div>
          <div><Lbl>No of demand per page</Lbl><Sel value={perPage} onChange={setPerPage} options={PER_PAGE.map((p) => ({ value: p, label: p }))} placeholder="Select…" /></div>
          <div><Lbl>Student Filter</Lbl><Sel value={studentFilter} onChange={setStudentFilter} options={studentOptions} placeholder={klass ? `All students of ${klass}` : "Select…"} /></div>
          <div className="lg:col-span-2"><Lbl req>Select Month</Lbl><Sel value={fromMonth} onChange={setFromMonth} options={MONTHS.map((m) => ({ value: m, label: m }))} placeholder="Select…" /></div>
          <div><Lbl>Till Month</Lbl><Sel value={tillMonth} onChange={setTillMonth} options={MONTHS.map((m) => ({ value: m, label: m }))} placeholder="Select…" /></div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-8 border-t border-slate-100 pt-5">
          <Check label="Fee Detail Combined" checked={combined} onChange={() => setCombined((v) => !v)} />
          <Check label="All Previous Year Due Include" checked={prevDue} onChange={() => setPrevDue((v) => !v)} />
        </div>

        <div className="mt-5 flex justify-end gap-2">
          {generated && demands.length > 0 && (
            <button onClick={() => printIsolated()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Printer className="h-4 w-4" /> Print</button>
          )}
          <button onClick={submit} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95">Submit</button>
        </div>
      </section>

      {generated && (
        // print-root: Print sends only these receipts to paper (lib/print). A plain
        // window.print() printed the app shell, whose scrolling frame came out blank.
        <section className="print-root rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none" data-testid="demand-sheet">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 print:hidden">
            <h2 className="text-base font-bold text-ink-900">Demand Receipts <span className="font-normal text-slate-400">· {generated.klass} · {generated.from}{generated.till ? ` – ${generated.till}` : ""} · {demands.length} student{demands.length === 1 ? "" : "s"} with dues</span></h2>
            <button onClick={() => printIsolated()} disabled={loading || demands.length === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Printer className="h-4 w-4" /> Print</button>
          </div>
          {loading ? (
            <div className="grid place-items-center gap-2 py-12 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /><span className="text-sm">Building demand receipts…</span></div>
          ) : demands.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">No outstanding dues for the selected month(s).</p>
          ) : (
            <div className={`grid gap-4 ${perPageN >= 4 ? "md:grid-cols-2" : perPageN === 2 ? "md:grid-cols-2" : ""}`}>
              {demands.map((d, i) => (
                // A new sheet after every "No of demand per page" receipts.
                <article key={d.student.id} data-demand={d.student.admission_no} className={`rounded-xl border border-slate-300 p-4 text-sm text-ink-900 print:break-inside-avoid ${(i + 1) % perPageN === 0 && i + 1 < demands.length ? "print:break-after-page" : ""}`}>
                  <div className="border-b-2 border-slate-800 pb-2 text-center">
                    <h3 className="text-base font-bold uppercase tracking-wide">{activeSchool?.school_name ?? "School"}</h3>
                    <p className="text-xs text-slate-600">Fee Demand Notice · {session}</p>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                    <div><span className="font-semibold">Student:</span> {`${d.student.first_name} ${d.student.last_name ?? ""}`.trim()}</div>
                    <div className="text-right"><span className="font-semibold">Adm No:</span> {d.student.admission_no}</div>
                    <div><span className="font-semibold">Class:</span> {d.klass}{d.section ? ` – ${d.section}` : ""}</div>
                    <div className="text-right"><span className="font-semibold">Pay by:</span> {fmtDate(generated.dueDate)}</div>
                  </div>
                  <table className="mt-3 w-full border-t border-slate-800 text-xs">
                    <thead><tr className="border-b border-slate-400 text-left"><th className="py-1">Fee Head</th><th className="py-1">Due</th><th className="py-1 text-right">Amount (₹)</th></tr></thead>
                    <tbody>
                      {d.lines.map((l, i) => (
                        <tr key={i} className="border-b border-slate-200"><td className="py-1">{l.title}</td><td className="py-1">{fmtDate(l.due)}</td><td className="py-1 text-right tabular-nums">{inr(l.amount)}</td></tr>
                      ))}
                    </tbody>
                    <tfoot><tr className="border-t-2 border-slate-800 font-bold"><td className="py-1" colSpan={2}>Total Due</td><td className="py-1 text-right tabular-nums">{inr(d.total)}</td></tr></tfoot>
                  </table>
                  <p className="mt-1 text-[11px] text-slate-600">{amountInWords(d.total)}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
