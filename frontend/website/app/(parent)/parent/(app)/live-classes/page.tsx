"use client";

/**
 * Live Classes — the online classes of your children's classes.
 *
 * The server answers with every class for the sections your children are in,
 * and the page shows the ones for the child the top bar is viewing. A class in the school's live
 * classroom opens here: you watch and listen alongside your child, and its
 * recording plays here after it ends. A Zoom or pasted link opens elsewhere.
 */

import Link from "@parent/link";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Radio, Video } from "lucide-react";
import {
  api, classWindow, fmtClassDate, fmtClassTime, listedClassState, meetingLink, type OnlineClassRow,
} from "@skolar/api";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";

export default function ParentLiveClassesPage() {
  const { activeChild } = useChildren();
  const q = useQuery({
    queryKey: ["online-classes"],
    queryFn: () => api.onlineClasses(),
    refetchInterval: 30_000,
  });

  // A ticking clock, so a class that has just finished drops below the ones
  // still to come while the page is open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Live first, then what is coming up (soonest first), then what has been and
  // gone (most recent first). Every row, room or link, says which of the three
  // it is: listedClassState reads a room's status and a link's clock.
  const rows = useMemo(
    () =>
      ((q.data ?? []) as OnlineClassRow[])
        .filter((r) => !activeChild || r.section_id === activeChild.section_id)
        .map((r) => {
          const state = listedClassState(r, now);
          return { row: r, state, rank: state.rank, at: classWindow(r)?.start?.getTime() ?? 0 };
        })
        .sort((a, b) =>
          a.rank !== b.rank ? a.rank - b.rank : a.rank >= 2 ? b.at - a.at : a.at - b.at,
        ),
    [q.data, now, activeChild],
  );

  return (
    <>
      <PageHeader title="Online Classes" subtitle="Your children's online classes. Join to watch and listen alongside them." />
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message="Couldn't load the live classes. Please try again." />
      ) : rows.length === 0 ? (
        <EmptyState title="No online classes yet" hint="When a teacher schedules one for your child's class, it appears here." />
      ) : (
        <div className="space-y-3">
          {rows.map(({ row: r, state }) => {
            const room = r.platform === "classroom";
            return (
              <Card key={r.id} className="flex flex-wrap items-center gap-4">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${state.hot && room ? "bg-rose-50 text-rose-600" : "bg-brand-50 text-brand-600"}`}>
                  <Video className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-900">
                    {r.title || "Online class"}
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${state.badge}`}>
                      {state.hot && <Radio className="h-3 w-3" />}
                      {state.label}
                    </span>
                  </p>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {[[r.class_name, r.section_name].filter(Boolean).join(" "), r.subject_name, r.teacher_name].filter(Boolean).join(" · ")}
                    {" — "}
                    {fmtClassDate(r.class_date)}, {fmtClassTime(r.start_time)} – {fmtClassTime(r.end_time)}
                  </p>
                </div>
                {room ? (
                  <Link
                    href={`/live-classes/${r.id}`}
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition ${
                      state.hot
                        ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95"
                        : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <Video className="h-4 w-4" /> {state.action}
                  </Link>
                ) : state.open && (
                  <a
                    href={meetingLink(r)} target="_blank" rel="noreferrer"
                    className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    <ExternalLink className="h-4 w-4" /> Open link
                  </a>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
