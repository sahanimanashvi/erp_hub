"use client";

import { useRef, useState } from "react";
import { useRouter } from "@principal/navigation";
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Book,
  BookPlus,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { Card, StatsBar } from "@principal/components/ui";
import { ConfirmModal, FormModal, ModalShell, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type LibraryBook } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager,
  SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { addDaysIso, firstDueDate, loanDaysFrom } from "./loan-days";
import { NO_CATEGORIES_HINT, categoryNames, useLibrarySettings } from "./library-categories";
import { todayIso as localToday } from "@principal/lib/finance-ledger";
import { compareClasses } from "@principal/lib/class-order";
import { ImportBooksModal, type BookRow } from "./import-books";

function fmtDay(d: string | null) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The KPI tiles, filled from the catalogue and the loans on every render. These
// were constants ("4,782 books", "642 members") — a brand-new school opened the
// library and saw somebody else's.
const STAT_META = [
  { label: "Total Books", sub: "Copies in the catalogue" },
  { label: "Available Books", sub: "On the shelf now" },
  { label: "Issued Books", sub: "Currently issued" },
  { label: "Overdue Books", sub: "Not returned on time" },
  { label: "Total Members", sub: "Students who can borrow" },
] as const;

type Status = "Issued" | "Overdue";
type IssuedRow = {
  id: string;
  title: string;
  author: string;
  member: string;
  memberClass: string;
  on: string;
  due: string;
  status: Status;
  action: string;
  cover: string;
};
const statusStyles: Record<Status, string> = {
  Issued: "bg-blue-100 text-blue-700",
  Overdue: "bg-red-100 text-red-600",
};

const CATEGORY_COLORS = ["#3b82f6", "#14b8a6", "#0054F8", "#ef4444", "#64748b", "#f59e0b", "#a855f7", "#22c55e"];
// The built-in fallback list (Fiction, Academic, Reference ...) is gone: a book
// is filed under the categories the school made (Principal TEST 2 BUG-048).

// The Quick Actions card is gone too (Principal TEST 2 BUG-047): Add New Book,
// Import Books and Issue Book are the buttons at the top, Issue (Scan) is in
// the menu, View Members is the Total Members tile and Category Overview is the
// category card's View All. Return Book was the one action found nowhere else,
// so it moved to the top with the others.

type AlertKey = "overdue" | "lowstock" | "duetoday";
const ALERT_META: Record<AlertKey, { link: string; icon: typeof BellRing; bg: string; ring: string; iconTone: string }> = {
  overdue: { link: "View Overdue", icon: BellRing, bg: "bg-red-50", ring: "border-red-100", iconTone: "text-red-500" },
  lowstock: { link: "View Details", icon: AlertTriangle, bg: "bg-orange-50", ring: "border-orange-100", iconTone: "text-orange-500" },
  duetoday: { link: "View Due Today", icon: CalendarCheck, bg: "bg-emerald-50", ring: "border-emerald-100", iconTone: "text-emerald-500" },
};

const covers = ["bg-amber-100 text-amber-600", "bg-red-100 text-red-500", "bg-emerald-100 text-emerald-600", "bg-blue-100 text-blue-600", "bg-brand-100 text-brand-600"];

const PAGE_SIZE = 6;
const rowKey = (b: IssuedRow) => `${b.title} — ${b.member}`;

export default function LibraryPage() {
  let acc = 0;
  const router = useRouter();
  const qc = useQueryClient();
  // The real catalogue and the real loans — this screen used to run entirely on
  // a hard-coded list, so nothing it did survived a refresh.
  const booksQ = useQuery({ queryKey: ["lib-books"], queryFn: () => api.libBooks() });
  const loansQ = useQuery({ queryKey: ["lib-loans"], queryFn: () => api.libLoans(true) });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  // Class -> Student in Issue Book (sheet round 9, BUG-127): one list of the
  // whole school was the only way to find a borrower.
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["lib-loans"] });
    qc.invalidateQueries({ queryKey: ["lib-books"] });
  };

  // The school's calendar day, not UTC's: a book due today is not overdue until today ends.
  const todayIso = localToday();
  const rows: IssuedRow[] = useMemo(
    () => (loansQ.data ?? []).map((l, i) => ({
      id: l.id,
      title: l.book_title,
      author: l.author || "—",
      member: l.student_name ?? "—",
      memberClass: l.class_label || "—",
      on: fmtDay(l.issued_at),
      due: fmtDay(l.due_date),
      // Overdue is the due date against today, not a stored label. Compared as
      // dates: new Date("2026-10-31") is midnight UTC, so a loan read as overdue on its due day.
      status: l.due_date && l.due_date.slice(0, 10) < todayIso ? "Overdue" : "Issued",
      action: "Return",
      cover: covers[i % covers.length] ?? covers[0]!,
    })),
    [loansQ.data, todayIso],
  );
  // ---- Everything the tiles, the category chart and the alerts show ----
  const books = useMemo(() => booksQ.data ?? [], [booksQ.data]);
  const totalCopies = books.reduce((n, b) => n + (b.total_copies || 0), 0);
  const availableCopies = books.reduce((n, b) => n + (b.available_copies || 0), 0);
  const overdueCount = rows.filter((r) => r.status === "Overdue").length;
  const dueTodayCount = (loansQ.data ?? []).filter((l) => (l.due_date ?? "").slice(0, 10) === todayIso).length;
  const outOfStock = books.filter((b) => b.total_copies > 0 && b.available_copies === 0);
  const memberCount = studentsQ.data?.meta?.total ?? studentsQ.data?.items?.length ?? 0;
  const statsLoading = booksQ.isLoading || loansQ.isLoading;
  const fmtN = (n: number) => n.toLocaleString("en-IN");
  const stats = STAT_META.map((m) => ({
    ...m,
    value: statsLoading ? "…" : fmtN(
      m.label === "Total Books" ? totalCopies
        : m.label === "Available Books" ? availableCopies
        : m.label === "Issued Books" ? rows.length
        : m.label === "Overdue Books" ? overdueCount
        : memberCount,
    ),
  }));
  const categories = useMemo(() => {
    const by = new Map<string, number>();
    for (const b of books) by.set(b.category || "Uncategorised", (by.get(b.category || "Uncategorised") ?? 0) + (b.total_copies || 0));
    const total = [...by.values()].reduce((a, n) => a + n, 0);
    return [...by.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([label, n], i) => {
        const pct = total ? Math.round((n / total) * 100) : 0;
        return { label, count: n, pct, value: `${fmtN(n)} (${pct}%)`, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length]! };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books]);
  const alerts = ([
    { key: "overdue", title: overdueCount ? `${overdueCount} book${overdueCount === 1 ? "" : "s"} overdue` : "Nothing overdue",
      desc: overdueCount ? "Past their due date and not yet returned." : "Every issued book is within its due date." },
    { key: "lowstock", title: outOfStock.length ? `${outOfStock.length} title${outOfStock.length === 1 ? "" : "s"} out of stock` : "No titles out of stock",
      desc: outOfStock.length ? outOfStock.slice(0, 3).map((b) => b.title).join(", ") + (outOfStock.length > 3 ? "…" : "") : "Every title has a copy on the shelf." },
    { key: "duetoday", title: dueTodayCount ? `${dueTodayCount} due today` : "Nothing due today",
      desc: dueTodayCount ? "Books whose return date is today." : "No returns fall due today." },
  ] as const).map((a) => ({ ...a, ...ALERT_META[a.key] }));

  const [modal, setModal] = useState<null | "book" | "import" | "issue" | "return">(null);
  const [catOpen, setCatOpen] = useState(false);
  const [info, setInfo] = useState<null | { title: string; desc: string }>(null);
  const [confirmReturn, setConfirmReturn] = useState<IssuedRow | null>(null);
  const [query, setQuery] = useState("");
  const [statusF, setStatusF] = useState<"All" | Status>("All");
  const [page, setPage] = useState(1);
  const [showAll, setShowAll] = useState(false);
  const [toast, notify] = useToast();
  const tableRef = useRef<HTMLDivElement | null>(null);
  // Setup → Library Setup: the school's own book categories and loan period.
  const libSettingsQ = useLibrarySettings();
  const libSettings = libSettingsQ.data?.value;
  const categoryOptions = useMemo(() => categoryNames(libSettings), [libSettings]);
  const loanDays = loanDaysFrom(libSettings);
  // ISO, because it is sent as the loan's due_date (a "12 Oct 2026" string was
  // being posted before, which the API rejects). Counted on the local calendar:
  // the UTC date is still yesterday before 05:30 IST, which made a one-day loan due today.
  const dueDate = addDaysIso(todayIso, loanDays);
  const earliestDue = firstDueDate(todayIso);

  const scrollToTable = () => tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  // ---- Derived: filter → paginate the issued table ----
  const filtered = rows.filter((b) => {
    if (statusF !== "All" && b.status !== statusF) return false;
    if (query) {
      const q = query.toLowerCase();
      if (![b.title, b.author, b.member, b.memberClass].some((v) => v.toLowerCase().includes(q))) return false;
    }
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const curPage = Math.min(page, totalPages);
  const from = filtered.length === 0 ? 0 : showAll ? 1 : (curPage - 1) * PAGE_SIZE + 1;
  const to = showAll ? filtered.length : Math.min(curPage * PAGE_SIZE, filtered.length);
  const visible = showAll ? filtered : filtered.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);

  const bookLabel = (b: { title: string; author: string | null; available_copies: number }) =>
    `${b.title}${b.author ? ` — ${b.author}` : ""} (${b.available_copies} available)`;
  const studentLabel = (st: { first_name: string; last_name: string | null; admission_no: string | null }) =>
    `${st.first_name} ${st.last_name ?? ""}`.trim() + (st.admission_no ? ` · ${st.admission_no}` : "");

  // Each student's class, by section; a class name that two sessions share is
  // labelled with its session so the two never merge into one choice.
  const ALL_CLASSES = "All classes";
  const { classOfStudent, classLabels } = useMemo(() => {
    const classes = classesQ.data?.items ?? [];
    const yearName = new Map((yearsQ.data?.items ?? []).map((y) => [y.id, y.name] as const));
    const dupName = new Set(classes.filter((c, i) => classes.findIndex((o) => o.name === c.name) !== i).map((c) => c.name));
    const label = new Map(classes.map((c) => [c.id, dupName.has(c.name) && yearName.get(c.academic_year_id ?? "") ? `${c.name} (${yearName.get(c.academic_year_id ?? "")})` : c.name] as const));
    const classOfSection = new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s.class_id] as const));
    const of = new Map<string, string>();
    for (const st of studentsQ.data?.items ?? []) {
      const cid = st.section_id ? classOfSection.get(st.section_id) : undefined;
      if (cid && label.has(cid)) of.set(st.id, label.get(cid)!);
    }
    const used = classes.filter((c) => [...of.values()].includes(label.get(c.id)!)).sort(compareClasses);
    return { classOfStudent: of, classLabels: [...new Set(used.map((c) => label.get(c.id)!))] };
  }, [classesQ.data, sectionsQ.data, yearsQ.data, studentsQ.data]);
  const studentsInClass = (cls: string | undefined) =>
    (studentsQ.data?.items ?? []).filter((st) => !cls || cls === ALL_CLASSES || classOfStudent.get(st.id) === cls);

  async function issueBook(v: Record<string, string>) {
    const book = books.find((b) => bookLabel(b) === (v.title ?? ""));
    const student = studentsInClass(v.class).find((st) => studentLabel(st) === (v.member ?? ""));
    if (!book) return notify("Pick a book from the catalogue");
    if (!student) return notify("Pick a student from the roll");
    if (v.due && v.due < earliestDue) return notify("The due date must be after the issue date: tomorrow or later.");
    try {
      await api.issueBook({ book_id: book.id, student_id: student.id, due_date: v.due || undefined });
      invalidate();
      setModal(null);
      setPage(1);
      notify("Book issued ✓");
    } catch (e) { notify(e instanceof Error ? e.message : "Couldn't issue the book"); }
  }

  async function addBook(v: Record<string, string>) {
    const title = (v.title ?? "").trim();
    if (!title) return notify("A title is required");
    try {
      await api.createLibBook({
        title, author: v.author || undefined,
        isbn: v.isbn || undefined, category: v.category || undefined,
        total_copies: Number(v.copies ?? 1) || 1,
      });
      invalidate();
      setModal(null);
      notify(`“${title}” added to catalog ✓`);
    } catch (e) { notify(e instanceof Error ? e.message : "Couldn't add the book"); }
  }

  async function importBooks(lines: BookRow[]) {
    // Rows from the uploaded file or the paste box — created for real, one call each.
    let ok = 0;
    let why = "";
    for (const { title, author, isbn, category, copies } of lines) {
      try {
        await api.createLibBook({
          title, author: author || undefined, isbn: isbn || undefined,
          category: category || undefined, total_copies: copies || 1,
        });
        ok += 1;
      } catch (e) {
        // Keep importing the rest, and say why the first one was refused (a
        // category the school has not made, a duplicate ISBN ...).
        if (!why) why = e instanceof Error ? e.message : "";
      }
    }
    invalidate();
    setModal(null);
    notify(`${ok} of ${lines.length} book${lines.length === 1 ? "" : "s"} imported${ok < lines.length && why ? `. Not imported: ${why}` : " ✓"}`);
  }

  async function returnRow(b: IssuedRow) {
    try {
      await api.returnBook(b.id);
      invalidate();
      setConfirmReturn(null);
      notify(`“${b.title}” returned ✓`);
    } catch (e) { notify(e instanceof Error ? e.message : "Couldn't record the return"); }
  }

  async function remindRow(b: IssuedRow) {
    try {
      const r = await api.remindOverdueLoan(b.id);
      const who = [r.student ? b.member : "", r.parents ? `${r.parents} parent${r.parents === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
      notify(`Reminder sent to ${who} ✓`);
    } catch (e) { notify(e instanceof Error ? e.message : "Couldn't send the reminder"); }
  }

  async function returnByKey(v: Record<string, string>) {
    const row = rows.find((b) => rowKey(b) === (v.book ?? ""));
    if (!row) return notify("Pick an issued book");
    await returnRow(row);
    setModal(null);
  }

  // ---- View-all / KPI / alert handlers: filter + scroll to the issued table ----
  function focusTable(status: "All" | Status) {
    setStatusF(status);
    setQuery("");
    setShowAll(true);
    setPage(1);
    scrollToTable();
  }

  function kpiView(label: string) {
    switch (label) {
      case "Issued Books": focusTable("Issued"); notify("Showing issued books"); break;
      case "Overdue Books": focusTable("Overdue"); notify("Showing overdue books"); break;
      case "Total Members": router.push("/students"); break;
      default: focusTable("All"); notify(`Showing all ${label.toLowerCase()}`); break;
    }
  }

  function alertAction(a: (typeof alerts)[number]) {
    switch (a.key) {
      case "overdue": focusTable("Overdue"); notify("Showing overdue books"); break;
      case "duetoday": focusTable("All"); notify(dueTodayCount ? `${dueTodayCount} due for return today` : "Nothing is due today"); break;
      default: setInfo({ title: a.title, desc: a.desc }); break;
    }
  }

  return (
    <>
      {/* Header + actions */}
      <PageTitle>{"Issue & Return"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            <button data-feedback="off" onClick={() => setModal("book")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><BookPlus className="h-4 w-4 text-brand-600" /> Add New Book</button>
            <button data-feedback="off" onClick={() => setModal("import")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Upload className="h-4 w-4 text-brand-600" /> Import Books</button>
            <button data-feedback="off" onClick={() => setModal("return")} disabled={rows.length === 0} title={rows.length ? undefined : "No books are out on loan"} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><RotateCcw className="h-4 w-4 text-brand-600" /> Return Book</button>
            <button data-feedback="off" onClick={() => setModal("issue")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Send className="h-4 w-4" /> Issue Book</button>
          </>
        }
      >
        {stats.map((s) => (
          <button key={s.label} type="button" onClick={() => kpiView(s.label)} className="min-w-0 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-left">
            <p className="truncate text-xl font-bold leading-tight text-ink-900">{s.value}</p>
            <p className="mt-0.5 truncate text-xs text-slate-500">{s.label}</p>
            <p className="mt-0.5 truncate text-[11px] text-slate-400">{s.sub}</p>
          </button>
        ))}
      </StatsBar>

      {/* Filter bar */}
      <Card className="mt-6 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Search</label>
          <div className="relative">
            <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="Search by title, author, member..." className={`${inp} pr-10`} />
            <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Status</label>
          <select value={statusF} onChange={(e) => { setStatusF(e.target.value as "All" | Status); setPage(1); }} className={`${inp} w-32`}>
            <option value="All">All Status</option>
            <option value="Issued">Issued</option>
            <option value="Overdue">Overdue</option>
          </select>
        </div>
        <button onClick={() => { setStatusF("All"); setQuery(""); setPage(1); setShowAll(false); notify("Filters reset ✓"); }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><SlidersHorizontal className="h-4 w-4 text-brand-600" /> Reset Filters</button>
      </Card>

      {/* Issued books + category overview */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_1fr]">
        {/* Recently Issued Books */}
        <div ref={tableRef} className="min-w-0 scroll-mt-6">
          <Card className="min-w-0">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Recently Issued Books</h2>
              <button onClick={() => { setShowAll((v) => !v); setPage(1); }} className="text-xs font-semibold text-brand-600 hover:text-brand-700">{showAll ? "Show Less" : "View All"}</button>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3 font-medium">Book Title</th>
                    <th className="py-3 pr-3 font-medium">Member</th>
                    <th className="py-3 pr-3 font-medium">Issued On</th>
                    <th className="py-3 pr-3 font-medium">Due Date</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="py-3 pr-1 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((b) => (
                    <tr key={b.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3">
                        <div className="flex items-center gap-3">
                          <span className={`grid h-10 w-8 shrink-0 place-items-center rounded ${b.cover}`}><Book className="h-4 w-4" /></span>
                          <div>
                            <p className="font-medium leading-tight text-ink-800">{b.title}</p>
                            <p className="text-xs text-slate-400">{b.author}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-700">{b.member}</p>
                        <p className="text-xs text-slate-400">{b.memberClass}</p>
                      </td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.on}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.due}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[b.status]}`}>{b.status}</span></td>
                      <td className="py-3.5 pr-1 text-right">
                        {b.status === "Overdue" && (
                          <button onClick={() => remindRow(b)} className="mr-2 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50">Reminder</button>
                        )}
                        <button onClick={() => setConfirmReturn(b)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50">{b.action}</button>
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr><td colSpan={6} className="py-10 text-center text-sm text-slate-400">No issued books match your filters.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-xs text-slate-500">{filtered.length === 0 ? "No records" : `Showing ${from} to ${to} of ${filtered.length}`}</p>
              <div className="flex items-center gap-2">
                {!showAll && totalPages > 1 && (
                  <>
                    <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={curPage === 1} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
                    <span className="px-1 text-xs font-medium text-slate-500">Page {curPage} of {totalPages}</span>
                    <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={curPage === totalPages} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
                  </>
                )}
                <button onClick={() => { setShowAll((v) => !v); setPage(1); }} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-600 hover:text-brand-700">{showAll ? "Show Paged" : "View All Issued Books"} <ArrowRight className="h-4 w-4" /></button>
              </div>
            </div>
          </Card>
        </div>

        {/* Right column */}
        <div className="space-y-6">
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Book Category Overview</h2>
              <button onClick={() => setCatOpen(true)} className="text-xs font-semibold text-brand-600 hover:text-brand-700">View All</button>
            </div>
            {categories.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No books in the catalogue yet — add one to see the breakdown.</p>
            ) : (
            <div className="mt-4 flex items-center gap-5">
              <div className="relative grid h-32 w-32 shrink-0 place-items-center">
                <svg viewBox="0 0 36 36" className="h-32 w-32 -rotate-90">
                  {categories.map((cat) => {
                    const seg = (
                      <circle key={cat.label} cx="18" cy="18" r="15.9155" fill="none" stroke={cat.color} strokeWidth="4" pathLength={100} strokeDasharray={`${cat.pct} ${100 - cat.pct}`} strokeDashoffset={-acc} />
                    );
                    acc += cat.pct;
                    return seg;
                  })}
                </svg>
                <div className="absolute text-center">
                  <p className="text-lg font-bold text-ink-900">{fmtN(totalCopies)}</p>
                  <p className="text-[10px] text-slate-400">Total</p>
                </div>
              </div>
              <div className="flex-1 space-y-1.5">
                {categories.map((cat) => (
                  <div key={cat.label} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: cat.color }} /> {cat.label}</span>
                    <span className="font-medium text-slate-500">{cat.value}</span>
                  </div>
                ))}
              </div>
            </div>
            )}
          </Card>
        </div>
      </div>

      {/* Library Alerts */}
      <Card className="mt-6">
        <div className="mb-4 flex items-center gap-2">
          <BellRing className="h-4 w-4 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Library Alerts &amp; Notifications</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {alerts.map((a) => (
            <div key={a.title} className={`rounded-xl border ${a.ring} ${a.bg} p-4`}>
              <div className="flex items-start gap-3">
                <a.icon className={`mt-0.5 h-5 w-5 shrink-0 ${a.iconTone}`} />
                <div>
                  <p className="text-sm font-semibold text-ink-800">{a.title}</p>
                  <p className="text-xs text-slate-500">{a.desc}</p>
                  <button onClick={() => alertAction(a)} className="mt-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700">{a.link}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <BookCatalogue books={books} schoolCategories={categoryOptions} loading={booksQ.isLoading} error={booksQ.isError} onChanged={invalidate} notify={notify} />

      {modal === "issue" && (
        <FormModal
          title="Issue Book"
          subtitle="Lend a book to a member"
          submitLabel="Issue Book"
          submitIcon={<Send className="h-4 w-4" />}
          onClose={() => setModal(null)}
          onSubmit={issueBook}
          fields={[
            { name: "title", label: "Book", type: "select", required: true, full: true, placeholder: "Select a book…",
              options: books.filter((b) => b.available_copies > 0).map(bookLabel) },
            { name: "class", label: "Class", type: "select", full: true,
              options: [ALL_CLASSES, ...classLabels] },
            { name: "member", label: "Student", type: "select", required: true, full: true, placeholder: "Select a student…",
              resetOn: "class", options: (v) => studentsInClass(v.class).map(studentLabel) },
            { name: "due", label: "Due Date", type: "date", defaultValue: dueDate, min: earliestDue, minLabel: "tomorrow (the day after it is issued)" },
          ]}
        />
      )}
      {modal === "book" && (
        <FormModal
          title="Add New Book"
          subtitle="Add a book to the library catalog"
          submitLabel="Add Book"
          submitIcon={<BookPlus className="h-4 w-4" />}
          onClose={() => setModal(null)}
          onSubmit={addBook}
          fields={[
            { name: "title", label: "Book Title", required: true, full: true, placeholder: "e.g. Atomic Habits" },
            { name: "author", label: "Author", placeholder: "e.g. James Clear" },
            { name: "isbn", label: "ISBN", placeholder: "e.g. 978-1847941831" },
            { name: "category", label: "Category", type: "select", options: categoryOptions,
              placeholder: libSettingsQ.isLoading ? "Loading categories…" : categoryOptions.length ? "Choose a category (optional)" : NO_CATEGORIES_HINT },
            { name: "copies", label: "Copies", type: "number", placeholder: "e.g. 5" },
          ]}
        />
      )}
      {modal === "import" && (
        <ImportBooksModal onClose={() => setModal(null)} onImport={importBooks} />
      )}
      {modal === "return" && (
        <FormModal
          title="Return Book"
          subtitle="Mark an issued book as returned"
          submitLabel="Return Book"
          submitIcon={<RotateCcw className="h-4 w-4" />}
          onClose={() => setModal(null)}
          onSubmit={returnByKey}
          fields={[
            { name: "book", label: "Issued Book", type: "select", required: true, full: true, options: rows.map(rowKey) },
          ]}
        />
      )}

      {confirmReturn && (
        <ConfirmModal
          title="Return book"
          message={<>Mark <span className="font-semibold text-ink-800">{confirmReturn.title}</span> issued to <span className="font-semibold text-ink-800">{confirmReturn.member}</span> as returned?</>}
          confirmLabel="Return Book"
          confirmIcon={<RotateCcw className="h-4 w-4" />}
          onClose={() => setConfirmReturn(null)}
          onConfirm={() => returnRow(confirmReturn)}
        />
      )}

      {catOpen && (
        <ModalShell title="Book Categories" subtitle="Distribution across the catalog" onClose={() => setCatOpen(false)}>
          <div className="space-y-3 px-6 py-5">
            {categories.length === 0 && <p className="text-sm text-slate-500">No books in the catalogue yet.</p>}
            {categories.map((cat) => (
              <div key={cat.label} className="flex items-center gap-3">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: cat.color }} />
                <span className="w-24 shrink-0 text-sm font-medium text-slate-700">{cat.label}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-2 rounded-full" style={{ width: `${cat.pct}%`, backgroundColor: cat.color }} />
                </div>
                <span className="w-24 shrink-0 text-right text-xs font-medium text-slate-500">{cat.value}</span>
              </div>
            ))}
            <div className="flex justify-end border-t border-slate-100 pt-4">
              <button onClick={() => setCatOpen(false)} className="h-11 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">Done</button>
            </div>
          </div>
        </ModalShell>
      )}

      {info && (
        <ModalShell compact title={info.title} onClose={() => setInfo(null)}>
          <div className="space-y-5 px-6 py-5">
            <p className="text-sm text-ink-700">{info.desc}</p>
            <div className="flex justify-end border-t border-slate-100 pt-4">
              <button onClick={() => setInfo(null)} className="h-11 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">Got it</button>
            </div>
          </div>
        </ModalShell>
      )}

      <Toast message={toast} />
    </>
  );
}

/* ---------- Book catalogue: every title, with its filters, delete and bulk delete ---------- */
const BOOKS_PER = 25;
// What DELETE /lib/books/{id} does: the book row and every loan of it go, open
// loans included — the server does not refuse a book with copies out.
const BOOK_DELETE_CONSEQUENCE =
  "Each book is removed from the catalogue permanently, together with its whole loan history. Copies still out on loan lose their loan record too, so return those first.";

function BookCatalogue({ books, schoolCategories = [], loading, error, onChanged, notify }: {
  books: LibraryBook[];
  /** The categories the school made in Library Setup. */
  schoolCategories?: string[];
  loading: boolean;
  error: boolean;
  onChanged: () => void;
  notify: (m: string) => void;
}) {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [author, setAuthor] = useState("");
  const [avail, setAvail] = useState("");
  const passes = (b: LibraryBook, skip?: "category" | "author" | "avail") => {
    const t = q.trim().toLowerCase();
    if (t && ![b.title, b.author, b.isbn, b.category].some((v) => (v ?? "").toLowerCase().includes(t))) return false;
    if (skip !== "category" && category && (b.category || "Uncategorised") !== category) return false;
    if (skip !== "author" && author && (b.author ?? "") !== author) return false;
    if (skip !== "avail" && avail) {
      const out = b.available_copies <= 0;
      if (avail === "available" ? out : avail === "out" ? !out : b.available_copies >= b.total_copies) return false;
    }
    return true;
  };
  const filtered = books.filter((b) => passes(b));
  // Each filter offers the values among the books the other filters keep.
  // The categories the school made in Library Setup are offered even before a
  // book is filed under them, shown "(0)": the filter read only the books'
  // own categories, so a category just made was missing from it (Principal
  // TEST 2 BUG-046 re-test).
  const categoryOptions = (() => {
    const seen = distinctOptions(books.filter((b) => passes(b, "category")), (b) => b.category || "Uncategorised", { keep: category });
    const have = new Set(seen.map((o) => o.value));
    const made = schoolCategories.filter((c) => !have.has(c)).map((c) => ({ value: c, label: `${c} (0)` }));
    return [...seen, ...made].sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true }));
  })();
  const authorOptions = distinctOptions(books.filter((b) => passes(b, "author")), (b) => b.author, { keep: author });
  const active = [q, category, author, avail].filter(Boolean).length;
  const clear = () => { setQ(""); setCategory(""); setAuthor(""); setAvail(""); };
  const key = [q, category, author, avail].join("|");
  const [offset, setOffset] = useClampedOffset(filtered.length, BOOKS_PER, key);
  const pageRows = filtered.slice(offset, offset + BOOKS_PER);
  const selection = useBulkSelection(pageRows.map((b) => b.id), key);
  const [delBook, setDelBook] = useState<LibraryBook | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const delOne = useMutation({
    mutationFn: (id: string) => api.deleteLibBook(id),
    onSuccess: () => { onChanged(); notify(`“${delBook?.title ?? "Book"}” deleted`); setDelBook(null); },
    onError: (e) => { setDelBook(null); notify(e instanceof Error ? e.message : "Couldn't delete the book"); },
  });
  const delMany = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? filtered.map((b) => b.id) : selection.ids, api.deleteLibBook),
    onSuccess: (r) => { onChanged(); setBulkOpen(false); selection.clear(); notify(bulkMessage(r.done === 1 ? "book" : "books", r)); },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn't delete the books"); },
  });
  const n = selection.count(filtered.length);

  return (
    <Card className="mt-6 p-0">
      <div className="space-y-3 border-b border-slate-100 px-5 py-4">
        <h2 className="font-semibold text-ink-900">Book Catalogue <span className="text-sm font-normal text-slate-400">· {filtered.length} of {books.length} titles</span></h2>
        <FilterBar active={active} onClear={clear}>
          <FilterSearch value={q} onChange={setQ} placeholder="Title, author, ISBN" />
          <FilterSelect label="Category" value={category} onChange={setCategory} options={categoryOptions} allLabel="All categories" />
          <FilterSelect label="Author" value={author} onChange={setAuthor} options={authorOptions} allLabel="All authors" />
          <FilterSelect
            label="Availability"
            value={avail}
            onChange={setAvail}
            allLabel="Any"
            options={[{ value: "available", label: "On the shelf" }, { value: "all-in", label: "Every copy in" }, { value: "out", label: "All copies out" }]}
          />
        </FilterBar>
        <BulkActionBar selection={selection} total={filtered.length} noun="books">
          <BulkDeleteButton onClick={() => setBulkOpen(true)} />
        </BulkActionBar>
      </div>
      {loading ? (
        <p className="px-5 py-10 text-center text-sm text-slate-400">Loading…</p>
      ) : error ? (
        <p className="px-5 py-10 text-center text-sm text-rose-600">Couldn&apos;t load the catalogue.</p>
      ) : filtered.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-slate-400">{books.length ? "No books match your filters." : "No books in the catalogue yet — add one above."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                <th className="w-10 py-3 pl-5"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every book on this page" /></th>
                <th className="px-3 py-3 font-medium">Title</th>
                <th className="px-3 py-3 font-medium">Author</th>
                <th className="px-3 py-3 font-medium">Category</th>
                <th className="px-3 py-3 font-medium">ISBN</th>
                <th className="px-3 py-3 text-right font-medium">Available</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((b) => (
                <tr key={b.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="py-3 pl-5"><SelectCheckbox checked={selection.isSelected(b.id)} onChange={() => selection.toggle(b.id)} label={`Select ${b.title}`} /></td>
                  <td className="px-3 py-3 font-medium text-ink-800">{b.title}</td>
                  <td className="px-3 py-3 text-ink-700">{b.author || "—"}</td>
                  <td className="px-3 py-3 text-ink-700">{b.category || "Uncategorised"}</td>
                  <td className="px-3 py-3 font-mono text-xs text-slate-500">{b.isbn || "—"}</td>
                  <td className={`px-3 py-3 text-right tabular-nums ${b.available_copies <= 0 ? "font-semibold text-rose-600" : "text-ink-700"}`}>{b.available_copies} of {b.total_copies}</td>
                  <td className="px-5 py-3 text-right">
                    <button onClick={() => setDelBook(b)} aria-label={`Delete ${b.title}`} title="Delete" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-500"><Trash2 className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager offset={offset} limit={BOOKS_PER} total={filtered.length} onOffset={setOffset} />
        </div>
      )}
      {delBook && (
        <ConfirmModal
          title="Delete book"
          message={`Delete “${delBook.title}”? It is removed from the catalogue permanently, with its whole loan history.${delBook.available_copies < delBook.total_copies ? ` ${delBook.total_copies - delBook.available_copies} cop${delBook.total_copies - delBook.available_copies === 1 ? "y is" : "ies are"} still out on loan and ${delBook.total_copies - delBook.available_copies === 1 ? "its loan record goes" : "their loan records go"} too.` : ""}`}
          confirmLabel={delOne.isPending ? "Deleting…" : "Delete"}
          tone="danger"
          busy={delOne.isPending}
          onClose={() => setDelBook(null)}
          onConfirm={() => delOne.mutate(delBook.id)}
        />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={n}
          noun={n === 1 ? "book" : "books"}
          consequence={BOOK_DELETE_CONSEQUENCE}
          allMatching={selection.allMatching}
          busy={delMany.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => delMany.mutate()}
        />
      )}
    </Card>
  );
}
