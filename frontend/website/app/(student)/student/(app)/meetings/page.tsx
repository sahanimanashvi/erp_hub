"use client";

/**
 * Meetings — the parent-teacher meetings held about this student.
 *
 * The list comes from `/api/erp/ptm/meetings/mine`, which resolves "mine" from
 * the student record behind the login. Nothing here filters: a student is never
 * sent another child's meetings in the first place.
 *
 * Joining is the point, so the Join button is what a row is built around — but
 * only for an online meeting. An in-person or phone meeting has nothing to
 * open, and offering a video button for one would be a lie.
 */

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, MapPin, Phone, Radio, Video } from "lucide-react";
import { api, isBuiltInPtmRoom, ptmMeetingLink, type PtmMeeting } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@student/components/ui";
import { LiveClass } from "@student/components/LiveClass";
import { useStudents } from "@student/lib/student";

const MODE: Record<string, { label: string; icon: typeof Video }> = {
  online: { label: "Online", icon: Video },
  in_person: { label: "In person", icon: MapPin },
  phone: { label: "Phone", icon: Phone },
};

const STATUS_BADGE: Record<string, string> = {
  scheduled: "bg-amber-50 text-amber-700",
  completed: "bg-emerald-50 text-emerald-700",
  cancelled: "bg-rose-50 text-rose-700",
};

/** The Jitsi room id inside a built-in link, so it can open in-page. */
function roomOf(url: string): string | null {
  const m = /meet\.jit\.si\/([^?#]+)/.exec(url);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "Time to be confirmed";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      weekday: "short", day: "2-digit", month: "short",
      hour: "2-digit", minute: "2-digit", hour12: true,
    });
  } catch {
    return iso;
  }
}

export default function MeetingsPage() {
  const { selected } = useStudents();
  const name = selected ? `${selected.first_name} ${selected.last_name ?? ""}`.trim() : "Student";

  const q = useQuery({ queryKey: ["my-ptm-meetings"], queryFn: () => api.myPtmMeetings() });

  // A ticking clock, so a meeting flips to "Now" while the page is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const [live, setLive] = useState<{ room: string; title: string } | null>(null);

  /** Happening now first, then soonest upcoming, then the most recent past.
   *  Cancelled meetings sink to the bottom whatever their date: they are worth
   *  seeing (so a student knows it is off) but never worth reading first. */
  const rows = useMemo(() => {
    const list = (q.data ?? []) as PtmMeeting[];
    return [...list]
      .map((m) => {
        const at = m.scheduled_at ? new Date(m.scheduled_at).getTime() : 0;
        const ends = at + (m.duration_mins || 30) * 60_000;
        const cancelled = m.status === "cancelled";
        const ongoing = !cancelled && m.status === "scheduled" && at <= now && now <= ends;
        const past = !cancelled && !ongoing && at !== 0 && ends < now;
        return { m, at, ongoing, past, cancelled };
      })
      .sort((a, b) => {
        const rank = (r: typeof a) => (r.cancelled ? 3 : r.ongoing ? 0 : r.past ? 2 : 1);
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        // Upcoming reads soonest-first; anything already over reads newest-first.
        return rank(a) >= 2 ? b.at - a.at : a.at - b.at;
      });
  }, [q.data, now]);

  return (
    <>
      <PageHeader
        title="Meetings"
        subtitle="Parent-teacher meetings about you. Join the online ones from here."
      />

      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message="Couldn't load your meetings. Please try again." />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No meetings scheduled"
          hint="When a teacher schedules a parent-teacher meeting about you, it will appear here."
        />
      ) : (
        <div className="space-y-3">
          {rows.map(({ m, ongoing, past, cancelled }) => {
            const mode = MODE[m.mode ?? "in_person"] ?? MODE.in_person!;
            const ModeIcon = mode.icon;
            // Null for anything that is not online — see the note at the top.
            const url = cancelled ? null : ptmMeetingLink(m);
            const room = url && isBuiltInPtmRoom(m) ? roomOf(url) : null;
            const joinCls = past
              ? "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              : "bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95";

            return (
              <Card key={m.id} className={`flex flex-wrap items-center gap-4 ${cancelled ? "opacity-70" : ""}`}>
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
                  ongoing ? "bg-emerald-50 text-emerald-600" : "bg-brand-50 text-brand-600"
                }`}>
                  <CalendarClock className="h-5 w-5" />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-900">
                    {m.title || "Parent-teacher meeting"}
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[m.status] ?? "bg-slate-100 text-slate-600"}`}>
                      {m.status}
                    </span>
                    {ongoing && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                        <Radio className="h-3 w-3" /> Happening now
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {fmtWhen(m.scheduled_at)} · {m.duration_mins || 30}m ·{" "}
                    <span className="inline-flex items-center gap-1"><ModeIcon className="h-3.5 w-3.5" /> {mode.label}</span>
                  </p>
                  {m.topic && <p className="mt-0.5 text-xs text-slate-500">{m.topic}</p>}
                  {cancelled && m.cancelled_reason && (
                    <p className="mt-0.5 text-xs text-rose-600">{m.cancelled_reason}</p>
                  )}
                  {/* The link itself, shown and not just wrapped in a button —
                      a meeting is often joined from a different device than the
                      one the portal is open on. */}
                  {url && (
                    <p className="mt-1 truncate text-xs text-slate-400" title={url}>{url}</p>
                  )}
                </div>

                {/* A built-in room opens in-page; a link the teacher pasted is
                    somewhere else entirely, so that one leaves the app. */}
                {url && room ? (
                  <button
                    onClick={() => setLive({ room, title: m.title || "Parent-teacher meeting" })}
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition ${joinCls}`}
                  >
                    <Video className="h-4 w-4" /> Join
                  </button>
                ) : url ? (
                  <a
                    href={url} target="_blank" rel="noreferrer"
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition ${joinCls}`}
                  >
                    <Video className="h-4 w-4" /> Join
                  </a>
                ) : (
                  <span className="shrink-0 text-xs text-slate-400">
                    {cancelled ? "Cancelled" : mode.label === "Online" ? "No link yet" : `${mode.label} — nothing to join`}
                  </span>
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
