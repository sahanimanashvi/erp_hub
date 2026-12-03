"use client";

/**
 * Attendance — the day's register for one class, and the school's totals.
 *
 * Everything here is read from, and written to, the real register. This screen
 * used to be a static mock-up: eight made-up pupils in "Grade 6 – Section A", a
 * date picker with one hard-coded day in 2025, and buttons that reported
 * "Alerts sent to 122 parents" without sending anything — so a brand-new school
 * opened Attendance and saw a class it did not have.
 *
 * Parent alerts are not sent from here. The backend sends them when a pupil is
 * marked absent, according to the rules on Attendance → Notifications, and
 * records each one in the communication log; the button on this page goes to
 * those rules.
 */

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  MoreVertical,
  Search,
  UserCheck,
  Users,
} from "lucide-react";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

// The toolbar's buttons: one height and padding; text may wrap two to a row on a phone (Principal BUG-021).
const toolBtn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-center text-sm font-semibold leading-tight transition sm:whitespace-nowrap";
const toolBtnOutline = `${toolBtn} border border-slate-200 bg-white text-slate-700 hover:border-brand-200 hover:bg-brand-50`;

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type Mark = "present" | "absent" | "late";
type Status = Mark | "unmarked";

const STATUS_LABEL: Record<Status, string> = {
  present: "Present",
  absent: "Absent",
  late: "Late",
  unmarked: "Not marked",
};
const statusStyles: Record<Status, string> = {
  present: "bg-emerald-100 text-emerald-700",
  absent: "bg-red-100 text-red-600",
  late: "bg-amber-100 text-amber-700",
  unmarked: "bg-slate-100 text-slate-500",
};

// The local day: toISOString is UTC, which before 05:30 was still yesterday.
const todayIso = () => new Date().toLocaleDateString("en-CA");
const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
const fmtDay = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

const PAGE_SIZE = 10;

export default function AttendancePage() {
  let acc = 0;
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  // ---- School-wide totals for the most recent day anything was marked ----
  const latestQ = useQuery({ queryKey: ["att-latest"], queryFn: () => api.attendanceLatestDate("student") });
  const latestDate = latestQ.data?.date ?? null;
  const sumQ = useQuery({
    queryKey: ["att-summary", latestDate],
    queryFn: () => api.attendanceSummary(latestDate!, "student"),
    enabled: !!latestDate,
  });
  const rosterQ = useQuery({ queryKey: ["att-student-count"], queryFn: () => api.students() });

  const sum = sumQ.data;
  // Enrolled means on the roll: inactive pupils (leavers) are not counted (STU-136).
  const totalStudents = rosterQ.data
    ? rosterQ.data.items.filter((s) => (s.status ?? "").toLowerCase() !== "inactive").length
    : sum?.total ?? 0;
  const present = sum?.present ?? 0;
  const absent = sum?.absent ?? 0;
  const late = sum?.late ?? 0;
  const markedDateLabel = fmtDay(latestDate);
  const pctOf = (n: number) => (totalStudents ? Math.round((n / totalStudents) * 1000) / 10 : 0);

  const stats = [
    { label: "Total Students", value: totalStudents.toLocaleString("en-IN"), sub: "Enrolled", subTone: "text-slate-500" },
    { label: "Present", value: present.toLocaleString("en-IN"), sub: latestDate ? `${sum?.present_pct ?? 0}% of marked · ${markedDateLabel}` : "Nothing marked yet", subTone: "text-emerald-600" },
    { label: "Absent", value: absent.toLocaleString("en-IN"), sub: absent > 0 ? "Needs follow-up" : "All accounted", subTone: "text-red-500" },
    { label: "Late Entries", value: late.toLocaleString("en-IN"), sub: latestDate ? `As of ${markedDateLabel}` : "Nothing marked yet", subTone: "text-orange-500" },
  ];
  const donut = [
    { label: "Present", pct: pctOf(present), color: "#10b981", text: "text-emerald-600" },
    { label: "Absent", pct: pctOf(absent), color: "#ef4444", text: "text-red-500" },
    { label: "Late", pct: pctOf(late), color: "#f59e0b", text: "text-amber-600" },
  ];

  // ---- Defaulters: below 75% over the last 30 days ----
  const windowStart = new Date(Date.now() - 29 * 864e5).toLocaleDateString("en-CA");
  const rangeQ = useQuery({
    queryKey: ["attendance-range", windowStart, todayIso()],
    queryFn: () => api.attendanceRange(windowStart, todayIso(), "student"),
  });
  const defaulterCount = useMemo(() => {
    const seen = new Map<string, { p: number; t: number }>();
    for (const r of rangeQ.data ?? []) {
      const a = seen.get(r.person_id) ?? { p: 0, t: 0 };
      a.t += 1;
      if (r.status !== "absent") a.p += 1;
      seen.set(r.person_id, a);
    }
    let n = 0;
    for (const a of seen.values()) if (a.t > 0 && a.p / a.t < 0.75) n += 1;
    return n;
  }, [rangeQ.data]);

  // ---- The register: one class, one day ----
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classes = classesQ.data?.items ?? [];
  const sections = sectionsQ.data?.items ?? [];
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [day, setDay] = useState(todayIso());
  const [query, setQuery] = useState("");
  const [statusF, setStatusF] = useState<"all" | Status>("all");
  const [page, setPage] = useState(1);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const sectionsForClass = sections.filter((s) => s.class_id === classId);
  const className = classes.find((c) => c.id === classId)?.name ?? "";
  const sectionName = sections.find((s) => s.id === sectionId)?.name ?? "";

  const studentsQ = useQuery({
    queryKey: ["students", sectionId],
    queryFn: () => api.students(sectionId),
    enabled: !!sectionId,
  });
  const marksQ = useQuery({
    queryKey: ["attendance-on", day, sectionId],
    queryFn: () => api.attendanceOn(day, "student", sectionId),
    enabled: !!sectionId && !!day,
  });

  const register = useMemo(() => {
    const byPerson = new Map((marksQ.data ?? []).map((m) => [m.person_id, m]));
    return (studentsQ.data?.items ?? [])
      .filter((s) => (s.status ?? "").toLowerCase() !== "inactive")
      .map((s) => ({
        id: s.id,
        name: fullName(s),
        roll: s.roll_no ?? "",
        admission: s.admission_no ?? "",
        status: (byPerson.get(s.id)?.status ?? "unmarked") as Status,
      }))
      .sort((a, b) => (Number(a.roll) || 1e9) - (Number(b.roll) || 1e9) || a.name.localeCompare(b.name));
  }, [studentsQ.data, marksQ.data]);

  const filtered = register.filter((r) => {
    if (statusF !== "all" && r.status !== statusF) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return r.name.toLowerCase().includes(q) || r.roll.toLowerCase().includes(q) || r.admission.toLowerCase().includes(q);
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageRows = filtered.slice(start, start + PAGE_SIZE);
  const unmarked = register.filter((r) => r.status === "unmarked").length;

  const markMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: Mark }) =>
      api.markAttendanceBulk([{ person_type: "student", person_id: id, date: day, status, section_id: sectionId }]),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["attendance-on", day, sectionId] });
      qc.invalidateQueries({ queryKey: ["att-latest"] });
      qc.invalidateQueries({ queryKey: ["att-summary"] });
      notify(`Marked ${STATUS_LABEL[v.status].toLowerCase()} ✓`);
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t save the mark"),
  });

  function setStatus(id: string, status: Mark) {
    setMenu(null);
    markMut.mutate({ id, status });
  }

  function exportRegister() {
    if (!sectionId) return notify("Pick a class and section first");
    if (register.length === 0) return notify("This section has no students");
    downloadCsv(
      `attendance-${className}-${sectionName}-${day}`.replace(/\s+/g, "-").toLowerCase(),
      ["Student Name", "Roll No", "Admission No", "Date", "Status"],
      filtered.map((r) => [r.name, r.roll, r.admission, day, STATUS_LABEL[r.status]]),
    );
    notify("Register exported ✓");
  }

  const loadingRegister = studentsQ.isLoading || marksQ.isLoading;

  // The Status card follows the register: with a section picked it shows that
  // section on the day picked, out of its roll; otherwise the whole school on
  // the last day anything was marked (Principal BUG-66: it stayed on the school
  // figures whatever class was chosen).
  const status = useMemo(() => {
    if (!sectionId) {
      return { has: !!latestDate, total: totalStudents, donut, when: markedDateLabel, scope: "Whole school, latest marked day" };
    }
    const n = register.length;
    const count = (s: Status) => register.filter((r) => r.status === s).length;
    const pct = (k: number) => (n ? Math.round((k / n) * 1000) / 10 : 0);
    return {
      has: register.some((r) => r.status !== "unmarked"),
      total: n,
      donut: [
        { label: "Present", pct: pct(count("present")), color: "#10b981", text: "text-emerald-600" },
        { label: "Absent", pct: pct(count("absent")), color: "#ef4444", text: "text-red-500" },
        { label: "Late", pct: pct(count("late")), color: "#f59e0b", text: "text-amber-600" },
      ],
      when: fmtDay(day),
      scope: `${className} – Section ${sectionName}`,
    };
  }, [sectionId, latestDate, totalStudents, donut, markedDateLabel, register, day, className, sectionName]);

  return (
    <>
      <PageTitle>{"Attendance"}</PageTitle>
      {/* One toolbar above the tiles, every button the same height: the six
          used to wrap in a ragged cluster beside the tiles, three styles mixed
          (Principal BUG-021). Day-to-day on the left, reports on the right;
          two to a row on a phone. */}
      <div data-testid="attendance-toolbar" className="mb-4 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Link data-feedback="off" href="/attendance/student" className={`${toolBtn} bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95`}><UserCheck className="h-4 w-4 shrink-0" /> Mark Attendance</Link>
          <Link data-feedback="off" href="/attendance/notifications" className={toolBtnOutline}><Bell className="h-4 w-4 shrink-0 text-brand-600" /> Parent Alert Rules</Link>
        </div>
        <div role="group" aria-label="Reports and downloads" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center lg:justify-end">
          <Link data-feedback="off" href="/attendance/monthly-report" className={toolBtnOutline}><CalendarDays className="h-4 w-4 shrink-0 text-brand-600" /> Monthly Report</Link>
          <Link data-feedback="off" href="/attendance/reports/class" className={toolBtnOutline}><Users className="h-4 w-4 shrink-0 text-brand-600" /> All Classes Report</Link>
          <Link data-feedback="off" href="/attendance/student-download" className={toolBtnOutline}><Download className="h-4 w-4 shrink-0 text-brand-600" /> Download a Date Range</Link>
          <button type="button" data-feedback="off" onClick={exportRegister} className={toolBtnOutline}><Download className="h-4 w-4 shrink-0 text-brand-600" /> Export Register</button>
        </div>
      </div>
      <StatsBar>
        {stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={sumQ.isLoading || rosterQ.isLoading ? "…" : s.value} hint={<span className={s.subTone}>{s.sub}</span>} />
        ))}
      </StatsBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {/* Filters: one row on a wide screen, two to a row on a tablet, stacked on a phone (Principal BUG-021). */}
          <Card className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap">
            <div className="lg:w-44">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Date</label>
              <div className="relative">
                <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input type="date" value={day} max={todayIso()} onChange={(e) => { setDay(e.target.value); setPage(1); }} className={`${inp} pl-9`} />
              </div>
            </div>
            <div className="lg:w-40">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Class</label>
              <select value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(""); setPage(1); }} className={inp}>
                <option value="">Select class…</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="lg:w-32">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Section</label>
              <select value={sectionId} onChange={(e) => { setSectionId(e.target.value); setPage(1); }} disabled={!classId} className={inp}>
                <option value="">{classId ? "Select…" : "Class first"}</option>
                {sectionsForClass.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="lg:w-36">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Status</label>
              <select value={statusF} onChange={(e) => { setStatusF(e.target.value as "all" | Status); setPage(1); }} className={inp}>
                <option value="all">All</option>
                {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </div>
            <div className="min-w-0 sm:col-span-2 lg:min-w-[180px] lg:flex-1">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Search</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="Search by name, roll or admission number…" className={`${inp} pl-10`} />
              </div>
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-ink-900">
                {sectionId ? `${className} – Section ${sectionName} · ${fmtDay(day)}` : "Attendance Register"}
              </h2>
              {sectionId && !loadingRegister && unmarked > 0 && (
                <Link href="/attendance/student" className="text-xs font-semibold text-brand-600 hover:text-brand-700">{unmarked} not marked — mark the class →</Link>
              )}
            </div>
            {!sectionId ? (
              <p className="py-10 text-center text-sm text-slate-400">
                {classes.length === 0
                  ? <>No classes yet. Create them in <Link href="/academics/class" className="font-semibold text-brand-700">Academics → Classes &amp; Subjects → Add Class</Link>.</>
                  : "Pick a class and section to see its register."}
              </p>
            ) : loadingRegister ? (
              <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                        <th className="py-3 pr-3 font-medium">Student Name</th>
                        <th className="py-3 pr-3 font-medium">Roll No</th>
                        <th className="py-3 pr-3 font-medium">Admission No</th>
                        <th className="py-3 pr-3 font-medium">Status</th>
                        <th className="py-3 pr-1 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((r) => (
                        <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="py-3 pr-3">
                            <div className="flex items-center gap-3">
                              <Avatar name={r.name} className="h-9 w-9" />
                              <span className="font-medium text-ink-800">{r.name}</span>
                            </div>
                          </td>
                          <td className="py-3 pr-3 font-mono text-xs text-slate-500">{r.roll || "—"}</td>
                          <td className="py-3 pr-3 font-mono text-xs text-slate-500">{r.admission || "—"}</td>
                          <td className="py-3 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
                          <td className="py-3 pr-1 text-right">
                            <button
                              onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu(menu?.id === r.id ? null : { id: r.id, x: b.right, y: b.bottom }); }}
                              title="Change the mark"
                              disabled={markMut.isPending}
                              className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {pageRows.length === 0 && (
                        <tr><td colSpan={5} className="py-8 text-center text-sm text-slate-400">
                          {register.length === 0 ? "This section has no students yet." : "No students match your filters."}
                        </td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <p className="text-sm text-slate-500">Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + PAGE_SIZE, filtered.length)} of {filtered.length} students</p>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1} aria-label="Previous page" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
                    <span className="px-2 text-sm text-slate-500">{currentPage} / {totalPages}</span>
                    <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} aria-label="Next page" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {/* The Quick Actions card repeated the buttons at the top of the page. */}
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Attendance Status</h2>
              <Link href="/attendance/student-daily" className="text-xs font-semibold text-brand-600">Day sheet</Link>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">{status.scope}</p>
            {!status.has ? (
              <p className="mt-4 text-sm text-slate-400">{sectionId ? "Nothing marked for this section on this day yet." : "No attendance has been marked yet."}</p>
            ) : (
              <div className="mt-4 flex items-center gap-5">
                <div className="relative grid h-28 w-28 shrink-0 place-items-center">
                  <svg viewBox="0 0 36 36" className="h-28 w-28 -rotate-90">
                    {status.donut.map((d) => {
                      const seg = (
                        <circle key={d.label} cx="18" cy="18" r="15.9155" fill="none" stroke={d.color} strokeWidth="4" pathLength={100} strokeDasharray={`${d.pct} ${100 - d.pct}`} strokeDashoffset={-acc} />
                      );
                      acc += d.pct;
                      return seg;
                    })}
                  </svg>
                  <div className="absolute text-center">
                    <p className="text-base font-bold text-ink-900">{status.total.toLocaleString("en-IN")}</p>
                    <p className="text-[10px] text-slate-400">Total</p>
                  </div>
                </div>
                <div className="flex-1 space-y-2">
                  {status.donut.map((d) => (
                    <div key={d.label} className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} /> {d.label}</span>
                      <span className={`font-semibold ${d.text}`}>{d.pct}%</span>
                    </div>
                  ))}
                  <p className="pt-1 text-[11px] text-slate-400">{status.when}</p>
                </div>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Defaulter Alerts</h2>
            <div className="mt-4 space-y-2.5">
              <Link href="/attendance/monthly-report" className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left text-xs text-ink-700 transition hover:bg-slate-50">
                <AlertTriangle className={`h-4 w-4 shrink-0 ${defaulterCount ? "text-red-500" : "text-slate-300"}`} />
                <span className="flex-1">
                  {rangeQ.isLoading ? "Checking the last 30 days…"
                    : defaulterCount ? `${defaulterCount} student${defaulterCount === 1 ? "" : "s"} below 75% in the last 30 days`
                    : "No student is below 75% in the last 30 days"}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </Link>
              <Link href="/attendance/late-early" className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left text-xs text-ink-700 transition hover:bg-slate-50">
                <Clock className="h-4 w-4 shrink-0 text-orange-500" />
                <span className="flex-1">{late ? `${late} late on ${markedDateLabel}` : "Late and early report"}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </Link>
            </div>
          </Card>
        </div>
      </div>

      {menu && (() => {
        const r = register.find((x) => x.id === menu.id);
        if (!r) return null;
        const future = day > todayIso();
        return (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
            <div className="fixed z-50 w-44 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 176) }}>
              {(["present", "absent", "late"] as Mark[]).map((m) => (
                <button key={m} disabled={future || r.status === m} onClick={() => setStatus(r.id, m)} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 disabled:text-slate-300">
                  Mark {STATUS_LABEL[m].toLowerCase()}
                </button>
              ))}
            </div>
          </>
        );
      })()}

      <Toast message={toast} />
    </>
  );
}
