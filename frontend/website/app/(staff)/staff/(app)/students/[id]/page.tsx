"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "@staff/link";
import { useParams } from "@staff/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import {
  ArrowLeft,
  CakeSlice,
  CalendarCheck,
  ClipboardList,
  Download,
  EyeOff,
  GraduationCap,
  Hash,
  IdCard,
  Loader2,
  School,
  StickyNote,
  Trophy,
  UserRound,
} from "lucide-react";
import { Spinner } from "@staff/components/ui";
import { Chip, IconRow, KeyValue, Panel, PanelHead, ProfileTabs, ProfileTile, StatTile, StatusPill, type ProfileTab } from "@/components/ProfileBlocks";
import { useMyClasses } from "@staff/lib/my-classes";
import { gradeLine } from "@staff/lib/grades";

/**
 * One pupil, read-only: who they are, how their attendance is going, what
 * they have scored, the assignments their class has been set (with whether
 * this child handed each in) and the notes shared with their class.
 *
 * Laid out as the principal's student profile is (/app/students/[id]): a page
 * header, an identity card, tabs, and the same stat tiles and panels under
 * them, built from the same blocks (components/ProfileBlocks).
 *
 * There was no student detail view at all. Rows on My Students carried no link,
 * no button and no click handler, and `/students/<id>` answered a Next.js 404 —
 * so a teacher could see that a child existed and nothing else about them.
 *
 * Read-only on purpose. A teacher records attendance and marks through the
 * screens built for those jobs; this is the place to look one pupil up, not a
 * second way to edit them. The office owns the record itself.
 */

/** This child's standing on an assignment. */
const HW_STATUS: Record<string, { label: string; cls: string }> = {
  completed: { label: "Handed in", cls: "bg-emerald-100 text-emerald-700" },
  overdue: { label: "Not handed in", cls: "bg-rose-100 text-rose-700" },
  due_soon: { label: "Due soon", cls: "bg-amber-100 text-amber-700" },
  active: { label: "Open", cls: "bg-slate-100 text-slate-600" },
};

const fmtDate = (d: string | null | undefined) => {
  if (!d) return "—";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const STATUS_TONE: Record<string, string> = {
  present: "bg-emerald-100 text-emerald-700",
  absent: "bg-rose-100 text-rose-700",
  late: "bg-amber-100 text-amber-700",
};

/** The academic year so far, which is what "attendance" means to a teacher —
 *  not the last 30 days, and not all of recorded history. */
function yearStart(today = new Date()): string {
  const y = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  return `${y}-04-01`;
}

/** What a panel says while it loads, when it fails, and when it is empty. */
function PanelState({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <p className={`p-5 text-sm ${muted ? "text-slate-400" : "text-slate-500"}`}>{children}</p>;
}

type Tab = "overview" | "attendance" | "results" | "assignments" | "notes" | "achievements";

export default function StudentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { options } = useMyClasses();
  const [tab, setTab] = useState<Tab>("overview");

  const studentQ = useQuery({ queryKey: ["student", id], queryFn: () => api.student(id) });
  const gradesQ = useQuery({ queryKey: ["student-grades", id], queryFn: () => api.resultsByStudent(id) });
  const today = new Date().toISOString().slice(0, 10);
  const attendanceQ = useQuery({
    queryKey: ["student-attendance", id],
    queryFn: () => api.attendanceRange(yearStart(), today),
  });

  const student = studentQ.data;

  // Every assignment set for this child's class (by any teacher), with their hand-in.
  const homeworkQ = useQuery({ queryKey: ["student-homework", id], queryFn: () => api.studentHomework(id) });
  // Awards from the merit list and anything else the office records as an
  // achievement; a teacher had no way to see them (Principal BUG-115).
  const achQ = useQuery({ queryKey: ["student-achievements", id], queryFn: () => api.studentRecords("achievement", id) });
  // The notes for this child's class, every teacher's.
  const notesQ = useQuery({
    queryKey: ["student-notes", student?.section_id],
    queryFn: () => api.courseMaterials({ sectionId: student!.section_id!, category: "note" }),
    enabled: !!student?.section_id,
  });
  const [opening, setOpening] = useState<string | null>(null);
  async function openNote(n: CourseMaterial) {
    setOpening(n.id);
    try {
      const f = await api.courseMaterialFile(n.id);
      const bin = atob(f.file_data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: f.file_type }));
      const a = document.createElement("a");
      a.href = url; a.download = f.file_name || n.file_name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } finally {
      setOpening(null);
    }
  }
  const sectionLabel = useMemo(
    () => options.find((o) => o.sectionId === student?.section_id)?.label ?? "—",
    [options, student],
  );

  /*  attendanceRange returns the sections the teacher can see; narrowing to
   *  this pupil here keeps it to one request whichever pupil is opened, and the
   *  result is already scoped server-side.  */
  const attendance = useMemo(
    () => (attendanceQ.data ?? []).filter((r) => r.person_id === id),
    [attendanceQ.data, id],
  );
  const tally = useMemo(() => {
    const n = { present: 0, absent: 0, late: 0 };
    for (const r of attendance) if (r.status in n) n[r.status as keyof typeof n] += 1;
    const total = n.present + n.absent + n.late;
    return { ...n, total, pct: total ? Math.round(((n.present + n.late) / total) * 100) : null };
  }, [attendance]);

  const grades = useMemo(() => gradesQ.data ?? [], [gradesQ.data]);
  // The average of every marked paper, as a percentage of its own maximum.
  const average = useMemo(() => {
    const marked = grades.filter((g) => g.marks_obtained != null && Number(g.max_marks) > 0);
    if (!marked.length) return null;
    return Math.round((marked.reduce((s, g) => s + Number(g.marks_obtained) / Number(g.max_marks), 0) / marked.length) * 100);
  }, [grades]);
  const homework = homeworkQ.data ?? [];
  const handedIn = homework.filter((h) => h.submitted_at).length;
  const notes = notesQ.data ?? [];
  const achievements = achQ.data ?? [];

  if (studentQ.isLoading) return <Spinner />;

  if (studentQ.isError || !student) {
    return (
      <Panel>
        <div className="py-14 text-center">
          <p className="text-sm font-semibold text-slate-700">We couldn&apos;t open that student</p>
          <p className="mt-1 text-sm text-slate-500">
            They may have left the school, or they may not be in one of your classes.
          </p>
          <Link href="/students" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline">
            <ArrowLeft className="h-4 w-4" /> Back to My Students
          </Link>
        </div>
      </Panel>
    );
  }

  const name = `${student.first_name} ${student.last_name ?? ""}`.trim() || "Student";
  const profile = (student.profile ?? {}) as Record<string, unknown>;
  const photoUrl = (typeof profile.photoUrl === "string" && profile.photoUrl) || (typeof profile.photo === "string" && profile.photo) || null;
  const status = student.status || "active";

  const tabs: ProfileTab<Tab>[] = [
    { key: "overview", label: "Overview" },
    { key: "attendance", label: "Attendance" },
    { key: "results", label: "Results", count: grades.length },
    { key: "assignments", label: "Assignments", count: homework.length },
    { key: "notes", label: "Notes", count: notes.length },
    { key: "achievements", label: "Achievements", count: achievements.length },
  ];

  const attendancePanel = (
    <Panel>
      <PanelHead icon={<CalendarCheck className="h-5 w-5" />} title="Attendance this year" />
      {attendanceQ.isLoading ? (
        <PanelState muted>Loading…</PanelState>
      ) : tally.total === 0 ? (
        <PanelState>No attendance has been recorded for this student yet.</PanelState>
      ) : (
        <div className="px-5 py-4">
          <p className="text-3xl font-bold text-ink-900">
            {tally.pct}%<span className="ml-2 text-sm font-normal text-slate-500">present</span>
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {(["present", "absent", "late"] as const).map((k) => (
              <span key={k} className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${STATUS_TONE[k]}`}>
                {k} {tally[k]}
              </span>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-400">
            Across {tally.total} marked day{tally.total === 1 ? "" : "s"} in your classes, since {fmtDate(yearStart())}.
          </p>
        </div>
      )}
    </Panel>
  );

  return (
    <div className="space-y-5">
      {/* Page header: what this page is, and the way back */}
      <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><GraduationCap className="h-6 w-6" /></span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="font-sans text-xl font-semibold text-ink-900">{name}</h1>
          <p className="text-sm text-slate-500">{sectionLabel} · Admission No. {student.admission_no}</p>
        </div>
        <Link href="/students" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100">
          <ArrowLeft className="h-4 w-4" /> My Students
        </Link>
      </Panel>

      {/* Identity */}
      <Panel className="flex flex-wrap items-center gap-5 px-5 py-5">
        <ProfileTile name={name} photoUrl={photoUrl} />
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-sans text-lg font-bold text-ink-900">{name}</h2>
            <StatusPill label={cap(status)} on={status === "active"} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {[student.gender && cap(student.gender), student.date_of_birth && `Born ${fmtDate(student.date_of_birth)}`].filter(Boolean).join(" · ") || "Student"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sectionLabel !== "—" && <Chip>{sectionLabel}</Chip>}
          {student.roll_no && <Chip>Roll {student.roll_no}</Chip>}
        </div>
      </Panel>

      <ProfileTabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === "overview" && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              label="Attendance"
              value={attendanceQ.isLoading ? "…" : tally.pct == null ? "—" : `${tally.pct}%`}
              hint={tally.total ? `${tally.present + tally.late} of ${tally.total} days` : "Nothing marked yet"}
              icon={<CalendarCheck className="h-5 w-5" />}
              tint="bg-gradient-to-br from-brand-500 to-brand-700"
            />
            <StatTile
              label="Average Score"
              value={gradesQ.isLoading ? "…" : average == null ? "—" : `${average}%`}
              hint={grades.length ? `${grades.length} paper${grades.length === 1 ? "" : "s"} marked` : "No marks yet"}
              icon={<GraduationCap className="h-5 w-5" />}
              tint="bg-gradient-to-br from-emerald-500 to-emerald-600"
            />
            <StatTile
              label="Assignments Handed In"
              value={homeworkQ.isLoading ? "…" : homework.length ? `${handedIn} / ${homework.length}` : "—"}
              hint={homework.length ? undefined : "None set yet"}
              icon={<ClipboardList className="h-5 w-5" />}
              tint="bg-gradient-to-br from-accent-400 to-accent-500"
            />
            <StatTile
              label="Achievements"
              value={achQ.isLoading ? "…" : achievements.length}
              icon={<Trophy className="h-5 w-5" />}
              tint="bg-gradient-to-br from-violet-500 to-violet-600"
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHead title="Student Information" />
              <div className="px-5 py-3">
                <IconRow icon={<IdCard className="h-4 w-4" />} label="Admission No" value={student.admission_no} />
                <IconRow icon={<School className="h-4 w-4" />} label="Class & Section" value={sectionLabel} />
                <IconRow icon={<Hash className="h-4 w-4" />} label="Roll No" value={student.roll_no || "—"} />
                <IconRow icon={<CakeSlice className="h-4 w-4" />} label="Date of Birth" value={fmtDate(student.date_of_birth)} />
                <IconRow icon={<UserRound className="h-4 w-4" />} label="Gender" value={student.gender ? cap(student.gender) : "—"} />
              </div>
            </Panel>
            {attendancePanel}
          </div>
        </>
      )}

      {tab === "attendance" && attendancePanel}

      {tab === "results" && (
        <Panel>
          <PanelHead icon={<GraduationCap className="h-5 w-5" />} title="Results" />
          {gradesQ.isLoading ? (
            <PanelState muted>Loading…</PanelState>
          ) : grades.length === 0 ? (
            <PanelState>No marks recorded yet.</PanelState>
          ) : (
            <div className="overflow-x-auto p-5">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="text-left">
                    <th>Exam</th>
                    <th>Subject</th>
                    <th className="text-right">Marks</th>
                    <th className="text-right">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {grades.map((g, i) => (
                    <tr key={`${g.exam}-${i}`}>
                      <td className="font-medium text-ink-900">{g.exam}</td>
                      <td className="text-slate-600">{g.subject ?? "—"}</td>
                      <td className="text-right tabular-nums text-ink-900">
                        {g.marks_obtained == null ? "—" : `${g.marks_obtained}/${g.max_marks}`}
                      </td>
                      <td className="text-right text-ink-900">{g.grade_letter ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {tab === "assignments" && (
        <Panel>
          <PanelHead
            icon={<ClipboardList className="h-5 w-5" />}
            title="Assignments"
            action={homework.length > 0 ? <span className="text-sm text-slate-500">{handedIn} of {homework.length} handed in</span> : undefined}
          />
          {homeworkQ.isLoading ? (
            <PanelState muted>Loading…</PanelState>
          ) : homeworkQ.isError ? (
            <PanelState>Couldn&apos;t load the assignments just now.</PanelState>
          ) : homework.length === 0 ? (
            <PanelState>No assignment has been set for this student&apos;s class yet.</PanelState>
          ) : (
            <ul className="divide-y divide-slate-100 px-5">
              {homework.map((h) => {
                const st = HW_STATUS[h.status] ?? HW_STATUS.active!;
                return (
                  <li key={h.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-900">{h.title}</p>
                      <p className="text-xs text-slate-500">
                        {[h.subject, h.teacher].filter(Boolean).join(" · ") || (h.task_type === "assignment" ? "Assignment" : "Homework")}
                        {" · "}Due {fmtDate(h.due_date)}
                      </p>
                      {h.submitted_at && (
                        <p className="text-xs text-slate-500">
                          Handed in {fmtDate(h.submitted_at)}{h.is_late ? " (late)" : ""}
                          {gradeLine(h.grade, h.max_marks) ? ` · ${gradeLine(h.grade, h.max_marks)}` : ""}
                        </p>
                      )}
                    </div>
                    <span className={`shrink-0 rounded-lg px-2 py-0.5 text-xs font-semibold ${st.cls}`}>{st.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}

      {tab === "notes" && (
        <Panel>
          <PanelHead icon={<StickyNote className="h-5 w-5" />} title="Notes" />
          {!student.section_id ? (
            <PanelState>This student isn&apos;t in a class section yet.</PanelState>
          ) : notesQ.isLoading ? (
            <PanelState muted>Loading…</PanelState>
          ) : notesQ.isError ? (
            <PanelState>Couldn&apos;t load the notes just now.</PanelState>
          ) : notes.length === 0 ? (
            <PanelState>No notes have been shared with this student&apos;s class yet.</PanelState>
          ) : (
            <ul className="divide-y divide-slate-100 px-5">
              {notes.map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500"><StickyNote className="h-4 w-4" /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink-900">{n.title}</span>
                      <span className="flex items-center gap-1.5 text-xs text-slate-500">
                        Shared {fmtDate(n.created_at)}
                        {n.visible_to_students === false && (
                          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500">
                            <EyeOff className="h-3 w-3" /> Hidden from students
                          </span>
                        )}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void openNote(n)}
                    disabled={opening === n.id}
                    aria-label={`Download ${n.title}`}
                    className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline disabled:opacity-50"
                  >
                    {opening === n.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {tab === "achievements" && (
        <Panel>
          <PanelHead icon={<Trophy className="h-5 w-5" />} title="Achievements" />
          {achQ.isLoading ? (
            <PanelState muted>Loading…</PanelState>
          ) : achQ.isError ? (
            <PanelState>Couldn&apos;t load the achievements just now.</PanelState>
          ) : achievements.length === 0 ? (
            <PanelState>No achievements recorded for this student yet.</PanelState>
          ) : (
            <dl className="px-5 py-3">
              {achievements.map((a) => (
                <KeyValue
                  key={a.id}
                  label={fmtDate(a.occurred_on)}
                  value={
                    <span>
                      {a.title}
                      <span className="block text-xs font-normal text-slate-500">
                        {[a.category, a.note, a.points != null ? `${a.points} points` : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  }
                />
              ))}
            </dl>
          )}
        </Panel>
      )}

      <p className="flex items-center gap-1.5 text-xs text-slate-400">
        <UserRound className="h-3.5 w-3.5" />
        Read-only. Contact details and enrolment are held by the school office.
      </p>
    </div>
  );
}
