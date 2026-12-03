"use client";

import { useMemo, useState } from "react";
import Link from "@staff/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ArrowRight, BarChart3, CalendarCheck, ClipboardList, Download, Eye, FileText, GraduationCap, Loader2, Trophy } from "lucide-react";
import { Card } from "@staff/components/ui";
import { useMyClasses } from "@staff/lib/my-classes";
import { ConfirmModal, Toast, downloadCsv, useToast } from "@staff/components/actions";

/**
 * Reports for the classes this teacher takes.
 *
 * The two export buttons used to call a `download()` that only raised a toast
 * saying "Generating …" — no file was ever produced. They now build the CSV in
 * the browser from the same endpoints the Students and Gradebook screens read,
 * so an export always matches what is on screen.
 */
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Filename stems, named once so the confirmation dialog and the file that
 *  actually lands cannot disagree. downloadCsv appends the .csv. */
const FILE_STEM = {
  roster: "class-list",
  performance: "exam-performance",
  attendance: "attendance-report",
  assignments: "assignment-status",
} as const;

/**  Shortcuts, said as shortcuts.
 *
 *  These four cards used to read "Attendance Report — daily & monthly
 *  attendance for your classes" and then navigate to /attendance, the marking
 *  screen. Four reports were advertised and none of them existed; every card
 *  took the teacher to the module they were already trying to get a report OUT
 *  of. The reports themselves are now the exports above — these are what they
 *  always were, links to the working screens, and they no longer claim
 *  otherwise. */
/** One report as a table: what the preview draws and the CSV writes. */
type ReportTable = {
  headers: string[];
  rows: (string | number)[][];
  /** Which exam, or which span, the rows cover. */
  caption?: string;
  /** Said when there are no rows, on screen and instead of an empty file. */
  empty: string;
  /** The toast after a download of `n` rows. */
  done: (n: number) => string;
};

/** Rows drawn on the page; the export always carries them all. */
const PREVIEW_ROWS = 50;

const SHORTCUTS = [
  { title: "Mark attendance", desc: "Open the daily register for one of your classes.", icon: <CalendarCheck className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600", href: "/attendance" },
  { title: "Enter marks", desc: "Open the Gradebook to record or correct marks.", icon: <Trophy className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600", href: "/gradebook" },
  { title: "Exams & datesheets", desc: "Open Exams & Report Cards.", icon: <GraduationCap className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600", href: "/exams" },
  { title: "Assignments", desc: "Open Assignments to see and review hand-ins.", icon: <ClipboardList className="h-5 w-5" />, tile: "bg-blue-50 text-blue-600", href: "/assignments" },
];

export default function ReportsPage() {
  const [toast, notify] = useToast();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const qc = useQueryClient();

  /** Only the classes this teacher takes.
   *
   *  The picker offered all 49 sections in the school against the teacher's 18,
   *  and Export CSV on one of the other 31 downloaded that class's full roster
   *  — names, roll numbers, admission numbers — as a spreadsheet. Of every
   *  unscoped selector in this portal that one mattered most, because it put
   *  other people's children on the teacher's hard disk. The API refuses those
   *  sections now too; this makes sure they are never offered.
   *
   *  Sections are picked under a class: a section's own name is just a letter,
   *  and every class has an A and a B. */
  const { classes: classOptions, sectionsOf, options: myOptions, notLinked } = useMyClasses();
  const sectionOptions = useMemo(() => sectionsOf(classId), [sectionsOf, classId]);

  /** "Class 10 · A" — used in export filenames, so a downloaded file says which
   *  class it is. It was the section's bare name, which made every class's
   *  export land as "class-list-A". */
  const sectionName = useMemo(
    () => myOptions.find((o) => o.sectionId === sectionId)?.label.replace(" · ", " ") ?? "",
    [myOptions, sectionId],
  );

  /*  Each report is one loader: it reads the class's data and answers the
   *  table — header, rows, and what to say when there are none. The preview on
   *  the page and the CSV export both call it, so what is downloaded is exactly
   *  what is on screen, for the same class (Teacher TEST 2 BUG-015: the page
   *  used to show nothing at all, and the class picker only scoped the files).  */

  /** Class list — one row per student, with roll and admission number. */
  async function loadRoster(sid: string): Promise<ReportTable> {
    const res = await api.students(sid);
    return {
      headers: ["Student", "Roll No", "Admission No"],
      rows: (res.items ?? []).map((s) => [
        `${s.first_name} ${s.last_name ?? ""}`.trim(),
        s.roll_no ?? "",
        s.admission_no ?? "",
      ]),
      empty: "No students in that class",
      done: (n) => `Exported ${n} students ✓`,
    };
  }

  /** Exam performance — every student's marks for one exam, per paper. */
  async function loadPerformance(sid: string): Promise<ReportTable> {
    const exams = await api.formalExams({ section_id: sid });
    const exam = exams.items?.[0];
    const headers = ["Student", "Roll No", "Subject", "Marks", "Out of", "Grade"];
    if (!exam) return { headers, rows: [], empty: "That class has no exams yet", done: () => "" };
    const results = await api.formalExamResults(exam.id);
    return {
      headers,
      rows: results.flatMap((r) =>
        r.subjects.map((s) => [
          r.student_name ?? "",
          r.roll_no ?? "",
          s.subject,
          s.is_absent ? "Absent" : s.marks_obtained ?? "",
          s.max_marks,
          s.grade_letter ?? "",
        ]),
      ),
      caption: exam.name,
      empty: "Nothing marked for that exam yet",
      done: () => `Exported ${exam.name} ✓`,
    };
  }

  /** Attendance report — one row per student: present, absent, late, and the
   *  percentage. This is what the "Attendance Report" card claimed to open and
   *  never did. Covers the academic year to date, which is the span a teacher
   *  means by "attendance". */
  async function loadAttendance(sid: string): Promise<ReportTable> {
    const today = new Date();
    const yearFrom = `${today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1}-04-01`;
    const [roster, records] = await Promise.all([
      api.students(sid),
      api.attendanceRange(yearFrom, today.toISOString().slice(0, 10)),
    ]);
    const mine = records.filter((r) => r.section_id === sid);
    const headers = ["Student", "Roll No", "Present", "Absent", "Late", "Days marked", "Attendance %"];
    const empty = "No attendance has been marked for that class yet";
    if (mine.length === 0) return { headers, rows: [], empty, done: () => "" };
    const rows = (roster.items ?? []).map((st) => {
      const own = mine.filter((r) => r.person_id === st.id);
      const n = { present: 0, absent: 0, late: 0 };
      for (const r of own) if (r.status in n) n[r.status as keyof typeof n] += 1;
      const total = n.present + n.absent + n.late;
      return [
        `${st.first_name} ${st.last_name ?? ""}`.trim(),
        st.roll_no ?? "",
        String(n.present), String(n.absent), String(n.late), String(total),
        total ? `${Math.round(((n.present + n.late) / total) * 100)}%` : "—",
      ];
    });
    return { headers, rows, caption: `Since ${yearFrom}`, empty, done: (c) => `Exported attendance for ${c} students ✓` };
  }

  /** Assignment status — every task set for the class and how the hand-ins are
   *  going. The card that promised "submissions, pending and graded work" went
   *  to the Assignments screen instead. */
  async function loadAssignments(sid: string): Promise<ReportTable> {
    const res = await api.homework({ section_id: sid, limit: 100 });
    return {
      headers: ["Assignment", "Type", "Due", "Submitted", "Class size", "Late", "Reviewed", "Status"],
      rows: (res.items ?? []).map((h) => [
        h.title,
        h.task_type,
        h.due_date ?? "",
        String(h.submissions_count ?? 0),
        String(h.total_students ?? 0),
        String(h.late_count ?? 0),
        String(h.reviewed_count ?? 0),
        h.status,
      ]),
      empty: "No assignments set for that class yet",
      done: (n) => `Exported ${n} assignments ✓`,
    };
  }

  const LOADERS = {
    roster: loadRoster,
    performance: loadPerformance,
    attendance: loadAttendance,
    assignments: loadAssignments,
  } as const;
  type ReportKey = keyof typeof LOADERS;

  /** The report shown on the page. Same query key as the export reads, so an
   *  export of the report on screen downloads the rows already loaded. */
  const [shown, setShown] = useState<ReportKey>("roster");
  const reportKey = (key: ReportKey) => ["staff-report", key, sectionId] as const;
  const previewQ = useQuery({
    queryKey: reportKey(shown),
    queryFn: () => LOADERS[shown](sectionId),
    enabled: !!sectionId,
  });

  /** Writes the CSV for one report, for the class picked above. */
  async function runExport(key: ReportKey) {
    if (!sectionId) return notify("Pick a class first");
    setBusy(key);
    try {
      const t = await qc.fetchQuery({ queryKey: reportKey(key), queryFn: () => LOADERS[key](sectionId) });
      if (t.rows.length === 0) return notify(t.empty);
      downloadCsv(`${FILE_STEM[key]}-${sectionName || sectionId}`, t.headers, t.rows);
      notify(t.done(t.rows.length));
    } catch {
      notify("Couldn't build that report — try again.");
    } finally {
      setBusy(null);
    }
  }

  const exports = [
    { key: "roster" as const, title: "Class List", desc: "Every student in a class, with roll and admission numbers.", icon: <FileText className="h-6 w-6" />, tile: "bg-teal-50 text-teal-600", run: () => runExport("roster") },
    { key: "performance" as const, title: "Exam Performance", desc: "Subject-wise marks for the class's latest exam.", icon: <BarChart3 className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600", run: () => runExport("performance") },
    { key: "attendance" as const, title: "Attendance Report", desc: "Present, absent, late and the percentage, per student, this year.", icon: <CalendarCheck className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", run: () => runExport("attendance") },
    { key: "assignments" as const, title: "Assignment Status", desc: "Every task set for the class, with submitted, late and reviewed counts.", icon: <ClipboardList className="h-6 w-6" />, tile: "bg-blue-50 text-blue-600", run: () => runExport("assignments") },
  ];

  /** The export a teacher has asked for but not yet confirmed.
   *
   *  A download used to start on the first click, which is the one action on
   *  this page that puts a file of students' names and marks onto the machine
   *  the teacher happens to be sitting at. Worth a moment's pause, and worth
   *  saying WHICH class is about to leave the building before it does. */
  const [pending, setPending] = useState<(typeof exports)[number] | null>(null);

  /** Asks first, but only once there is something to ask about: with no class
   *  chosen the export cannot run at all, so the existing "Pick a class first"
   *  is a better answer than a dialog offering to download nothing. */
  function requestExport(e: (typeof exports)[number]) {
    if (!sectionId) return notify("Pick a class first");
    setPending(e);
  }

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Reports</h1>
        <p className="mt-1 text-sm text-slate-500">Pick a class to see its reports here, or export one as a spreadsheet.</p>
      </div>

      <Card className="mb-6">
        <label className="mb-1.5 block text-xs font-semibold text-slate-500">Class / Section</label>
        <div className="grid gap-3 sm:max-w-lg sm:grid-cols-2">
          {/* Changing the class drops the section with it: the section belongs
              to the class that was showing, and a stale one would export a
              different class than the screen says. */}
          <select
            value={classId}
            onChange={(e) => { setClassId(e.target.value); setSectionId(""); }}
            className={inp}
          >
            <option value="">
              {classOptions.length ? "Select class…" : notLinked ? "Your login isn't linked to a staff record" : "No classes assigned to you"}
            </option>
            {classOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select
            value={sectionId}
            onChange={(e) => setSectionId(e.target.value)}
            disabled={!classId}
            className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`}
          >
            <option value="">{classId ? "Select section…" : "Pick a class first"}</option>
            {sectionOptions.map((o) => <option key={o.sectionId} value={o.sectionId}>{o.sectionName}</option>)}
          </select>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {exports.map((e) => (
          <Card key={e.key} className={`flex flex-col ${sectionId && shown === e.key ? "ring-2 ring-brand-200" : ""}`}>
            <span className={`grid h-12 w-12 place-items-center rounded-2xl ${e.tile}`}>{e.icon}</span>
            <h2 className="mt-3 font-bold text-ink-900">{e.title}</h2>
            <p className="mt-1 flex-1 text-sm text-slate-500">{e.desc}</p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => (sectionId ? setShown(e.key) : notify("Pick a class first"))}
                aria-pressed={!!sectionId && shown === e.key}
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-ink-700 transition hover:bg-slate-50"
              >
                <Eye className="h-4 w-4" /> {sectionId && shown === e.key ? "Showing" : "Show"}
              </button>
              <button
                onClick={() => requestExport(e)}
                disabled={busy !== null}
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
              >
                {busy === e.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export CSV
              </button>
            </div>
          </Card>
        ))}

      </div>

      {/* The chosen report for the chosen class, on the page. */}
      <Card className="mt-6 p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-semibold text-ink-900">
              {exports.find((x) => x.key === shown)?.title}
              {sectionName ? ` · ${sectionName}` : ""}
            </h2>
            {previewQ.data?.caption && <p className="text-xs text-slate-400">{previewQ.data.caption}</p>}
          </div>
          {previewQ.data && previewQ.data.rows.length > 0 && (
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {previewQ.data.rows.length} row{previewQ.data.rows.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        {!sectionId ? (
          <p className="py-12 text-center text-sm text-slate-400">Pick a class and section above to see this report.</p>
        ) : previewQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : previewQ.isError ? (
          <p className="py-12 text-center text-sm text-rose-600">Couldn&apos;t load that report — try again.</p>
        ) : !previewQ.data || previewQ.data.rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">{previewQ.data?.empty ?? "Nothing to show."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                  {previewQ.data.headers.map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {previewQ.data.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                  <tr key={i} className="border-b border-slate-50 last:border-0">
                    {r.map((c, j) => <td key={j} className={`px-4 py-2.5 ${j === 0 ? "font-medium text-ink-800" : "text-ink-700"}`}>{c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {previewQ.data.rows.length > PREVIEW_ROWS && (
              <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">
                Showing the first {PREVIEW_ROWS} of {previewQ.data.rows.length} rows. Export CSV has them all.
              </p>
            )}
          </div>
        )}
      </Card>

      {/* Kept plainly apart from the reports above, and styled as the links they
          are. Mixed in among the export cards they read as four more reports —
          which is how "Attendance Report" came to mean "the marking screen". */}
      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-slate-400">Go to</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {SHORTCUTS.map((r) => (
          <Link
            key={r.title}
            href={r.href}
            className="flex items-start gap-3 rounded-2xl border border-slate-100 bg-white p-4 transition hover:border-brand-200 hover:bg-brand-50/40"
          >
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${r.tile}`}>{r.icon}</span>
            <span className="min-w-0">
              <span className="flex items-center gap-1 font-semibold text-ink-900">
                {r.title} <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              </span>
              <span className="mt-0.5 block text-xs text-slate-500">{r.desc}</span>
            </span>
          </Link>
        ))}
      </div>

      {pending && (
        <ConfirmModal
          title="Download this report?"
          message={`${pending.title} for ${sectionName || "the selected class"} will be saved to your device as ` +
            `"${FILE_STEM[pending.key]}-${sectionName || sectionId}.csv". ` +
            `It contains students' personal details — keep it somewhere appropriate.`}
          confirmLabel="Download"
          onClose={() => setPending(null)}
          onConfirm={() => { const e = pending; setPending(null); e.run(); }}
        />
      )}

      <Toast message={toast} />
    </>
  );
}
