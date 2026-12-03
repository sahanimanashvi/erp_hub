"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type AdmissionApplication, type AdmissionFollowStatus } from "@skolar/api";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, Filter, Mail, MoreVertical, Phone, Plus, Search, Settings2, Upload, X } from "lucide-react";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { AdmissionPaymentsModal } from "@principal/components/AdmissionPaymentsModal";
import { ProspectMessageModal } from "@principal/components/ProspectMessageModal";
import { EmptyState, ErrorState, Spinner, StatCard, StatsBar } from "@principal/components/ui";
import { sourceLabel } from "@principal/lib/admissions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { PageTitle } from "@principal/components/shell/PageTitle";

/**
 * Admission Enquiry: every lead the school has, from enquiry to admission. Four counts with how this month compares
 * with last, the follow-up tabs (New, Contacted, Follow Up, Converted, Not Interested), search and filters, and a
 * table with each enquiry's next action. Calling and emailing open the phone and mail apps; the menu records how
 * following up is going, converts the enquiry to an admission, or deletes it. New Enquiry opens the full form.
 */

type Tab = "all" | AdmissionFollowStatus | "converted";
const FOLLOW: Array<{ key: Exclude<AdmissionFollowStatus, never>; label: string; dot: string }> = [
  { key: "new", label: "New", dot: "bg-brand-500" },
  { key: "contacted", label: "Contacted", dot: "bg-amber-400" },
  { key: "follow_up", label: "Follow Up", dot: "bg-orange-500" },
  { key: "not_interested", label: "Not Interested", dot: "bg-rose-500" },
];
const STAGES = ["enquiry", "application", "interview", "offer", "enrolled"] as const;
const STAGE_LABEL: Record<string, string> = { enquiry: "Enquiry", application: "Application", interview: "Interview", offer: "Offer", enrolled: "Enrolled" };
const STAGE_STYLE: Record<string, string> = {
  enquiry: "bg-sky-50 text-sky-700",
  application: "bg-brand-50 text-brand-700",
  interview: "bg-amber-50 text-amber-700",
  offer: "bg-violet-50 text-violet-700",
  enrolled: "bg-emerald-50 text-emerald-700",
};
const COLUMNS = ["Class", "Parent", "Phone", "Source", "Stage", "Fees", "Date", "Next Action"] as const;
type Col = (typeof COLUMNS)[number];
const PER_PAGE = [8, 10, 20, 50];
const CONTACT_LABEL: Record<string, string> = { call: "Prefers a call", whatsapp: "Prefers WhatsApp", sms: "Prefers SMS", email: "Prefers email", any: "Any way" };

const inp = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const digits = (s: string) => s.replace(/\D/g, "");
const converted = (r: AdmissionApplication) => r.stage !== "enquiry" || !!r.enrolled_student_id;
const tabOf = (r: AdmissionApplication): Tab => (converted(r) ? "converted" : (r.follow_status ?? "new"));
// What each tab holds, said under the tabs: New and Follow Up read as buttons that did nothing (sheet round 9, BUG-73).
const TAB_HINT: Record<Tab, string> = {
  all: "Every enquiry, newest first.",
  new: "Nobody has contacted these families yet. Call them first, then mark each Contacted or Follow Up.",
  contacted: "Reached once, with no next step booked yet.",
  follow_up: "A next step is booked. Soonest first; a date in red is overdue.",
  converted: "Moved on from the enquiry stage: in the pipeline or admitted.",
  not_interested: "The family said no. Counted as Lost in Admission Reports.",
};
const NEXT_STAGE: Record<string, string | undefined> = { enquiry: "application", application: "interview", interview: "offer" };

/** This calendar month against the last, for the counts. */
function monthTrend(rows: AdmissionApplication[]) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const lastStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  const t = (r: AdmissionApplication) => (r.created_at ? new Date(r.created_at).getTime() : 0);
  const thisM = rows.filter((r) => t(r) >= start).length;
  const lastM = rows.filter((r) => t(r) >= lastStart && t(r) < start).length;
  if (lastM === 0) return { text: thisM ? `${thisM} new` : "0%", up: thisM > 0, flat: thisM === 0 };
  const pct = Math.round(((thisM - lastM) / lastM) * 100);
  return { text: `${Math.abs(pct)}%`, up: pct > 0, flat: pct === 0 };
}

function Kpi({ value, label, trend }: { value: number; label: string; trend: ReturnType<typeof monthTrend> }) {
  return (
    <StatCard
      label={label}
      value={value}
      hint={
        <>
          <span className={`inline-flex items-center gap-0.5 font-semibold ${trend.flat ? "text-slate-500" : trend.up ? "text-emerald-600" : "text-rose-600"}`}>
            {!trend.flat && (trend.up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
            {trend.text}
          </span>{" "}
          vs last month
        </>
      }
    />
  );
}

export default function AdmissionEnquiryPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const listQ = useQuery({ queryKey: ["admissions", "all"], queryFn: () => api.admissions() });
  const rows = useMemo(() => [...(listQ.data?.items ?? [])].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "")), [listQ.data]);

  // Filters: typed into a draft, applied with Filter (or Enter in the search box).
  const [tab, setTab] = useState<Tab>("all");
  const empty = { q: "", session: "all", klass: "all", source: "all", stage: "all", from: "", to: "" };
  const [draft, setDraft] = useState(empty);
  const [applied, setApplied] = useState(empty);
  const [page, setPage] = useState(1);
  const [per, setPer] = useState(8);
  const [cols, setCols] = useState<Set<Col>>(new Set(COLUMNS));
  const [colsOpen, setColsOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdmissionApplication | null>(null);
  const [delRow, setDelRow] = useState<AdmissionApplication | null>(null);
  const [payRow, setPayRow] = useState<AdmissionApplication | null>(null);
  const [messaging, setMessaging] = useState(false);
  // The Stage column sorts by where an enquiry is in the pipeline (enquiry to enrolled), and a
  // second click reverses it (Principal TEST 3 BUG-167). Every enquiry is loaded, so this orders
  // the whole list, not one page.
  const [stageSort, setStageSort] = useState<"asc" | "desc" | null>(null);

  const sources = useMemo(() => [...new Set(rows.map((r) => r.source))].sort(), [rows]);
  // Session, then the classes applied for in that session (all sessions' when none is picked).
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const sessions = useMemo(() => {
    const names = new Set<string>((yearsQ.data?.items ?? []).map((y) => y.name));
    for (const r of rows) if (r.academic_year) names.add(r.academic_year);
    return [...names].sort().reverse();
  }, [yearsQ.data, rows]);
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const classOptions = useMemo(() => {
    const level = new Map<string, number>();
    for (const c of classesQ.data?.items ?? []) if (!level.has(c.name)) level.set(c.name, c.level);
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (draft.session !== "all" && r.academic_year !== draft.session) continue;
      if (r.class_applied) counts.set(r.class_applied, (counts.get(r.class_applied) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => (level.get(a[0]) ?? 999) - (level.get(b[0]) ?? 999) || a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, [rows, draft.session, classesQ.data]);
  const inTabs = useMemo(() => {
    const out: Record<string, number> = { all: rows.length, converted: 0, new: 0, contacted: 0, follow_up: 0, not_interested: 0 };
    for (const r of rows) out[tabOf(r)] = (out[tabOf(r)] ?? 0) + 1;
    return out;
  }, [rows]);

  const filtered = useMemo(() => {
    const q = applied.q.trim().toLowerCase();
    const qd = digits(q);
    const out = rows.filter((r) => {
      if (tab !== "all" && tabOf(r) !== tab) return false;
      if (applied.session !== "all" && r.academic_year !== applied.session) return false;
      if (applied.klass !== "all" && r.class_applied !== applied.klass) return false;
      if (applied.source !== "all" && r.source !== applied.source) return false;
      if (applied.stage !== "all" && r.stage !== applied.stage) return false;
      const day = (r.created_at ?? "").slice(0, 10);
      if (applied.from && day < applied.from) return false;
      if (applied.to && day > applied.to) return false;
      if (!q) return true;
      if (qd.length >= 3 && digits(r.phone ?? "").includes(qd)) return true;
      return `${r.applicant_name} ${r.parent_name ?? ""} ${r.application_no} ${r.email ?? ""}`.toLowerCase().includes(q);
    });
    // Follow Up is a to-do list: the soonest next step first, undated last.
    if (tab === "follow_up") out.sort((a, b) => (a.next_action_on ?? "9999").localeCompare(b.next_action_on ?? "9999"));
    if (stageSort) {
      const rank = (r: AdmissionApplication) => {
        const i = (STAGES as readonly string[]).indexOf(r.stage);
        return i < 0 ? STAGES.length : i;
      };
      out.sort((a, b) => (stageSort === "asc" ? rank(a) - rank(b) : rank(b) - rank(a)));
    }
    return out;
  }, [rows, tab, applied, stageSort]);

  const pages = Math.max(1, Math.ceil(filtered.length / per));
  const at = Math.min(page, pages);
  const shown = filtered.slice((at - 1) * per, at * per);
  // Selection (for Message, Export and Delete). A change of tab or filter clears
  // it, so a selection made under one filter is never acted on under another.
  const selection = useBulkSelection(shown.map((r) => r.id), `${tab}|${JSON.stringify(applied)}`);
  const pickedIds = useMemo(
    () => new Set(selection.allMatching ? filtered.map((r) => r.id) : selection.ids),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selection.allMatching, selection.ids.join(","), filtered],
  );
  const [bulkOpen, setBulkOpen] = useState(false);

  const atEnquiry = rows.filter((r) => r.stage === "enquiry" && !r.enrolled_student_id);
  const inPipeline = rows.filter((r) => ["application", "interview", "offer"].includes(r.stage));
  const enrolled = rows.filter((r) => r.stage === "enrolled" || !!r.enrolled_student_id);

  const update = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) => api.updateAdmission(v.id, v.body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admissions"] });
      setEditing(null);
      notify("Follow-up saved");
    },
    onError: (e) => notify(e instanceof ApiClientError ? e.error.message : "Could not save the follow-up"),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteAdmission(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admissions"] });
      qc.invalidateQueries({ queryKey: ["admissions-summary"] });
      setDelRow(null);
      notify("Enquiry deleted");
    },
  });

  const bulkDel = useMutation({
    mutationFn: () => deleteEach([...pickedIds], api.deleteAdmission),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["admissions"] });
      qc.invalidateQueries({ queryKey: ["admissions-summary"] });
      setBulkOpen(false);
      selection.clear();
      notify(bulkMessage(r.done === 1 ? "enquiry" : "enquiries", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof ApiClientError ? e.error.message : "Could not delete the enquiries"); },
  });

  // Close an open row menu on any click elsewhere.
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(null);
    window.addEventListener("mousedown", off);
    return () => window.removeEventListener("mousedown", off);
  }, [menu]);

  const exportCsv = () => {
    const list = pickedIds.size ? filtered.filter((r) => pickedIds.has(r.id)) : filtered;
    const head = ["Enquiry No", "Applicant", "Class", "Parent", "Phone", "Email", "Source", "Stage", "Follow-up", "Date", "Next Action", "Next Action Date"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = list.map((r) => [r.application_no, r.applicant_name, r.class_applied, r.parent_name, r.phone, r.email, sourceLabel(r.source), STAGE_LABEL[r.stage], converted(r) ? "Converted" : FOLLOW.find((f) => f.key === (r.follow_status ?? "new"))?.label, (r.created_at ?? "").slice(0, 10), r.next_action, r.next_action_on].map(esc).join(","));
    const url = URL.createObjectURL(new Blob([[head.map(esc).join(","), ...lines].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `admission-enquiries-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pageNums = (() => {
    if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
    const set = new Set([1, 2, at - 1, at, at + 1, pages - 1, pages].filter((n) => n >= 1 && n <= pages));
    const out: Array<number | "…"> = [];
    [...set].sort((a, b) => a - b).forEach((n, i, arr) => {
      if (i && n - arr[i - 1]! > 1) out.push("…");
      out.push(n);
    });
    return out;
  })();
  const show = (c: Col) => cols.has(c);

  return (
    <div className="w-full space-y-5">
      <PageTitle>{"New Enquiry"}</PageTitle>
      <StatsBar
        actions={
          <>
            <Link href="/enquiries" className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-800 hover:border-brand-300">
              <FileText className="h-4 w-4" /> Enquiries
            </Link>
            <Link href="/admissions/upload-enquiry" className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-800 hover:border-brand-300">
              <Upload className="h-4 w-4" /> Import Enquiries
            </Link>
            <Link href="/admissions/enquiry/new" className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700">
              <Plus className="h-4 w-4" /> New Enquiry
            </Link>
          </>
        }
      >
        {!listQ.isLoading && !listQ.isError && (
          <>
            <Kpi value={rows.length} label="Total Enquiries" trend={monthTrend(rows)} />
            <Kpi value={atEnquiry.length} label="At Enquiry Stage" trend={monthTrend(atEnquiry)} />
            <Kpi value={inPipeline.length} label="In Pipeline" trend={monthTrend(inPipeline)} />
            <Kpi value={enrolled.length} label="Enrolled" trend={monthTrend(enrolled)} />
          </>
        )}
      </StatsBar>

      {listQ.isLoading ? (
        <Spinner />
      ) : listQ.isError ? (
        <ErrorState message="Could not load the enquiries." />
      ) : (
        <>
          <div className="space-y-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap gap-2">
              {([{ key: "all", label: "All Enquiries", dot: "" }, ...FOLLOW.slice(0, 3), { key: "converted", label: "Converted", dot: "bg-emerald-500" }, FOLLOW[3]!] as Array<{ key: Tab; label: string; dot: string }>).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setTab(t.key);
                    setPage(1);
                  }}
                  aria-pressed={tab === t.key}
                  className={`inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-medium transition ${tab === t.key ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:border-brand-300"}`}
                >
                  {t.dot && <span className={`h-2 w-2 rounded-full ${t.dot}`} />}
                  {t.label} ({inTabs[t.key] ?? 0})
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500" data-testid="tab-hint">{TAB_HINT[tab]}</p>
            <form
              className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))_minmax(0,0.9fr)_auto_minmax(0,0.9fr)_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                setApplied(draft);
                setPage(1);
              }}
            >
              <label className="relative">
                <span className="sr-only">Search enquiries</span>
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} placeholder="Search by name, phone, enquiry no..." className={`${inp} pl-10`} />
              </label>
              <label className="relative">
                <span className="sr-only">Session</span>
                <select value={draft.session} onChange={(e) => setDraft({ ...draft, session: e.target.value, klass: "all" })} className={`${inp} appearance-none pr-9`}>
                  <option value="all">All Sessions</option>
                  {sessions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </label>
              <label className="relative">
                <span className="sr-only">Class applied</span>
                <select value={draft.klass} onChange={(e) => setDraft({ ...draft, klass: e.target.value })} className={`${inp} appearance-none pr-9`}>
                  <option value="all">{draft.session === "all" ? "All Classes" : `All Classes (${draft.session})`}</option>
                  {draft.klass !== "all" && !classOptions.some(([c]) => c === draft.klass) && <option value={draft.klass}>{draft.klass} (0)</option>}
                  {classOptions.map(([c, n]) => (
                    <option key={c} value={c}>
                      {c} ({n})
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </label>
              <label className="relative">
                <span className="sr-only">Source</span>
                <select value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} className={`${inp} appearance-none pr-9`}>
                  <option value="all">All Sources</option>
                  {sources.map((s) => (
                    <option key={s} value={s}>
                      {sourceLabel(s)}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </label>
              <label className="relative">
                <span className="sr-only">Stage</span>
                {/* Picking a stage applies it at once (BUG-167); the other fields still wait for Filter. */}
                <select
                  value={draft.stage}
                  onChange={(e) => {
                    setDraft({ ...draft, stage: e.target.value });
                    setApplied({ ...applied, stage: e.target.value });
                    setPage(1);
                  }}
                  className={`${inp} appearance-none pr-9`}
                >
                  <option value="all">All Stages</option>
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {STAGE_LABEL[s]}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </label>
              <label className="relative">
                <span className="sr-only">From date</span>
                <input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className={inp} />
              </label>
              <span className="hidden self-center text-sm text-slate-400 xl:block">to</span>
              <label className="relative">
                <span className="sr-only">To date</span>
                <input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className={inp} />
              </label>
              <div className="flex gap-2">
                <button type="submit" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                  <Filter className="h-4 w-4" /> Filter
                </button>
                {JSON.stringify(applied) !== JSON.stringify(empty) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(empty);
                      setApplied(empty);
                    }}
                    className="inline-flex h-11 items-center gap-1 rounded-xl px-3 text-sm font-medium text-slate-500 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" /> Clear
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="rounded-2xl border border-slate-100 bg-white shadow-sm">
            {selection.count(filtered.length) > 0 && (
              <div className="px-4 pt-4">
                <BulkActionBar selection={selection} total={filtered.length} noun="enquiries">
                  <button type="button" onClick={() => setMessaging(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-sm font-semibold text-white hover:bg-brand-700">
                    <Mail className="h-4 w-4" /> Message
                  </button>
                  <BulkDeleteButton onClick={() => setBulkOpen(true)} />
                </BulkActionBar>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 px-4 pt-4">
              <button type="button" onClick={exportCsv} className="inline-flex h-10 items-center gap-2 rounded-xl border border-brand-200 px-4 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                <Download className="h-4 w-4" /> Export
              </button>
              <div className="relative">
                <button type="button" onClick={() => setColsOpen(!colsOpen)} aria-expanded={colsOpen} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-ink-800 hover:border-brand-300">
                  <Settings2 className="h-4 w-4" /> Columns <ChevronDown className="h-4 w-4" />
                </button>
                {colsOpen && (
                  <div className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-slate-100 bg-white p-2 shadow-lg">
                    {COLUMNS.map((c) => (
                      <label key={c} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-800 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={cols.has(c)}
                          onChange={() => {
                            const n = new Set(cols);
                            if (n.has(c)) n.delete(c);
                            else n.add(c);
                            setCols(n);
                          }}
                        />
                        {c}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {filtered.length === 0 ? (
              <EmptyState title={rows.length === 0 ? "No enquiries yet" : "No matches"} hint={rows.length === 0 ? "Add one with New Enquiry, or import a list." : "Try another tab, search or filter."} />
            ) : (
              <div className="overflow-x-auto p-4">
                <table className="w-full min-w-[1080px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="w-10 rounded-l-xl px-3 py-3">
                        <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select all on this page" />
                      </th>
                      <th className="px-3 py-3">Enquiry No.</th>
                      <th className="px-3 py-3">Applicant</th>
                      {COLUMNS.filter(show).map((c) =>
                        c === "Stage" ? (
                          <th key={c} className="whitespace-nowrap px-3 py-3" aria-sort={stageSort === "asc" ? "ascending" : stageSort === "desc" ? "descending" : "none"}>
                            <button
                              type="button"
                              data-testid="sort-stage"
                              onClick={() => {
                                setStageSort(stageSort === "asc" ? "desc" : "asc");
                                setPage(1);
                              }}
                              title={stageSort === "asc" ? "Sorted Enquiry to Enrolled; click to reverse" : stageSort === "desc" ? "Sorted Enrolled to Enquiry; click to reverse" : "Sort by stage"}
                              className={`inline-flex items-center gap-1 hover:text-brand-700 ${stageSort ? "text-brand-700" : ""}`}
                            >
                              {c}
                              {stageSort === "asc" ? <ArrowUp className="h-3.5 w-3.5" /> : stageSort === "desc" ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />}
                            </button>
                          </th>
                        ) : (
                          <th key={c} className="whitespace-nowrap px-3 py-3">
                            {c}
                          </th>
                        ),
                      )}
                      <th className="rounded-r-xl px-3 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shown.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/60" data-testid="enquiry-row">
                        <td className="px-3 py-3">
                          <SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.applicant_name}`} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          <button type="button" onClick={() => setEditing(r)} className="font-medium text-brand-600 hover:underline">
                            {r.application_no}
                          </button>
                        </td>
                        <td className="px-3 py-3 font-semibold text-ink-900">{r.applicant_name}</td>
                        {show("Class") && <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.class_applied ?? "—"}</td>}
                        {show("Parent") && <td className="px-3 py-3 text-ink-700">{r.parent_name ?? "—"}</td>}
                        {show("Phone") && (
                          <td className="whitespace-nowrap px-3 py-3 text-ink-700">
                            {r.phone ?? "—"}
                            {r.contact_mode && <span className="block text-[11px] text-slate-400">{CONTACT_LABEL[r.contact_mode]}</span>}
                          </td>
                        )}
                        {show("Source") && <td className="whitespace-nowrap px-3 py-3 text-ink-700">{sourceLabel(r.source)}</td>}
                        {show("Stage") && (
                          <td className="px-3 py-3">
                            <span className={`inline-flex rounded-md px-2.5 py-0.5 text-xs font-medium ${STAGE_STYLE[r.stage] ?? "bg-slate-100 text-slate-500"}`}>{STAGE_LABEL[r.stage] ?? r.stage}</span>
                          </td>
                        )}
                        {show("Fees") && (
                          <td className="px-3 py-3">
                            <button type="button" onClick={() => setPayRow(r)} className="flex flex-wrap gap-1" title="Payments and seat">
                              {r.form?.sold_on ? <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700">Form{r.form.returned_on ? " in" : ""}</span> : null}
                              {r.fee_status === "registration_paid" || r.fee_status === "admission_paid" ? <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700">Reg.</span> : null}
                              {r.seat?.status === "confirmed" ? (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">Seat</span>
                              ) : r.seat?.status === "reserved" ? (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">Seat held</span>
                              ) : null}
                              {!r.form?.sold_on && r.fee_status !== "registration_paid" && r.fee_status !== "admission_paid" && !r.seat?.status && <span className="text-slate-300">—</span>}
                            </button>
                          </td>
                        )}
                        {show("Date") && <td className="whitespace-nowrap px-3 py-3 text-ink-700">{fmtDate(r.created_at)}</td>}
                        {show("Next Action") && (
                          <td className="px-3 py-3 text-ink-700">
                            {r.next_action || r.next_action_on ? (
                              <span>
                                {r.next_action ?? "Follow up"}
                                {r.next_action_on && <span className={`block text-xs ${r.next_action_on < new Date().toISOString().slice(0, 10) ? "font-semibold text-rose-600" : "text-slate-500"}`}>{fmtDate(r.next_action_on)}</span>}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                        )}
                        <td className="px-3 py-3">
                          <div className="relative flex items-center gap-1" ref={menu === r.id ? menuRef : undefined}>
                            {r.phone ? (
                              <a href={`tel:${digits(r.phone)}`} title={`Call ${r.phone}`} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-700">
                                <Phone className="h-4 w-4" />
                              </a>
                            ) : (
                              <span className="p-1.5 text-slate-200" title="No phone number">
                                <Phone className="h-4 w-4" />
                              </span>
                            )}
                            {r.email ? (
                              <a href={`mailto:${r.email}`} title={`Email ${r.email}`} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-700">
                                <Mail className="h-4 w-4" />
                              </a>
                            ) : (
                              <span className="p-1.5 text-slate-200" title="No email address">
                                <Mail className="h-4 w-4" />
                              </span>
                            )}
                            <button type="button" onClick={() => setMenu(menu === r.id ? null : r.id)} aria-label={`More for ${r.applicant_name}`} aria-expanded={menu === r.id} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-ink-900">
                              <MoreVertical className="h-4 w-4" />
                            </button>
                            {menu === r.id && (
                              <div className="absolute right-0 top-8 z-20 w-52 rounded-xl border border-slate-100 bg-white p-1.5 text-sm shadow-lg">
                                <button type="button" onClick={() => { setPayRow(r); setMenu(null); }} className="block w-full rounded-lg px-3 py-2 text-left text-ink-800 hover:bg-slate-50">
                                  Payments &amp; seat
                                </button>
                                <button type="button" onClick={() => { setEditing(r); setMenu(null); }} className="block w-full rounded-lg px-3 py-2 text-left text-ink-800 hover:bg-slate-50">
                                  Update follow-up / stage
                                </button>
                                {/* The stage moves from here as well as from the pipeline (sheet round 9, BUG-73). */}
                                {!r.enrolled_student_id && NEXT_STAGE[r.stage] && (
                                  <button type="button" onClick={() => { update.mutate({ id: r.id, body: { stage: NEXT_STAGE[r.stage] } }); setMenu(null); }} className="block w-full rounded-lg px-3 py-2 text-left text-ink-800 hover:bg-slate-50">
                                    Move to {STAGE_LABEL[NEXT_STAGE[r.stage]!]}
                                  </button>
                                )}
                                {!converted(r) &&
                                  FOLLOW.filter((f) => f.key !== (r.follow_status ?? "new")).map((f) => (
                                    // Follow Up needs a date to be followed up on, so it opens the form.
                                    <button key={f.key} type="button" onClick={() => { if (f.key === "follow_up" && !r.next_action_on) setEditing({ ...r, follow_status: "follow_up" }); else update.mutate({ id: r.id, body: { follow_status: f.key } }); setMenu(null); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-ink-800 hover:bg-slate-50">
                                      <span className={`h-2 w-2 rounded-full ${f.dot}`} /> Mark {f.label.toLowerCase()}
                                    </button>
                                  ))}
                                {r.enrolled_student_id ? (
                                  <Link href={`/students/${r.enrolled_student_id}`} className="block rounded-lg px-3 py-2 text-ink-800 hover:bg-slate-50">
                                    View student
                                  </Link>
                                ) : (
                                  <Link href={`/admissions/start?enquiry=${r.id}`} className="block rounded-lg px-3 py-2 text-brand-700 hover:bg-brand-50">
                                    Convert to admission
                                  </Link>
                                )}
                                <button type="button" onClick={() => { setDelRow(r); setMenu(null); }} className="block w-full rounded-lg px-3 py-2 text-left text-rose-600 hover:bg-rose-50">
                                  Delete
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {filtered.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
                <p className="text-sm text-slate-500">
                  Showing {(at - 1) * per + 1} to {Math.min(at * per, filtered.length)} of {filtered.length} enquiries
                </p>
                <div className="flex items-center gap-1.5">
                  <button type="button" disabled={at <= 1} onClick={() => setPage(at - 1)} aria-label="Previous page" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 disabled:opacity-40">
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  {pageNums.map((n, i) =>
                    n === "…" ? (
                      <span key={`gap${i}`} className="px-1 text-slate-400">
                        …
                      </span>
                    ) : (
                      <button key={n} type="button" onClick={() => setPage(n)} aria-current={n === at ? "page" : undefined} className={`h-9 min-w-9 rounded-lg border px-2 text-sm font-medium ${n === at ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
                        {n}
                      </button>
                    ),
                  )}
                  <button type="button" disabled={at >= pages} onClick={() => setPage(at + 1)} aria-label="Next page" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 disabled:opacity-40">
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <label className="relative">
                  <span className="sr-only">Rows per page</span>
                  <select
                    value={per}
                    onChange={(e) => {
                      setPer(Number(e.target.value));
                      setPage(1);
                    }}
                    className="h-9 appearance-none rounded-lg border border-slate-200 bg-white pl-3 pr-8 text-sm text-ink-800"
                  >
                    {PER_PAGE.map((n) => (
                      <option key={n} value={n}>
                        {n} per page
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                </label>
              </div>
            )}
          </div>
        </>
      )}

      {editing && <FollowUpModal row={editing} saving={update.isPending} onClose={() => setEditing(null)} onSave={(body) => update.mutate({ id: editing.id, body })} />}
      {delRow && (
        <ConfirmModal
          title="Delete enquiry"
          message={`Delete the enquiry for ${delRow.applicant_name}? ${delRow.stage === "enrolled" ? "The enrolled student is kept — only this application record is removed." : "This removes the application record."}`}
          confirmLabel={del.isPending ? "Deleting…" : "Delete"}
          tone="danger"
          onClose={() => setDelRow(null)}
          onConfirm={() => del.mutate(delRow.id)}
        />
      )}
      {payRow && <AdmissionPaymentsModal row={payRow} onClose={() => setPayRow(null)} />}
      {messaging && <ProspectMessageModal rows={rows.filter((r) => pickedIds.has(r.id))} onClose={() => setMessaging(false)} />}
      {bulkOpen && (
        <BulkDeleteDialog
          count={pickedIds.size}
          noun={pickedIds.size === 1 ? "enquiry" : "enquiries"}
          consequence="Each enquiry record is removed permanently, with its follow-up notes. Anyone already admitted from one stays on the student roster with their fees and records; only the enquiry is gone."
          allMatching={selection.allMatching}
          busy={bulkDel.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkDel.mutate()}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}

/** Record how following up an enquiry is going: its status, the next thing to do and when. */
function FollowUpModal({ row, saving, onClose, onSave }: { row: AdmissionApplication; saving: boolean; onClose: () => void; onSave: (body: Record<string, unknown>) => void }) {
  const [status, setStatus] = useState<AdmissionFollowStatus>(row.follow_status ?? "new");
  // The stage, chosen here too (sheet round 9, BUG-73). Enrolled is reached by Convert to admission, which makes the student.
  const [stage, setStage] = useState<string>(row.stage);
  const today = new Date().toLocaleDateString("en-CA");
  const [action, setAction] = useState(row.next_action ?? "");
  const [on, setOn] = useState(row.next_action_on ?? "");
  const [assigned, setAssigned] = useState(row.assigned_to ?? "");
  const [contact, setContact] = useState(row.contact_mode ?? "");
  const [campaign, setCampaign] = useState(row.campaign_id ?? "");
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const campaignsQ = useQuery({ queryKey: ["admission-campaigns"], queryFn: () => api.admissionCampaigns() });
  const staffNames = [...new Set((staffQ.data?.items ?? []).map((st) => `${st.first_name} ${st.last_name ?? ""}`.trim()))];
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={`Follow-up for ${row.applicant_name}`}>
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-brand-600">{row.application_no}</p>
            <h2 className="text-lg font-bold text-ink-900">{row.applicant_name}</h2>
            <p className="text-sm text-slate-500">
              {[row.parent_name, row.phone, row.class_applied && `Class ${row.class_applied}`].filter(Boolean).join(" · ") || "No contact details"}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-5 space-y-4">
          <div>
            <p className="mb-1.5 text-sm font-semibold text-slate-700">Follow-up status</p>
            <div className="grid grid-cols-2 gap-2">
              {FOLLOW.map((f) => (
                <button key={f.key} type="button" onClick={() => setStatus(f.key)} aria-pressed={status === f.key} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${status === f.key ? "border-brand-500 bg-brand-50/50 font-semibold text-brand-700" : "border-slate-200 text-slate-600"}`}>
                  <span className={`h-2 w-2 rounded-full ${f.dot}`} /> {f.label}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Stage</span>
            {row.stage === "enrolled" || row.enrolled_student_id ? (
              <span className="block rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm font-semibold text-emerald-700">Enrolled: admitted as a student</span>
            ) : (
              <select value={stage} onChange={(e) => setStage(e.target.value)} className={inp} aria-label="Stage">
                {STAGES.filter((s) => s !== "enrolled").map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABEL[s]}
                  </option>
                ))}
              </select>
            )}
            {!row.enrolled_student_id && <span className="mt-1 block text-xs text-slate-400">To admit, use Convert to admission in the row menu: it creates the student.</span>}
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Next action</span>
            <input value={action} onChange={(e) => setAction(e.target.value)} maxLength={256} placeholder="e.g. Call back about the campus visit" className={inp} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Next action on{status === "follow_up" && <span className="text-red-500"> *</span>}</span>
            <input type="date" value={on} min={on && on < today ? undefined : today} onChange={(e) => setOn(e.target.value)} className={inp} />
            {status === "follow_up" && !on && <span className="mt-1 block text-xs text-amber-700">Follow Up needs the date of the next step.</span>}
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Counsellor</span>
              <input value={assigned} onChange={(e) => setAssigned(e.target.value)} maxLength={120} list="enquiry-staff" placeholder="Who follows it up" className={inp} />
              <datalist id="enquiry-staff">
                {staffNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Preferred contact</span>
              <select value={contact} onChange={(e) => setContact(e.target.value)} className={inp}>
                <option value="">Not asked</option>
                {Object.entries(CONTACT_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Campaign</span>
            <select value={campaign} onChange={(e) => setCampaign(e.target.value)} className={inp}>
              <option value="">None</option>
              {(campaignsQ.data ?? []).filter((c) => c.active || c.id === campaign).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {row.notes && <p className="whitespace-pre-line rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">{row.notes}</p>}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-xl px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button type="button" disabled={saving || (status === "follow_up" && !on)} onClick={() => onSave({ follow_status: status, next_action: action, next_action_on: on || null, assigned_to: assigned || null, contact_mode: contact || null, campaign_id: campaign || null, ...(stage !== row.stage && !row.enrolled_student_id ? { stage } : {}) })} className="h-10 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
