"use client";

import Link from "@principal/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BadgePercent,
  Ban,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Layers,
  Loader2,
  MoreVertical,
  Receipt,
  Send,
  Wallet,
} from "lucide-react";
import { api, fetchAllPages, type Invoice, type StudentRecord } from "@skolar/api";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast, downloadCsv } from "@principal/components/actions";
import { receiptNo } from "@principal/lib/fees";
import { FilterDate, distinctOptions, inRange, useClampedOffset } from "@principal/lib/ops-filters";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";

const PER = 50;

/**
 * Billing — the invoice register.
 *
 * Every invoice the school has raised, with what has been paid against it, and
 * the actions that belong to an invoice: open it, remind the family, cancel it,
 * raise a one-off invoice. Taking money is the fee counter's job
 * (/payments/student-fee: fines, UPI QR, cheques, a printed receipt), and this
 * page links there rather than keeping a second, weaker counter of its own.
 *
 * What it replaced (docs/erp-review GAPS M1): an "Apply Discount" that changed
 * only local state and announced success, a "Record Payment" that said
 * "Payment recorded" when nothing was saved and filed cheques as cash, an
 * "Add Fee Structure" that made a fee item no screen ever billed, and a
 * "receipt" that was a CSV of the table row.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type Status = "Paid" | "Partial" | "Overdue" | "Pending" | "Cancelled";
const statusStyles: Record<Status, string> = {
  Paid: "bg-emerald-100 text-emerald-700",
  Partial: "bg-amber-100 text-amber-700",
  Overdue: "bg-red-100 text-red-600",
  Pending: "bg-blue-100 text-blue-700",
  Cancelled: "bg-slate-100 text-slate-500",
};

type Row = {
  id: string;
  studentId: string;
  name: string; adm: string; className: string; section: string; classLevelName: string;
  classId: string; sectionId: string; yearId: string;
  feeType: string; invoice: string;
  amountNum: number; paidNum: number; balanceNum: number;
  due: string; status: Status;
  /** YYYY-MM-DD: the due date, else the day it was raised — what the date range reads. */
  day: string;
};

const inr = (n: number) => `₹${Math.max(0, Math.round(n)).toLocaleString("en-IN")}`;
const lakh = (n: number) => (n >= 100000 ? `₹${(n / 100000).toFixed(1)}L` : inr(n));
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function deriveStatus(inv: Invoice): Status {
  if (inv.status === "cancelled") return "Cancelled";
  if (inv.status === "paid") return "Paid";
  if (inv.status === "partial") return "Partial";
  return inv.due_date && new Date(inv.due_date) < new Date() ? "Overdue" : "Pending";
}
const errText = (e: unknown, fallback: string) =>
  (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

/** Elsewhere in Fees: each a real page that does the job properly. "Collect at
 *  the counter" opened the same page as the Collect Fee button above the stats,
 *  so only the button is kept (sheet round 9, BUG-39). */
const shortcuts = [
  { label: "Discounts", href: "/payments/bulk-discount", icon: BadgePercent, accent: "bg-violet-50 text-violet-600" },
  { label: "Receipts", href: "/payments/receipts", icon: Receipt, accent: "bg-brand-50 text-brand-600" },
  { label: "Fee structure", href: "/setup/fee-structure", icon: Layers, accent: "bg-amber-50 text-amber-600" },
];

export default function BillingPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row } | null>(null);
  const [viewing, setViewing] = useState<Row | null>(null);
  const [cancelRow, setCancelRow] = useState<Row | null>(null);
  const [reminderAll, setReminderAll] = useState(false);
  const [query, setQuery] = useState("");
  // Session -> Class -> Section (by id): a class belongs to a session and a
  // section to a class, so each level resets the ones under it.
  const [fYear, setFYearRaw] = useState("");
  const [fClass, setFClassRaw] = useState("");
  const [fSection, setFSection] = useState("");
  const setFYear = (v: string) => { setFYearRaw(v); setFClassRaw(""); setFSection(""); };
  const setFClass = (v: string) => { setFClassRaw(v); setFSection(""); };
  const [fFeeType, setFFeeType] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  let acc = 0;

  const invoicesQ = useQuery({
    queryKey: ["billing-invoices"],
    queryFn: async () => (await fetchAllPages<Invoice>((l, o) => api.invoicesPage(l, o))).items,
  });
  const studentsQ = useQuery({
    queryKey: ["billing-students"],
    queryFn: async () => (await fetchAllPages<StudentRecord>((l, o) => api.studentsPage(l, o))).items,
  });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = yearsQ.data?.items ?? [];
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const students = studentsQ.data ?? [];
  const classes = classesQ.data?.items ?? [];
  const sections = sectionsQ.data?.items ?? [];
  const studentById = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const sectionById = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const classById = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);

  const rows: Row[] = useMemo(() => {
    return (invoicesQ.data ?? []).map((inv) => {
      const st = inv.student_id ? studentById.get(inv.student_id) : undefined;
      const sec = st?.section_id ? sectionById.get(st.section_id) : undefined;
      const cls = sec ? classById.get(sec.class_id) : undefined;
      const status = deriveStatus(inv);
      const amountNum = Number(inv.amount);
      const paidNum = Number(inv.amount_paid);
      return {
        id: inv.id,
        studentId: inv.student_id ?? "",
        name: inv.student_name || (st ? `${st.first_name} ${st.last_name ?? ""}`.trim() : "—"),
        adm: st?.admission_no ?? "—",
        classLevelName: cls?.name ?? "",
        section: sec?.name ?? "",
        className: cls ? `${cls.name}${sec ? ` · ${sec.name}` : ""}` : "—",
        classId: cls?.id ?? "",
        sectionId: sec?.id ?? "",
        yearId: cls?.academic_year_id ?? "",
        day: (inv.due_date || inv.created_at || "").slice(0, 10),
        feeType: (inv.title || "").split("—")[0]!.trim() || inv.title,
        invoice: inv.invoice_no || `INV/${inv.id.slice(0, 8).toUpperCase()}`,
        amountNum, paidNum,
        balanceNum: status === "Cancelled" ? 0 : Math.max(0, amountNum - paidNum),
        due: fmtDate(inv.due_date), status,
      };
    });
  }, [invoicesQ.data, studentById, sectionById, classById]);

  // Cancelled invoices are listed (filter "Cancelled") but never counted.
  const live = useMemo(() => rows.filter((r) => r.status !== "Cancelled"), [rows]);

  const feeTypes = [...new Set(rows.map((r) => r.feeType))].filter(Boolean).sort();
  const statusList: Status[] = ["Paid", "Partial", "Overdue", "Pending", "Cancelled"];
  const yearOptions = years.map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }));
  // Only the picked session's classes, and only the picked class's sections.
  const classOptions = classes
    .filter((c) => c.academic_year_id === fYear)
    .sort(compareClasses)
    .map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = sections
    .filter((s) => s.class_id === fClass)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ value: s.id, label: s.name }));

  const q = query.trim().toLowerCase();
  // Session, Class and Section read where the invoice's student sits (the
  // session of their class); the date range reads the invoice's own date.
  const passes = (r: Row, skipFeeType = false) => {
    if (fYear && r.yearId !== fYear) return false;
    if (fSection ? r.sectionId !== fSection : fClass && r.classId !== fClass) return false;
    if (!skipFeeType && fFeeType && r.feeType !== fFeeType) return false;
    if (fStatus ? r.status !== fStatus : r.status === "Cancelled") return false;
    if (!inRange(r.day, fFrom, fTo)) return false;
    if (q && ![r.name, r.adm, r.invoice].some((v) => v.toLowerCase().includes(q))) return false;
    return true;
  };
  const filteredRows = rows.filter((r) => passes(r));
  const feeTypeOptions = distinctOptions(rows.filter((r) => passes(r, true)), (r) => r.feeType, { keep: fFeeType });
  const activeFilters = [query, fYear, fClass, fSection, fFeeType, fStatus, fFrom, fTo].filter(Boolean).length;
  const clearFilters = () => { setQuery(""); setFYear(""); setFFeeType(""); setFStatus(""); setFFrom(""); setFTo(""); };
  const filterKey = [query, fYear, fClass, fSection, fFeeType, fStatus, fFrom, fTo].join("|");
  const [offset, setOffset] = useClampedOffset(filteredRows.length, PER, filterKey);
  const pageRows = filteredRows.slice(offset, offset + PER);
  const withDues = live.filter((r) => r.balanceNum > 0);

  const t = useMemo(() => {
    const billed = live.reduce((s, r) => s + r.amountNum, 0);
    const collected = live.reduce((s, r) => s + r.paidNum, 0);
    const overdueRows = live.filter((r) => r.status === "Overdue");
    const by = (st: Status) => live.filter((r) => r.status === st).length;
    return {
      billed, collected, pending: Math.max(0, billed - collected),
      overdue: overdueRows.reduce((s, r) => s + r.balanceNum, 0),
      count: live.length, overdueCount: overdueRows.length,
      paid: by("Paid"), partial: by("Partial"), pendingN: by("Pending"), overdueN: by("Overdue"),
    };
  }, [live]);

  const stats = [
    { label: "Total Fee Collection", value: lakh(t.collected), sub: "All time", subTone: "text-emerald-600" },
    { label: "Pending Dues", value: lakh(t.pending), sub: "Needs follow-up", subTone: "text-orange-500" },
    { label: "Invoices Issued", value: t.count.toLocaleString("en-IN"), sub: "Excluding cancelled", subTone: "text-blue-600" },
    { label: "Overdue Accounts", value: String(t.overdueCount), sub: "Parents to notify", subTone: "text-red-500" },
  ];
  const summary = [
    { label: "Collected", value: lakh(t.collected), tone: "text-emerald-600" },
    { label: "Pending", value: lakh(t.pending), tone: "text-amber-600" },
    { label: "Overdue", value: lakh(t.overdue), tone: "text-red-500" },
    { label: "Invoices", value: String(t.count), tone: "text-blue-600" },
  ];
  const donutTotal = Math.max(1, t.count);
  const donut = [
    { label: "Paid", n: t.paid, color: "#10b981", text: "text-emerald-600" },
    { label: "Partial", n: t.partial, color: "#f59e0b", text: "text-amber-600" },
    { label: "Pending", n: t.pendingN, color: "#3b82f6", text: "text-blue-600" },
    { label: "Overdue", n: t.overdueN, color: "#ef4444", text: "text-red-500" },
  ].map((d) => ({ ...d, pct: Math.round((d.n / donutTotal) * 100) }));

  const loading = invoicesQ.isLoading || studentsQ.isLoading;
  const refresh = () => qc.invalidateQueries({ queryKey: ["billing-invoices"] });

  const cancelM = useMutation({
    mutationFn: (row: Row) => api.cancelInvoice(row.id),
    onSuccess: async (_r, row) => { setCancelRow(null); await refresh(); notify(`Invoice ${row.invoice} cancelled`); },
    onError: (e) => notify(errText(e, "Could not cancel the invoice.")),
  });
  const remindM = useMutation({
    mutationFn: (ids: string[]) => api.sendFeeReminders(ids),
    onSuccess: (r) => {
      setReminderAll(false);
      notify(r.reminders_sent > 0 ? `Reminders sent to ${r.reminders_sent} parent/student account(s)` : "No linked parent or student account to notify");
    },
    onError: (e) => notify(errText(e, "Could not send the reminders.")),
  });

  function exportCsv() {
    downloadCsv(
      "invoices",
      ["Student Name", "Adm No", "Class", "Fee Type", "Invoice No", "Amount", "Paid", "Balance", "Due Date", "Status"],
      filteredRows.map((r) => [r.name, r.adm, r.className, r.feeType, r.invoice, inr(r.amountNum), inr(r.paidNum), inr(r.balanceNum), r.due, r.status]),
    );
    notify("Invoice list exported");
  }

  return (
    <>
      <PageTitle>{"Fee Invoices"}</PageTitle>
      <StatsBar
        actions={
          <>
            <Link href="/payments/student-fee" className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700"><Wallet className="h-4 w-4" /> Collect Fee</Link>
            <button data-feedback="off" onClick={() => setCreating(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><FileText className="h-4 w-4" /> Create Invoice</button>
            <button data-feedback="off" onClick={exportCsv} disabled={!rows.length} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Export</button>
          </>
        }
      >
        {stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={loading || invoicesQ.isError ? "—" : s.value} hint={<span className={s.subTone}>{s.sub}</span>} />
        ))}
      </StatsBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <FilterBar active={activeFilters} onClear={clearFilters}>
              <FilterSearch value={query} onChange={setQuery} placeholder="Student, admission no or invoice no" />
              <FilterSelect label="Session" value={fYear} onChange={setFYear} options={yearOptions} allLabel="All sessions" loading={yearsQ.isLoading} />
              <FilterSelect label="Class" value={fClass} onChange={setFClass} options={classOptions} allLabel="All classes" dependsOn={{ label: "Session", value: fYear }} loading={classesQ.isLoading} />
              <FilterSelect label="Section" value={fSection} onChange={setFSection} options={sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: fClass }} loading={sectionsQ.isLoading} />
              <FilterSelect label="Fee type" value={fFeeType} onChange={setFFeeType} options={feeTypeOptions} allLabel="All fee types" />
              <FilterSelect label="Status" value={fStatus} onChange={setFStatus} options={statusList.map((s) => ({ value: s, label: s }))} allLabel="All (not cancelled)" />
              <FilterDate label="Due from" value={fFrom} onChange={setFFrom} max={fTo} />
              <FilterDate label="Due to" value={fTo} onChange={setFTo} min={fFrom} />
            </FilterBar>
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-ink-900">Invoice Register</h2>
              <span className="text-xs text-slate-400">{filteredRows.length} of {rows.length}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3 font-medium">Student Name</th>
                    <th className="py-3 pr-3 font-medium">Adm No</th>
                    <th className="py-3 pr-3 font-medium">Class</th>
                    <th className="py-3 pr-3 font-medium">Fee Type</th>
                    <th className="py-3 pr-3 font-medium">Invoice No</th>
                    <th className="py-3 pr-3 font-medium">Amount</th>
                    <th className="py-3 pr-3 font-medium">Paid</th>
                    <th className="py-3 pr-3 font-medium">Balance</th>
                    <th className="py-3 pr-3 font-medium">Due Date</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && (
                    <tr><td colSpan={11} className="py-10 text-center text-slate-400"><Loader2 className="mx-auto h-6 w-6 animate-spin" /></td></tr>
                  )}
                  {!loading && invoicesQ.isError && (
                    <tr><td colSpan={11} className="py-8 text-center text-sm">
                      <span className="text-rose-600">Couldn&apos;t load the invoices.</span>{" "}
                      <button onClick={() => invoicesQ.refetch()} className="font-semibold text-brand-600 hover:underline">Retry</button>
                    </td></tr>
                  )}
                  {!loading && !invoicesQ.isError && filteredRows.length === 0 && (
                    <tr><td colSpan={11} className="py-8 text-center text-sm text-slate-400">{rows.length ? "No invoices match your filters." : "No invoices have been raised yet."}</td></tr>
                  )}
                  {!loading && pageRows.map((r) => (
                    <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3">
                        {r.studentId ? (
                          <Link href={`/students/${r.studentId}`} className="group flex items-center gap-3" title="Open profile">
                            <Avatar name={r.name} className="h-8 w-8" />
                            <span className="font-medium text-ink-800 group-hover:text-brand-700 group-hover:underline">{r.name}</span>
                          </Link>
                        ) : (
                          <div className="flex items-center gap-3">
                            <Avatar name={r.name} className="h-8 w-8" />
                            <span className="font-medium text-ink-800">{r.name}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{r.adm}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{r.className}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{r.feeType}</td>
                      <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{r.invoice}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-slate-700">{inr(r.amountNum)}</td>
                      <td className={`py-3.5 pr-3 font-semibold tabular-nums ${r.status === "Paid" ? "text-emerald-600" : r.paidNum > 0 ? "text-amber-600" : "text-slate-500"}`}>{inr(r.paidNum)}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{inr(r.balanceNum)}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{r.due}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[r.status]}`}>{r.status}</span></td>
                      <td className="py-3.5 pr-1">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => setViewing(r)} title="View invoice" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Eye className="h-4 w-4" /></button>
                          <button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu(menu?.row.id === r.id ? null : { x: b.right, y: b.bottom, row: r }); }} title="More actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager offset={offset} limit={PER} total={filteredRows.length} onOffset={setOffset} />
            {filteredRows.length <= PER && (
              <div className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-500">
                {filteredRows.length} matching {filteredRows.length === 1 ? "invoice" : "invoices"}.
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="font-semibold text-ink-900">Fees</h2>
            <div className="mt-4 space-y-2.5">
              {shortcuts.map((a) => (
                <Link key={a.label} href={a.href} className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left transition hover:border-brand-200 hover:bg-brand-50">
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${a.accent}`}><a.icon className="h-4 w-4" /></span>
                  <span className="flex-1 text-sm font-medium text-slate-700">{a.label}</span>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
              ))}
              <button data-feedback="off" onClick={() => setReminderAll(true)} disabled={!withDues.length} className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left transition hover:border-brand-200 hover:bg-brand-50 disabled:opacity-50">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600"><Send className="h-4 w-4" /></span>
                <span className="flex-1 text-sm font-medium text-slate-700">Remind everyone with dues</span>
                <ChevronRight className="h-4 w-4 text-slate-300" />
              </button>
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Fees Summary</h2>
            <div className="mt-4 space-y-3">
              {summary.map((s) => (
                <div key={s.label} className="flex items-center justify-between text-sm">
                  <span className="text-ink-700">{s.label}</span>
                  <span className={`font-semibold tabular-nums ${s.tone}`}>{loading || invoicesQ.isError ? "—" : s.value}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Collection Status</h2>
            <div className="mt-4 flex items-center gap-4">
              <div className="relative grid h-28 w-28 shrink-0 place-items-center">
                <svg viewBox="0 0 36 36" className="h-28 w-28 -rotate-90" role="img" aria-label="Invoices by status">
                  {donut.map((d) => {
                    const seg = (
                      <circle key={d.label} cx="18" cy="18" r="15.9155" fill="none" stroke={d.color} strokeWidth="4" pathLength={100} strokeDasharray={`${d.pct} ${100 - d.pct}`} strokeDashoffset={-acc} />
                    );
                    acc += d.pct;
                    return seg;
                  })}
                </svg>
              </div>
              <div className="flex-1 space-y-1.5">
                {donut.map((d) => (
                  <div key={d.label} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} /> {d.label}</span>
                    <span className={`font-medium ${d.text}`}>{d.pct}% ({d.n})</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      </div>

      {creating && (
        <CreateInvoiceModal
          students={students}
          feeTypes={feeTypes}
          onClose={() => setCreating(false)}
          onCreated={async (inv) => { setCreating(false); await refresh(); notify(`${inv.invoice_no ? `Invoice ${inv.invoice_no}` : "Invoice"} raised for ${inv.student_name ?? "the student"}`); }}
        />
      )}
      {viewing && (
        <InvoiceViewModal
          row={viewing}
          onClose={() => setViewing(null)}
          onSendReminder={() => remindM.mutate([viewing.id])}
          reminding={remindM.isPending}
        />
      )}
      {cancelRow && (
        <ConfirmModal
          title="Cancel this invoice?" tone="danger" confirmLabel="Cancel invoice" confirmIcon={<Ban className="h-4 w-4" />}
          message={<>This voids invoice <b>{cancelRow.invoice}</b> for <b>{cancelRow.name}</b> ({inr(cancelRow.balanceNum)} outstanding). It stays on the register as Cancelled and no longer counts as owed. This can&apos;t be undone.</>}
          onClose={() => setCancelRow(null)} onConfirm={() => cancelM.mutate(cancelRow)} busy={cancelM.isPending}
        />
      )}
      {reminderAll && (
        <ConfirmModal
          title="Send payment reminders?" confirmLabel="Send reminders" confirmIcon={<Send className="h-4 w-4" />}
          message={<>Notify the families on <b>{withDues.length}</b> {withDues.length === 1 ? "invoice" : "invoices"} with an outstanding balance.</>}
          onClose={() => setReminderAll(false)}
          onConfirm={() => remindM.mutate(withDues.map((r) => r.id))}
          busy={remindM.isPending}
        />
      )}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-48 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 192) }}>
            <button onClick={() => { setViewing(menu.row); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View details</button>
            <Link href={`/fees/invoice/${menu.row.id}`} onClick={() => setMenu(null)} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Open invoice</Link>
            {menu.row.balanceNum > 0 && menu.row.studentId && (
              <Link href="/payments/student-fee" onClick={() => setMenu(null)} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Collect Fee</Link>
            )}
            {menu.row.balanceNum > 0 && (
              <button onClick={() => { remindM.mutate([menu.row.id]); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Send reminder</button>
            )}
            {menu.row.status !== "Cancelled" && menu.row.status !== "Paid" && (
              menu.row.paidNum > 0 ? (
                <p className="px-3.5 py-2 text-xs text-slate-400">Has payments — revert them in Receipts to cancel.</p>
              ) : (
                <button onClick={() => { setCancelRow(menu.row); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm font-medium text-red-600 transition hover:bg-red-50">Cancel invoice</button>
              )
            )}
          </div>
        </>
      )}
      <Toast message={toast} />
    </>
  );
}

// Read-only invoice detail with the real payment history and receipt numbers.
function InvoiceViewModal({ row, onClose, onSendReminder, reminding }: {
  row: Row;
  onClose: () => void;
  onSendReminder: () => void;
  reminding: boolean;
}) {
  const paymentsQ = useQuery({ queryKey: ["invoice-payments", row.id], queryFn: () => api.invoicePayments(row.id) });
  const payments = paymentsQ.data?.items ?? [];
  const detail: [string, string][] = [
    ["Admission No", row.adm], ["Class", row.className], ["Fee Type", row.feeType],
    ["Invoice No", row.invoice], ["Amount", inr(row.amountNum)], ["Paid", inr(row.paidNum)],
    ["Balance", inr(row.balanceNum)], ["Due Date", row.due],
  ];
  return (
    <ModalShell title="Invoice Details" subtitle={row.name} onClose={onClose}>
      <div className="space-y-5 px-6 py-5">
        <div className="flex items-center justify-between">
          <span className="font-mono text-sm text-slate-500">{row.invoice}</span>
          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[row.status]}`}>{row.status}</span>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-sm">
          {detail.map(([k, v]) => (
            <div key={k} className="flex flex-col">
              <span className="text-xs text-slate-400">{k}</span>
              <span className="font-medium text-slate-700">{v}</span>
            </div>
          ))}
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Payments</p>
          {paymentsQ.isLoading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : paymentsQ.isError ? (
            <p className="py-3 text-sm text-rose-600">Couldn&apos;t load the payments. <button onClick={() => paymentsQ.refetch()} className="font-semibold underline">Retry</button></p>
          ) : payments.length === 0 ? (
            <p className="py-3 text-sm text-slate-400">No payments recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
              {payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="flex flex-wrap items-center gap-2 text-ink-700">
                    <span className="font-mono text-xs font-semibold text-ink-800">{receiptNo(p)}</span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium uppercase text-slate-500">{p.method}</span>
                    {fmtDate(p.created_at)}
                    {p.status === "reverted" && <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-600">Reverted</span>}
                  </span>
                  <span className="font-semibold tabular-nums text-emerald-600">{inr(Number(p.amount))}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
        <Link href={`/fees/invoice/${row.id}`} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><ExternalLink className="h-4 w-4" /> Open invoice</Link>
        {row.balanceNum > 0 && (
          <button data-feedback="off" onClick={onSendReminder} disabled={reminding} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-60">
            {reminding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send Reminder
          </button>
        )}
        {row.balanceNum > 0 && (
          <Link href="/payments/student-fee" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Wallet className="h-4 w-4" /> Collect Fee</Link>
        )}
      </div>
    </ModalShell>
  );
}

const lbl = "mb-1 block text-xs font-semibold text-slate-500";

/** A one-off invoice for one student, picked from the roll — never a typed name
 *  that may match nobody (an invoice with no student reaches no family). */
function CreateInvoiceModal({ students, feeTypes, onClose, onCreated }: {
  students: StudentRecord[];
  feeTypes: string[];
  onClose: () => void;
  onCreated: (inv: Invoice) => void;
}) {
  const label = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<StudentRecord | null>(null);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState("");
  const [err, setErr] = useState("");

  const matches = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pool = term
      ? students.filter((s) =>
          label(s).toLowerCase().includes(term) ||
          (s.admission_no ?? "").toLowerCase().includes(term) ||
          (s.roll_no ?? "").toLowerCase().includes(term))
      : students;
    return pool.slice(0, 50);
  }, [q, students]);

  const create = useMutation({
    mutationFn: () => api.issueInvoice({
      student_id: picked!.id,
      student_name: label(picked!),
      title: title.trim(),
      amount: Number(amount),
      due_date: due || undefined,
    }),
    onSuccess: (inv) => onCreated(inv),
    onError: (e) => setErr(errText(e, "Could not create the invoice.")),
  });

  const submit = () => {
    setErr("");
    if (!picked) return setErr("Search and select a student.");
    if (!title.trim()) return setErr("Enter what the invoice is for.");
    if (!(Number(amount) > 0)) return setErr("Enter a valid amount.");
    create.mutate();
  };

  return (
    <ModalShell compact title="Create Invoice" subtitle="A one-off invoice for one student. Term and monthly fees come from the fee structure." onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <div className="relative">
          <label className={lbl}>Student <span className="text-red-500">*</span></label>
          {picked ? (
            <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-2.5">
              <span className="text-sm font-medium text-ink-800">{label(picked)} · {picked.admission_no}</span>
              <button type="button" onClick={() => { setPicked(null); setQ(""); setOpen(true); }} className="text-xs font-semibold text-brand-600 hover:underline">Change</button>
            </div>
          ) : (
            <>
              <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
                placeholder="Search by name, admission no or roll no…" className={inp} />
              {open && (
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-100 bg-white shadow-xl">
                  {matches.length === 0 && <div className="px-4 py-2.5 text-sm text-slate-400">No students found</div>}
                  {matches.map((s) => (
                    <button type="button" key={s.id} onClick={() => { setPicked(s); setOpen(false); }}
                      className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-brand-50">
                      <span className="text-sm font-medium text-ink-800">{label(s)}</span>
                      <span className="shrink-0 font-mono text-xs text-slate-400">{s.admission_no}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div>
          <label className={lbl}>For <span className="text-red-500">*</span></label>
          <input className={inp} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Science trip" list="billing-fee-types" />
          <datalist id="billing-fee-types">{feeTypes.map((f) => <option key={f} value={f} />)}</datalist>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Amount (₹) <span className="text-red-500">*</span></label>
            <input className={inp} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="500" />
          </div>
          <div>
            <label className={lbl}>Due date</label>
            <input type="date" className={inp} value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
        </div>
        {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}
      </div>
      <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
        <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">Cancel</button>
        <button type="button" onClick={submit} disabled={create.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Create Invoice
        </button>
      </div>
    </ModalShell>
  );
}
