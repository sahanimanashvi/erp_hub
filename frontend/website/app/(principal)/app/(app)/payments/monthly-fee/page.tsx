"use client";

import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type StudentRecord, type Invoice } from "@skolar/api";
import { ChevronDown, Wallet, Loader2, Check } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { PAYMENT_MODES, apiErrorMessage, inr, num } from "@principal/lib/fees";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { FeePaymentTabs } from "@principal/components/FeeTabs";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const outstandingOf = (inv: Invoice) => Math.max(0, num(inv.amount) - num(inv.amount_paid));
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/**
 * A "month" is an invoice whose due date falls in it (the seeded monthly
 * schedule titles them "Monthly Tuition — Sep 2026"). Grouping by due month
 * rather than by title keeps any monthly-frequency fee — transport, hostel —
 * in the same picker.
 */
type MonthRow = { key: string; label: string; invoices: Invoice[]; due: number; paid: number; billed: number };

/**
 * The fee head an invoice bills, for its own column: the title without the
 * period it is for, so "Exam Fee — October 2026" and "Exam Fee — November 2026"
 * land in one "Exam Fee" column. A title with no " — " is its own head.
 */
const headOf = (inv: Invoice) => inv.title.split(" — ")[0]!.trim() || inv.title;

/** One fee head's share of a month: what it billed and what has been paid on it. */
type HeadCell = { billed: number; paid: number; titles: string[] };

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

export default function MonthlyFeePaymentPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [studentId, setStudentId] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState("cash");
  const [reference, setReference] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, classById.get(s.class_id) ?? "");
    return m;
  }, [sectionsQ.data, classById]);

  const students = useMemo(() => {
    const list = (studentsQ.data?.items ?? []) as StudentRecord[];
    const inClass = klass ? list.filter((s) => (s.section_id ? sectionClass.get(s.section_id) : "") === klass) : list;
    return inClass.map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name ?? ""}`.trim(), adm: s.admission_no }));
  }, [studentsQ.data, klass, sectionClass]);
  const student = students.find((s) => s.id === studentId) ?? null;

  const invoicesQ = useQuery({
    queryKey: ["student-invoices", studentId],
    queryFn: () => api.invoicesForStudent(studentId),
    enabled: !!studentId,
  });

  // Group the student's dated invoices by due month (session order: Apr → Mar).
  const months = useMemo<MonthRow[]>(() => {
    const m = new Map<string, MonthRow>();
    for (const inv of (invoicesQ.data?.items ?? []) as Invoice[]) {
      if (!inv.due_date || inv.status === "cancelled") continue;
      const d = new Date(inv.due_date + "T00:00:00");
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const row = m.get(key) ?? { key, label: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`, invoices: [], due: 0, paid: 0, billed: 0 };
      row.invoices.push(inv);
      row.billed += num(inv.amount);
      row.paid += num(inv.amount_paid);
      row.due += outstandingOf(inv);
      m.set(key, row);
    }
    return [...m.values()].sort((a, b) => a.key.localeCompare(b.key));
  }, [invoicesQ.data]);

  // The fee heads across every month, in the order they first appear, each one
  // a column; and per month, what each head billed and what was paid on it.
  const heads = useMemo(() => {
    const order: string[] = [];
    for (const r of months) for (const inv of r.invoices) { const h = headOf(inv); if (!order.includes(h)) order.push(h); }
    return order;
  }, [months]);
  const cellsByMonth = useMemo(() => {
    const out = new Map<string, Map<string, HeadCell>>();
    for (const r of months) {
      const cells = new Map<string, HeadCell>();
      for (const inv of r.invoices) {
        const h = headOf(inv);
        const c = cells.get(h) ?? { billed: 0, paid: 0, titles: [] };
        c.billed += num(inv.amount);
        c.paid += num(inv.amount_paid);
        c.titles.push(inv.title);
        cells.set(h, c);
      }
      out.set(r.key, cells);
    }
    return out;
  }, [months]);

  const owing = months.filter((r) => r.due > 0);
  const allOn = owing.length > 0 && owing.every((r) => sel.has(r.key));
  const toggle = (key: string) => { setError(""); setSel((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; }); };
  const toggleAll = () => setSel(allOn ? new Set() : new Set(owing.map((r) => r.key)));
  const chosen = months.filter((r) => sel.has(r.key));
  const total = chosen.reduce((s, r) => s + r.due, 0);
  const modeMeta = PAYMENT_MODES.find((m) => m.value === mode) ?? PAYMENT_MODES[0]!;

  // Collect: settle every open invoice of every TICKED month, nothing else.
  const collectM = useMutation({
    mutationFn: async () => {
      let collected = 0;
      for (const r of chosen) {
        for (const inv of r.invoices) {
          const amount = outstandingOf(inv);
          if (amount <= 0) continue;
          await api.payInvoice(inv.id, { amount, method: mode, reference: reference.trim() || undefined });
          collected += amount;
        }
      }
      return { collected, count: chosen.length, labels: chosen.map((r) => r.label) };
    },
    onSuccess: async ({ collected, count, labels }) => {
      setSel(new Set());
      setReference("");
      await qc.invalidateQueries({ queryKey: ["student-invoices"] });
      notify(`${labels.join(", ")} settled — ${inr(collected)} for ${count} month${count > 1 ? "s" : ""} ✓`);
    },
    onError: async (e) => {
      await qc.invalidateQueries({ queryKey: ["student-invoices"] });
      setError(apiErrorMessage(e, "Could not collect the fees. Please try again."));
    },
  });
  const busy = collectM.isPending;

  function startCollect() {
    if (sel.size === 0) { setError("Tick at least one month to collect"); return; }
    if (modeMeta.refLabel && !reference.trim()) { setError(`${modeMeta.refLabel} is required for ${modeMeta.label}`); return; }
    setError("");
    setConfirm(true);
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Fee Payment"}</PageTitle>
      <FeePaymentTabs current="monthly" />

      {/* Search */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Student Fee Payment</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl>Session :</Lbl><Sel value={session} onChange={setSession} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl>Class :</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); setStudentId(""); setSel(new Set()); }} options={CLASSES.map((c) => ({ value: c, label: c }))} placeholder="Select…" /></div>
          <div><Lbl>Student :</Lbl><Sel value={studentId} onChange={(v) => { setStudentId(v); setSel(new Set()); setError(""); }} options={students.map((s) => ({ value: s.id, label: `${s.name} (${s.adm})` }))} placeholder={studentsQ.isLoading ? "Loading…" : "Select…"} /></div>
        </div>
      </section>

      {student && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6" data-testid="monthly-picker">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">{student.name} <span className="font-normal text-slate-400">· {student.adm}{klass ? ` · ${klass}` : ""} · {inr(owing.reduce((s, r) => s + r.due, 0))} outstanding across {owing.length} month{owing.length === 1 ? "" : "s"}</span></h2>
          </div>

          {invoicesQ.isLoading ? <p className="py-6 text-center text-sm text-slate-400">Loading months…</p>
            : months.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No dated fee invoices for this student.</p>
            : (
              <div className="overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-3"><input type="checkbox" checked={allOn} disabled={owing.length === 0} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300 text-brand-600 disabled:opacity-40" /></th>
                      <th className="px-4 py-3">Month</th>
                      {heads.map((h) => <th key={h} className="px-4 py-3 text-right" data-fee-head={h}>{h}</th>)}
                      <th className="px-4 py-3">Due Date</th><th className="px-4 py-3 text-right">Billed</th><th className="px-4 py-3 text-right">Paid</th><th className="px-4 py-3 text-right">Due</th><th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {months.map((r) => {
                      const paid = r.due <= 0;
                      return (
                      <tr key={r.key} data-month={r.label} data-due={r.due} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                        <td className="px-4 py-3">{paid ? <Check className="h-4 w-4 text-emerald-500" /> : <input type="checkbox" checked={sel.has(r.key)} onChange={() => toggle(r.key)} className="h-4 w-4 rounded border-slate-300 text-brand-600" aria-label={`Select ${r.label}`} />}</td>
                        <td className="px-4 py-3 font-medium text-ink-800">{r.label}</td>
                        {heads.map((h) => {
                          const c = cellsByMonth.get(r.key)?.get(h);
                          if (!c) return <td key={h} className="px-4 py-3 text-right text-slate-300">—</td>;
                          const left = Math.max(0, c.billed - c.paid);
                          return (
                            <td key={h} className="px-4 py-3 text-right tabular-nums" title={c.titles.join(", ")} data-fee-head={h}>
                              <span className="font-medium text-ink-800">{inr(c.billed)}</span>
                              <span className={`block text-xs ${left <= 0 ? "text-emerald-600" : c.paid > 0 ? "text-amber-600" : "text-slate-400"}`}>
                                {left <= 0 ? "Paid" : c.paid > 0 ? `${inr(c.paid)} paid` : "Unpaid"}
                              </span>
                            </td>
                          );
                        })}
                        <td className="px-4 py-3 text-slate-500">{fmtDate(r.invoices[0]?.due_date ?? null)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink-700">{inr(r.billed)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-emerald-600">{inr(r.paid)}</td>
                        <td className="px-4 py-3 text-right tabular-nums font-semibold text-ink-800">{inr(r.due)}</td>
                        <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${paid ? "bg-emerald-50 text-emerald-700" : r.paid > 0 ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"}`}>{paid ? "Paid" : r.paid > 0 ? "Partial" : "Due"}</span></td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

          <div className="mt-5 grid gap-4 rounded-xl border border-slate-100 bg-slate-50/60 p-4 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
            <div><Lbl>Payment Mode</Lbl><Sel value={mode} onChange={(v) => { setMode(v); setReference(""); setError(""); }} options={PAYMENT_MODES.map((m) => ({ value: m.value, label: m.label }))} placeholder="Select…" /></div>
            <div><Lbl>{modeMeta.refLabel ?? "Reference (optional)"}</Lbl><input name="reference" value={reference} onChange={(e) => { setReference(e.target.value); setError(""); }} placeholder={modeMeta.refPlaceholder ?? "e.g. counter slip no."} className={inp} /></div>
            <button onClick={startCollect} disabled={busy || owing.length === 0} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />} {busy ? "Collecting…" : `Collect ${inr(total)} (${sel.size} month${sel.size === 1 ? "" : "s"})`}
            </button>
            <p className="text-sm lg:col-span-3">
              {error ? <span role="alert" className="font-medium text-rose-600">{error}</span>
                : chosen.length > 0 ? <span className="text-slate-500">Settling <span className="font-semibold text-slate-700">{chosen.map((r) => r.label).join(", ")}</span> · the other months stay due.</span>
                : <span className="text-slate-500">Tick the months to pay; only those are settled.</span>}
            </p>
          </div>
        </section>
      )}

      {confirm && student && (
        <ConfirmModal title="Collect monthly fee" message={`Collect ${inr(total)} from ${student.name} for ${chosen.map((r) => r.label).join(", ")} by ${modeMeta.label}${reference.trim() ? ` (${reference.trim()})` : ""}?`} confirmLabel="Collect" confirmIcon={<Wallet className="h-4 w-4" />} onClose={() => setConfirm(false)} onConfirm={() => { setConfirm(false); collectM.mutate(); }} />
      )}
      <Toast message={toast} />
    </div>
  );
}
