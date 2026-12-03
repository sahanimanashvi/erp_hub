"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@staff/link";
import { useRouter } from "@staff/navigation";
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  Layers,
  Loader2,
  MapPin,
  Megaphone,
  Pin,
  Users,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Announcement } from "@skolar/api";
import { useAuth } from "@staff/lib/auth";
import { useStaff } from "@staff/lib/hooks";
import { useMyClasses, useMyStudents } from "@staff/lib/my-classes";
import { DashCard as Card, DashHeading, DashWash, StatTile, dashPanelTitle, dashRow, noticePlainText, noticeShowsToday } from "@skolar/ui";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function fmtTime(t?: string | null): string {
  if (!t) return "";
  const [h, m] = t.split(":");
  const hh = parseInt(h ?? "0", 10);
  const ap = hh >= 12 ? "PM" : "AM";
  const h12 = ((hh + 11) % 12) + 1;
  return `${h12}:${(m ?? "00").padStart(2, "0")} ${ap}`;
}

/** How many notices the dashboard panel shows; the rest are a click away. */
const LATEST_NOTICES = 4;

export default function DashboardPage() {
  const router = useRouter();
  const { user } = useAuth();
  const name = user?.full_name ?? "Teacher";

  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;
  const ttQ = useQuery({ queryKey: ["my-timetable", teacherId], queryFn: () => api.timetableByTeacher(teacherId!), enabled: !!teacherId });
  const subjQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const secQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const clsQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });

  const slots = useMemo(() => (ttQ.data?.items ?? []).filter((s) => !s.is_break), [ttQ.data]);

  const subjectName = useMemo(() => Object.fromEntries((subjQ.data?.items ?? []).map((s) => [s.id, s.name])), [subjQ.data]);
  const className = useMemo(() => Object.fromEntries((clsQ.data?.items ?? []).map((c) => [c.id, c.name])), [clsQ.data]);
  const sectionLabel = useMemo(() => {
    const m: Record<string, string> = {};
    (secQ.data?.items ?? []).forEach((s) => (m[s.id] = `${className[s.class_id] ?? "Class"} ${s.name}`.trim()));
    return m;
  }, [secQ.data, className]);

  // JS getDay(): 0=Sun..6=Sat  →  our slots: 0=Mon..6=Sun
  const todayIdx = (new Date().getDay() + 6) % 7;
  /*  In time order, because the time is what the row shows.
   *
   *  This sorted by period_no while each row is labelled with its start time,
   *  and in the school's own data the two disagree — period 2 starts at 10:00
   *  and period 3 at 09:30. Friday's nine periods therefore read 8:00, 10:00,
   *  10:00, 9:30, 10:15, … A teacher reading down the list to find what is next
   *  had no reason to expect it to jump backwards.
   *
   *  period_no is the tie-break, so two classes genuinely starting together
   *  still come out in a stable, sensible order.  */
  const today = useMemo(
    () =>
      slots
        .filter((s) => s.day_of_week === todayIdx)
        .sort(
          (a, b) =>
            (a.start_time ?? "").localeCompare(b.start_time ?? "") || a.period_no - b.period_no,
        ),
    [slots, todayIdx],
  );

  /*  Which of today's classes is the next one — the first that has not ended.
   *
   *  "Today's Schedule" listed the whole day with nothing to say where in it
   *  you are, so at 11:40 a teacher still had to read nine rows and work out
   *  which one was now. The clock is compared against end_time, not start_time,
   *  so the class you are standing in stays the one highlighted until it is
   *  actually over.
   *
   *  Recomputed once a minute: a dashboard left open through a period should
   *  move on by itself rather than keep pointing at a class that has finished.  */
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const nextId = useMemo(() => {
    const next = today.find((s) => (s.end_time ?? "").slice(0, 5) > hhmm);
    return next?.id ?? null;
  }, [today, hhmm]);
  const nextIsNow = useMemo(() => {
    const n = today.find((s) => s.id === nextId);
    return !!n && (n.start_time ?? "").slice(0, 5) <= hhmm;
  }, [today, nextId, hhmm]);

  /*  The teacher's sections by the one shared definition, not a local re-derivation.
   *
   *  This was `new Set(slots.map(...))` — the timetable alone — which is only
   *  most of the answer: a section they are class teacher of but hold no period
   *  in belongs to them too, and the API counts it. The tile read 110 students
   *  against the API's 121 and "Classes" was short by three, because the
   *  dashboard was answering a narrower question than the server. */
  const { sectionIds: teacherSections } = useMyClasses();

  /*  The real number, fetched per section.
   *
   *  "My Students" read `/students?limit=100` once and filtered it here, so in
   *  a 391-pupil school it counted whichever of this teacher's students
   *  happened to fall in the first 100 rows: the tile showed 48 against a true
   *  160, and the Students page showed the same 48. Both now share
   *  useMyStudents, so the tile and the list can no longer disagree with each
   *  other or with the roll.  */
  const studQ = useMyStudents(teacherSections);
  const studentCount = studQ.data?.length ?? 0;

  const myClasses = useMemo(() => {
    const counts = new Map<string, { subject: string; section: string; n: number }>();
    slots.forEach((s) => {
      const key = `${s.subject_id}|${s.section_id}`;
      const cur = counts.get(key) ?? { subject: s.subject_id ? subjectName[s.subject_id] ?? "Subject" : "—", section: sectionLabel[s.section_id] ?? "", n: 0 };
      cur.n += 1;
      counts.set(key, cur);
    });
    return [...counts.values()].sort((a, b) => b.n - a.n);
  }, [slots, subjectName, sectionLabel]);

  const loading = staffQ.isLoading || ttQ.isLoading;

  /*  Latest announcements (Teacher TEST 2 BUG-020). A notice from the office
   *  only reached a teacher through the bell or by opening Announcements, and
   *  the dashboard's one mention of them was a link to post one.
   *
   *  The newest notices the teacher can see and that are on the boards today,
   *  newest first. "New" is the teacher's own unread state: posting a notice
   *  rings its audience's bell with a notification naming it, so a notice whose
   *  notification is still unread is one this teacher has not seen. Opening it
   *  from here marks that notification read, as the bell would.  */
  const qc = useQueryClient();
  const noticesQ = useQuery({ queryKey: ["announcements", "dashboard"], queryFn: () => api.announcements() });
  const notifQ = useQuery({ queryKey: ["notifications", "dashboard"], queryFn: () => api.notifications(), retry: false });
  const latestNotices = useMemo(
    () =>
      (noticesQ.data?.items ?? [])
        .filter((a: Announcement) => noticeShowsToday(a.starts_on, a.ends_on))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, LATEST_NOTICES),
    [noticesQ.data],
  );
  const unreadNotice = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of notifQ.data?.items ?? []) {
      if (n.kind === "announcement" && n.reference_id && !n.read_at) m.set(String(n.reference_id), n.id);
    }
    return m;
  }, [notifQ.data]);
  const newNotices = latestNotices.filter((a) => unreadNotice.has(String(a.id))).length;
  const openNotice = (a: Announcement) => {
    const nid = unreadNotice.get(String(a.id));
    if (nid) {
      api.markNotificationRead(nid)
        .then(() => qc.invalidateQueries({ queryKey: ["notifications", "dashboard"] }))
        .catch(() => undefined);
    }
    router.push("/announcements");
  };

  const kpis = [
    // Each figure opens the module it was counted from — the same behaviour the
    // phone app gives these tiles, so a number means "tap for the list" in both
    // places rather than only one.
    { label: "Classes Today", value: String(today.length), icon: <CalendarDays className="h-6 w-6" />, tone: "sky" as const, delta: DAY_NAMES[todayIdx], loading, href: "/timetable" },
    { label: "Periods / Week", value: String(slots.length), icon: <Layers className="h-6 w-6" />, tone: "violet" as const, delta: "On your timetable", loading, href: "/timetable" },
    // Its own loading flag: the roster is a second round of requests after the
    // timetable lands, so sharing the timetable's flag would flash a confident
    // "0 students" for as long as those took.
    { label: "My Students", value: String(studentCount), icon: <Users className="h-6 w-6" />, tone: "emerald" as const, delta: "Across your sections", loading: loading || studQ.isLoading, href: "/students" },
    { label: "Classes", value: String(teacherSections.size), icon: <BookOpen className="h-6 w-6" />, tone: "amber" as const, delta: "You teach", loading, href: "/subjects" },
  ];
  const notLinked = !staffQ.isLoading && !staffQ.data;

  return (
    <DashWash>
      <DashHeading
        title="Dashboard"
        subtitle={`Welcome back, ${name}. Here's your ${DAY_NAMES[todayIdx]} at a glance.`}
      />

      {notLinked ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Your login isn&apos;t linked to a staff record yet, so we can&apos;t load your data. Please ask the school office to link your account.</p></Card>
      ) : (
        <>
          {/* KPIs — real, from the teacher's timetable + students */}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {kpis.map((k) => (
              <StatTile key={k.label} label={k.label} value={k.value} icon={k.icon} tone={k.tone} delta={k.delta} loading={k.loading} href={k.href} onNavigate={router.push} />
            ))}
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            {/* Today's Schedule — real */}
            <Card className="lg:col-span-2">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-brand-600" /><h2 className={dashPanelTitle}>Today&apos;s Schedule</h2></div>
                <Link href="/timetable" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">Full timetable →</Link>
              </div>
              {loading ? (
                <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
              ) : today.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-400">No classes scheduled for {DAY_NAMES[todayIdx]}.</p>
              ) : (
                <div className="space-y-2">
                  {today.map((s) => {
                    const isNext = s.id === nextId;
                    const done = (s.end_time ?? "").slice(0, 5) <= hhmm;
                    return (
                      <div
                        key={s.id}
                        className={`flex items-center gap-3 p-2.5 ${dashRow} ${
                          isNext ? "ring-2 ring-brand-500" : done ? "opacity-55" : ""
                        }`}
                      >
                        <span
                          className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                            isNext ? "bg-brand-600 text-white" : "bg-brand-100 text-brand-700"
                          }`}
                        >
                          {fmtTime(s.start_time)}
                        </span>
                        <span className="flex-1 text-sm font-medium text-ink-800">
                          {s.subject_id ? subjectName[s.subject_id] ?? "Subject" : s.label ?? "—"}
                          {isNext && (
                            <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">
                              {nextIsNow ? "On now" : "Next"}
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 items-center gap-1 text-xs text-slate-500"><MapPin className="h-3 w-3" /> {sectionLabel[s.section_id] ?? ""}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* My Classes — real */}
            <Card>
              <div className="mb-4 flex items-center gap-2"><BookOpen className="h-5 w-5 text-brand-600" /><h2 className={dashPanelTitle}>My Classes</h2></div>
              {loading ? (
                <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
              ) : myClasses.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-400">No classes assigned yet.</p>
              ) : (
                <div className="space-y-3">
                  {myClasses.map((m, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink-800">{m.subject}</p>
                        <p className="text-xs text-slate-500">{m.section}</p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-slate-500">{m.n} {m.n === 1 ? "period" : "periods"}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Latest announcements */}
          <Card className="mt-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Megaphone className="h-5 w-5 text-brand-600" />
                <h2 className={dashPanelTitle}>Latest Announcements</h2>
                {newNotices > 0 && (
                  <span className="rounded-full bg-accent-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                    {newNotices} new
                  </span>
                )}
              </div>
              <Link href="/announcements" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">View all →</Link>
            </div>
            {noticesQ.isLoading ? (
              <p className="flex items-center justify-center gap-2 py-8 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
            ) : noticesQ.isError ? (
              <p className="py-8 text-center text-sm text-rose-600">Couldn&apos;t load announcements.</p>
            ) : latestNotices.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No announcements on the board right now.</p>
            ) : (
              <div className="space-y-2">
                {latestNotices.map((a) => {
                  const isNew = unreadNotice.has(String(a.id));
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => openNotice(a)}
                      className={`flex w-full items-start gap-3 p-3 text-left ${dashRow} ${isNew ? "ring-1 ring-brand-200" : ""}`}
                    >
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${isNew ? "bg-brand-600" : "bg-slate-200"}`} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          {a.is_pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-accent-500" aria-label="Pinned" />}
                          <span className={`truncate text-sm ${isNew ? "font-semibold text-ink-900" : "font-medium text-ink-800"}`}>{a.title}</span>
                          {isNew && <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">New</span>}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-slate-500">{noticePlainText(a.body)}</span>
                      </span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {new Date(a.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* No Quick Actions card: its six links (Attendance, Gradebook, Assignments,
              Timetable, Announcements, AI Tools) are all in the sidebar. */}
        </>
      )}
    </DashWash>
  );
}
