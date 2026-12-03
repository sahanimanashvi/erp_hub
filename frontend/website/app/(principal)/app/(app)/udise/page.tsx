"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, type StudentRecord } from "@skolar/api";
import { Download, Loader2 } from "lucide-react";
import { Card, PageHeader, ErrorState, StatCard, StatsBar } from "@principal/components/ui";
// The Reports CSV writer, with the UTF-8 byte-order mark Excel needs for Hindi
// names and the rupee sign (Principal BUG-165).
import { downloadCsv } from "@principal/lib/exports";
import { useAuth } from "@principal/lib/auth";
import { compareClasses } from "@principal/lib/class-order";

const CATEGORIES = ["General", "OBC", "SC", "ST", "EWS", "Other"];
// Who counts as teaching staff when the record does not say (Principal BUG-168).
const TEACHING = /\b(teacher|pgt|tgt|prt|lecturer|faculty|professor|tutor|hod|principal)\b|head of department|vice principal/i;
const isBoy = (g?: string | null) => /^m/i.test(g ?? "");
const isGirl = (g?: string | null) => /^f/i.test(g ?? "");
function normCategory(c?: string): string {
  const s = (c ?? "").trim().toUpperCase();
  if (s.startsWith("GEN")) return "General";
  if (s.startsWith("OBC") || s.startsWith("BC")) return "OBC";
  if (s === "SC") return "SC";
  if (s === "ST") return "ST";
  if (s.startsWith("EWS")) return "EWS";
  return c ? "Other" : "Other";
}

export default function UdiseReportsPage() {
  const { activeSchool } = useAuth();
  const schoolName = activeSchool?.school_name ?? "School";

  // Every student, not the first page (the default list stops at a page).
  const studentsQ = useQuery({ queryKey: ["udise-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const current = (yearsQ.data?.items ?? []).find((y) => y.is_current);

  // The current session's classes and sections only. Classes belong to a
  // session, so counting every class ever made gave 21 classes and 19 sections
  // for a school that runs 15 (Principal BUG-166, BUG-167, BUG-169).
  // The same rule the Overview Dashboard counts by (analytics classes_count):
  // the session's own classes, or every class for a school whose classes
  // predate sessions.
  const classes = useMemo(() => {
    const all = classesQ.data?.items ?? [];
    const inSession = current ? all.filter((c) => c.academic_year_id === current.id) : all;
    return [...(inSession.length ? inSession : all)].sort(compareClasses);
  }, [classesQ.data, current]);
  const sections = useMemo(() => {
    const ids = new Set(classes.map((c) => c.id));
    return (sectionsQ.data?.items ?? []).filter((s) => ids.has(s.class_id));
  }, [sectionsQ.data, classes]);
  const sectionIds = useMemo(() => new Set(sections.map((s) => s.id)), [sections]);
  const students = useMemo(
    () => (studentsQ.data?.items ?? []).filter((s) => s.status !== "inactive" && (!s.section_id || sectionIds.has(s.section_id))),
    [studentsQ.data, sectionIds],
  );
  // Teaching staff only: the staff category where recorded, else a teaching
  // designation. A librarian or clerk is not a teacher (BUG-168).
  const staffActive = (staffQ.data?.items ?? []).filter((s) => s.status !== "inactive");
  const staffCount = staffActive.filter((s) => {
    const cat = String(((s.profile ?? {}) as Record<string, unknown>).staffCategory ?? "");
    return cat ? /^teaching$/i.test(cat) : TEACHING.test(s.designation ?? "");
  }).length;
  const classesWithoutSection = classes.filter((c) => !sections.some((s) => s.class_id === c.id)).length;

  // section_id → class name
  const classNameOf = useMemo(() => {
    const classById = new Map(classes.map((c) => [c.id, c.name] as const));
    const m = new Map<string, string>();
    sections.forEach((sec) => m.set(sec.id, classById.get(sec.class_id) ?? "Unassigned"));
    return (s: StudentRecord) => (s.section_id ? m.get(s.section_id) ?? "Unassigned" : "Unassigned");
  }, [classes, sections]);

  const boys = students.filter((s) => isBoy(s.gender)).length;
  const girls = students.filter((s) => isGirl(s.gender)).length;

  // Enrolment by class (boys / girls / total)
  const byClass = useMemo(() => {
    const order = new Map(classes.map((c, i) => [c.name, i] as const));
    const map = new Map<string, { boys: number; girls: number; total: number }>();
    for (const s of students) {
      const cn = classNameOf(s);
      const row = map.get(cn) ?? { boys: 0, girls: 0, total: 0 };
      if (isBoy(s.gender)) row.boys++; else if (isGirl(s.gender)) row.girls++;
      row.total++;
      map.set(cn, row);
    }
    return [...map.entries()].sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99)).map(([name, v]) => ({ name, ...v }));
  }, [students, classes, classNameOf]);

  // By social category
  const byCategory = useMemo(() => {
    const map = new Map<string, number>(CATEGORIES.map((c) => [c, 0]));
    for (const s of students) {
      const cat = normCategory((s.profile as { category?: string } | undefined)?.category);
      map.set(cat, (map.get(cat) ?? 0) + 1);
    }
    return CATEGORIES.map((c) => ({ category: c, count: map.get(c) ?? 0 }));
  }, [students]);

  /** Four columns throughout, every table under its heading and closed by its
   *  total, so the sheet opens square in Excel (Principal BUG-165). */
  function exportReport() {
    const blank = ["", "", "", ""];
    const pct = (n: number) => (students.length ? `${Math.round((n / students.length) * 100)}%` : "0%");
    const rows: string[][] = [
      ["School", schoolName, "Session", current?.name ?? ""],
      ["Generated", new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }), "", ""],
      blank,
      ["SUMMARY", "", "", ""],
      ["Metric", "Value", "", ""],
      ["Total Students", String(students.length), "", ""],
      ["Boys", String(boys), "", ""],
      ["Girls", String(girls), "", ""],
      ["Teaching Staff", String(staffCount), "", ""],
      ["Classes", String(classes.length), "", ""],
      ["Sections", String(sections.length), "", ""],
      ["Pupil-Teacher Ratio", staffCount ? `${Math.round(students.length / staffCount)}:1` : "", "", ""],
      blank,
      ["ENROLMENT BY CLASS", "", "", ""],
      ["Class", "Boys", "Girls", "Total"],
      ...byClass.map((r) => [r.name, String(r.boys), String(r.girls), String(r.total)]),
      ["Total", String(byClass.reduce((n, r) => n + r.boys, 0)), String(byClass.reduce((n, r) => n + r.girls, 0)), String(byClass.reduce((n, r) => n + r.total, 0))],
      blank,
      ["ENROLMENT BY SOCIAL CATEGORY", "", "", ""],
      ["Category", "Students", "Share", ""],
      ...byCategory.map((r) => [r.category, String(r.count), pct(r.count), ""]),
      ["Total", String(byCategory.reduce((n, r) => n + r.count, 0)), pct(byCategory.reduce((n, r) => n + r.count, 0)), ""],
    ];
    downloadCsv(`udise-${schoolName.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-${new Date().toLocaleDateString("en-CA")}.csv`, [["U-DISE Enrolment Report", "", "", ""], ...rows]);
  }

  const loading = studentsQ.isLoading || classesQ.isLoading || yearsQ.isLoading;
  if (studentsQ.isError) return <ErrorState message="Could not load the data for U-DISE reports." />;

  const kpis = [
    { label: "Total Students", value: students.length, sub: `${boys} boys · ${girls} girls` },
    { label: "Teaching Staff", value: staffCount, sub: `of ${staffActive.length} staff on roll` },
    { label: "Classes", value: classes.length, sub: `${sections.length} sections${current ? ` · ${current.name}` : ""}` },
    { label: "Pupil–Teacher Ratio", value: staffCount ? `${Math.round(students.length / staffCount)}:1` : "—", sub: "Students per teacher" },
  ];

  return (
    <div className="w-full space-y-6">
      <PageHeader title="U-DISE Reports" />

      {/* KPIs (once the report is compiled), with the page's actions beside them */}
      <StatsBar
        actions={
          <button onClick={exportReport} disabled={loading} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
            <Download className="h-4 w-4" /> Export U-DISE CSV
          </button>
        }
      >
        {!loading && kpis.map((k) => <StatCard key={k.label} label={k.label} value={k.value} hint={k.sub} />)}
      </StatsBar>

      {loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Compiling report…</p></Card>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-0">
              <h2 className="border-b border-slate-100 px-5 py-3 font-semibold text-ink-900">Enrolment by Class</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-3 font-semibold">Class</th>
                      <th className="px-5 py-3 text-right font-semibold">Boys</th>
                      <th className="px-5 py-3 text-right font-semibold">Girls</th>
                      <th className="px-5 py-3 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {byClass.map((r) => (
                      <tr key={r.name} className="hover:bg-slate-50/50">
                        <td className="px-5 py-2.5 font-medium text-ink-800">{r.name}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink-700">{r.boys}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink-700">{r.girls}</td>
                        <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink-800">{r.total}</td>
                      </tr>
                    ))}
                    {byClass.length === 0 && <tr><td colSpan={4} className="px-5 py-10 text-center text-slate-400">No students enrolled yet.</td></tr>}
                  </tbody>
                  {byClass.length > 0 && (
                    <tfoot>
                      <tr className="border-t-2 border-slate-100 font-semibold text-ink-800">
                        <td className="px-5 py-3">Total</td>
                        <td className="px-5 py-3 text-right tabular-nums">{boys}</td>
                        <td className="px-5 py-3 text-right tabular-nums">{girls}</td>
                        <td className="px-5 py-3 text-right tabular-nums">{students.length}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </Card>

            <Card className="p-0">
              <h2 className="border-b border-slate-100 px-5 py-3 font-semibold text-ink-900">Enrolment by Social Category</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-3 font-semibold">Category</th>
                      <th className="px-5 py-3 text-right font-semibold">Students</th>
                      <th className="px-5 py-3 text-right font-semibold">Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {byCategory.map((r) => (
                      <tr key={r.category} className="hover:bg-slate-50/50">
                        <td className="px-5 py-2.5 font-medium text-ink-800">{r.category}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink-700">{r.count}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-slate-400">{students.length ? Math.round((r.count / students.length) * 100) : 0}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          {classesWithoutSection > 0 && (
            <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">{classesWithoutSection} class{classesWithoutSection === 1 ? " has" : "es have"} no section in {current?.name ?? "this session"}. Every class needs at least one; add them under Classes &amp; Subjects.</p>
          )}
          <p className="text-xs text-slate-400">Figures are compiled live from the student &amp; staff records of the current session ({current?.name ?? "none set"}). Teaching staff are those whose staff category is Teaching, or, where none is recorded, whose designation is a teaching one.</p>
          <p className="text-xs text-slate-400"> Category is read from each student&apos;s profile; students without a recorded category appear under “Other”.</p>
        </>
      )}
    </div>
  );
}
