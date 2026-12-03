"use client";

/**
 * Live Classes — the online classes scheduled for this student's section.
 *
 * The list comes from `/api/erp/online-classes`, which resolves "my section"
 * from the student record behind the login. Nothing here filters: a student is
 * never sent another section's timetable in the first place.
 *
 * Joining is the whole point, so the join button is what the row is built
 * around — enabled while a class is ongoing or about to start, and available
 * (quietly) the rest of the time, because a class that starts in twenty minutes
 * is still worth being able to open early.
 *
 * A class in the school's own live classroom opens its page here, which waits
 * for the teacher to start it and then joins; its status is the server's
 * (live / ended), not a guess from the clock.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "@student/link";
import { useQuery } from "@tanstack/react-query";
import { Radio, Video } from "lucide-react";
import {
  ONLINE_CLASS_STATUS_BADGE, ONLINE_CLASS_STATUS_LABEL,
  api, classStatus, classWindow, classroomState, fmtClassDate, fmtClassTime, meetingLink,
  type ClassStatus, type OnlineClassRow,
} from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@student/components/ui";
import { LiveClass } from "@student/components/LiveClass";
import { useStudents } from "@student/lib/student";

/** The Jitsi room id inside a built-in link, so it can open in-page. */
function roomOf(url: string) {
  const m = /meet\.jit\.si\/([^?#]+)/.exec(url);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

export default function LiveClassesPage() {
  const { selected } = useStudents();
  const name = selected ? `${selected.first_name} ${selected.last_name ?? ""}`.trim() : "Student";

  const q = useQuery({ queryKey: ["online-classes"], queryFn: () => api.onlineClasses() });

  // A ticking clock, so a class flips to Ongoing while the page is open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const [live, setLive] = useState<{ room: string; title: string } | null>(null);

  // Ongoing first, then whatever starts soonest, then the most recently held —
  // the order a student scans this page in.
  const rows = useMemo(() => {
    const rank: Record<ClassStatus, number> = { ongoing: 0, scheduled: 1, completed: 2 };
    return ((q.data ?? []) as OnlineClassRow[])
      .map((r) => {
        const st = classStatus(r, now);
        // A classroom class ranks by what the server says it is.
        const eff: ClassStatus = r.platform === "classroom"
          ? (r.status === "live" ? "ongoing" : r.status === "scheduled" ? "scheduled" : "completed")
          : st;
        return { row: r, status: eff, at: classWindow(r)?.start?.getTime() ?? 0 };
      })
      .sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.status === "completed" ? b.at - a.at : a.at - b.at;
      });
  }, [q.data, now]);

  return (
    <>
      <PageHeader title="Online Classes" subtitle="Join the online classes scheduled for your class." />

      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message="Couldn't load your live classes. Please try again." />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No live classes scheduled"
          hint="When your teacher schedules an online class, it will appear here."
        />
      ) : (
        <div className="space-y-3">
          {rows.map(({ row: r, status }) => {
            if (r.platform === "classroom") {
              const st = classroomState(r);
              return (
                <Card key={r.id} className="flex flex-wrap items-center gap-4">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${st.hot ? "bg-rose-50 text-rose-600" : "bg-brand-50 text-brand-600"}`}>
                    <Video className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-900">
                      {r.title || "Online class"}
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.badge}`}>
                        {st.hot && <Radio className="h-3 w-3" />}
                        {st.label}
                      </span>
                    </p>
                    <p className="mt-0.5 text-sm text-slate-500">
                      {[r.subject_name, r.teacher_name].filter(Boolean).join(" · ")}
                      {(r.subject_name || r.teacher_name) && " — "}
                      {fmtClassDate(r.class_date)}, {fmtClassTime(r.start_time)} – {fmtClassTime(r.end_time)}
                    </p>
                  </div>
                  <Link
                    href={`/live-classes/${r.id}`}
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition ${
                      st.hot
                        ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95"
                        : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <Video className="h-4 w-4" /> {st.action}
                  </Link>
                </Card>
              );
            }
            const url = meetingLink(r);
            const room = roomOf(url);
            return (
              <Card key={r.id} className="flex flex-wrap items-center gap-4">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
                  status === "ongoing" ? "bg-emerald-50 text-emerald-600" : "bg-brand-50 text-brand-600"
                }`}>
                  <Video className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-900">
                    {r.title || "Online class"}
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${ONLINE_CLASS_STATUS_BADGE[status]}`}>
                      {status === "ongoing" && <Radio className="h-3 w-3" />}
                      {ONLINE_CLASS_STATUS_LABEL[status]}
                    </span>
                  </p>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {[r.subject_name, r.teacher_name].filter(Boolean).join(" · ")}
                    {(r.subject_name || r.teacher_name) && " — "}
                    {fmtClassDate(r.class_date)}, {fmtClassTime(r.start_time)} – {fmtClassTime(r.end_time)}
                  </p>
                </div>
                {/* A built-in room opens in-page; a Zoom or pasted link is
                    somewhere else entirely, so that one leaves the app. */}
                {room ? (
                  <button
                    onClick={() => setLive({ room, title: r.title || "Online class" })}
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition ${
                      status === "completed"
                        ? "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        : "bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95"
                    }`}
                  >
                    <Video className="h-4 w-4" /> Join
                  </button>
                ) : (
                  <a
                    href={url} target="_blank" rel="noreferrer"
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition ${
                      status === "completed"
                        ? "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        : "bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95"
                    }`}
                  >
                    <Video className="h-4 w-4" /> Join
                  </a>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {live && (
        <LiveClass room={live.room} title={live.title} displayName={name} onClose={() => setLive(null)} />
      )}
    </>
  );
}
