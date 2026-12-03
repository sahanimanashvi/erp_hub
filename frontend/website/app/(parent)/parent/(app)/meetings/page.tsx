"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, MapPin, Plus, Video, Phone, CheckCircle2, Clock, XCircle, CalendarX, X } from "lucide-react";
import { api, hoursText, meetingTimeProblem, ptmMeetingLink, type PtmMeeting } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { isUpcoming, splitMeetings } from "@parent/lib/ptm";
import { useChildren } from "@parent/lib/children";
import { useModalBehaviour } from "@parent/lib/modal";
import { useSchoolHours } from "@parent/lib/hooks";

const MODE = { in_person: { label: "In person", icon: <MapPin className="h-3.5 w-3.5" /> }, online: { label: "Online", icon: <Video className="h-3.5 w-3.5" /> }, phone: { label: "Phone", icon: <Phone className="h-3.5 w-3.5" /> } } as Record<string, { label: string; icon: React.ReactNode }>;
/** The link to hand out for one meeting, or null when there is nothing to join.
 *
 *  Null for an in-person or phone meeting, and for a cancelled one — a Join
 *  button on a meeting that is off would send a parent into an empty room.
 *  Resolves to the same value the teacher and the student see, so all three
 *  land in the same place. */
function joinUrl(m: PtmMeeting, now: number): string | null {
  // Nor for one that is over: there is nobody left in the room to join (PP-134).
  if (!isUpcoming(m, now)) return null;
  return ptmMeetingLink(m);
}

const statusTone = (s: string): "green" | "amber" | "slate" | "brand" => (s === "completed" ? "green" : s === "scheduled" ? "amber" : s === "requested" ? "brand" : "slate");
const statusIcon = (s: string) => (s === "completed" ? <CheckCircle2 className="h-5 w-5" /> : s === "cancelled" ? <XCircle className="h-5 w-5" /> : <Clock className="h-5 w-5" />);

export default function MeetingsPage() {
  const q = useQuery({ queryKey: ["parent-ptm"], queryFn: () => api.myPtmMeetings() });
  const meetings = useMemo(() => q.data ?? [], [q.data]);
  const now = Date.now();
  const { upcoming, past, requested } = splitMeetings(meetings, now);
  const [asking, setAsking] = useState(false);

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load meetings." />;

  return (
    <>
      <PageHeader
        title="Parent Meetings (PTM)"
        subtitle="Meetings with your child's teachers, and the ones you have asked for."
        action={
          <button type="button" onClick={() => setAsking(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
            <Plus className="h-4 w-4" /> Request a meeting
          </button>
        }
      />

      {meetings.length === 0 ? (
        <Card><EmptyState title="No meetings yet" hint="When a teacher schedules a meeting, or you ask for one, it appears here." /></Card>
      ) : (
        <div className="space-y-6">
          {requested.length > 0 && <Section title="Your requests" items={requested} empty="" now={now} />}
          <Section title="Upcoming" items={upcoming} empty="No upcoming meetings." now={now} />
          {past.length > 0 && <Section title="Past" items={past} empty="" now={now} />}
        </div>
      )}
      {asking && <RequestModal onClose={() => setAsking(false)} />}
    </>
  );
}

/** Ask one of the child's teachers for a meeting (BUG-072). It waits as
 *  "requested" until the teacher confirms it, when the family is told. */
function RequestModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const panel = useRef<HTMLDivElement>(null);
  const { children, activeChild } = useChildren();
  const [childId, setChildId] = useState(activeChild?.id ?? children[0]?.id ?? "");
  const [teacherId, setTeacherId] = useState("");
  const [when, setWhen] = useState("");
  const [mode, setMode] = useState("in_person");
  const [topic, setTopic] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A meeting is asked for inside school hours (Teacher TEST 2 BUG-014, which
  // the teacher's own form and the server hold too: ptm.check_in_school_hours).
  const hours = useSchoolHours();
  const teachersQ = useQuery({ queryKey: ["child-teachers", childId], queryFn: () => api.childTeachers(childId), enabled: !!childId });
  const teachers = useMemo(() => {
    const m = new Map<string, { id: string; name: string; what: string[] }>();
    const ct = teachersQ.data?.class_teacher;
    if (ct) m.set(ct.staff_id, { id: ct.staff_id, name: ct.name, what: ["Class teacher"] });
    for (const s of teachersQ.data?.subjects ?? []) {
      for (const t of s.teachers) {
        const row = m.get(t.staff_id) ?? { id: t.staff_id, name: t.name, what: [] };
        row.what.push(s.subject);
        m.set(t.staff_id, row);
      }
    }
    return [...m.values()];
  }, [teachersQ.data]);
  const minWhen = useMemo(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setSeconds(0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }, []);
  const send = useMutation({
    mutationFn: () => api.requestPtmMeeting({ student_id: childId, teacher_id: teacherId, preferred_at: new Date(when).toISOString(), mode, topic: topic.trim() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["parent-ptm"] }); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't send the request."),
  });
  useModalBehaviour(panel, onClose, { dismissible: !send.isPending });
  const submit = () => {
    setError(null);
    if (!childId) return setError("Choose your child.");
    if (!teacherId) return setError("Choose the teacher.");
    if (!when) return setError("Choose a day and time.");
    if (new Date(when).getTime() <= Date.now()) return setError("Choose a time that is still ahead.");
    if (new Date(when).getDay() === 0) return setError("The school is closed on Sundays. Choose another day.");
    const outside = meetingTimeProblem(when.slice(11, 16), 30, hours);
    if (outside) return setError(outside);
    if (topic.trim().length < 3) return setError("Say briefly what you would like to discuss.");
    send.mutate();
  };
  const inp = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Request a meeting">
      <div ref={panel} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-ink-900">Request a meeting</h3>
            <p className="text-xs text-slate-500">The teacher confirms the time, or suggests another.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3">
          {children.length > 1 && (
            <label className="block text-sm font-semibold text-slate-700">Child
              <select value={childId} onChange={(e) => { setChildId(e.target.value); setTeacherId(""); }} className={`${inp} mt-1`}>
                {children.map((c) => <option key={c.id} value={c.id}>{`${c.first_name} ${c.last_name ?? ""}`.trim()}</option>)}
              </select>
            </label>
          )}
          <label className="block text-sm font-semibold text-slate-700">Teacher <span className="text-rose-500">*</span>
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className={`${inp} mt-1`} disabled={teachersQ.isLoading}>
              <option value="">{teachersQ.isLoading ? "Loading…" : teachers.length ? "Choose…" : "No teachers assigned yet"}</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.what.join(", ")}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold text-slate-700">Preferred day and time <span className="text-rose-500">*</span>
            <input type="datetime-local" value={when} min={minWhen} onChange={(e) => setWhen(e.target.value)} className={`${inp} mt-1`} />
            {hours && <span className="mt-1 block text-[11px] font-normal text-slate-400">School hours are {hoursText(hours)}.</span>}
          </label>
          <label className="block text-sm font-semibold text-slate-700">How
            <select value={mode} onChange={(e) => setMode(e.target.value)} className={`${inp} mt-1`}>
              <option value="in_person">In person, at school</option>
              <option value="online">Online</option>
              <option value="phone">Phone call</option>
            </select>
          </label>
          <label className="block text-sm font-semibold text-slate-700">What about <span className="text-rose-500">*</span>
            <textarea value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={500} rows={3} placeholder="e.g. Maths homework, and how Akash is settling in" className={`${inp} mt-1 resize-none`} />
          </label>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{error}</p>}
          <button type="button" onClick={submit} disabled={send.isPending} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
            {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Send request
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, items, empty, now }: { title: string; items: PtmMeeting[]; empty: string; now: number }) {
  const dates = useDates();
  const fmtWhen = (iso: string) => dates.dayTime(iso, { weekday: true }, iso);
  const [copied, setCopied] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  /** Copy a link, for joining from a phone rather than this browser. Falls back
   *  silently when the clipboard is unavailable — non-localhost http origins
   *  have no navigator.clipboard, and the link is on screen to select by hand. */
  async function copy(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      /* the URL is visible above; selecting it by hand still works */
    }
  }

  return (
    <Card className="p-0">
      <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">{title} <span className="font-normal text-slate-400">· {items.length}</span></h2>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 px-5 py-8 text-sm text-slate-400"><CalendarX className="h-4 w-4" /> {empty}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((m) => {
            const mode = MODE[m.mode] ?? MODE.in_person!;
            const url = joinUrl(m, now);
            const expanded = open === m.id;
            return (
              <li key={m.id} className="px-5 py-4">
               <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${m.status === "completed" ? "bg-emerald-50 text-emerald-600" : m.status === "cancelled" ? "bg-rose-50 text-rose-500" : "bg-amber-50 text-amber-600"}`}>{statusIcon(m.status)}</span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink-800">{m.title}</p>
                    {/* With whom, and about which child (BUG-069, BUG-070) */}
                    <p className="text-xs text-slate-600">
                      {m.teacher_name ? `With ${m.teacher_name}` : "With the school"}
                      {m.student_name ? ` · about ${m.student_name}` : ""}
                    </p>
                    <p className="text-xs text-slate-500">{fmtWhen(m.scheduled_at)} · {m.duration_mins}m · <span className="inline-flex items-center gap-1">{mode.icon} {mode.label}</span></p>
                    {m.status === "requested" && <p className="mt-0.5 text-xs font-medium text-brand-700">Waiting for the teacher to confirm</p>}
                    {m.topic && <p className="mt-0.5 truncate text-xs text-slate-400">{m.topic}</p>}
                    {m.status === "completed" && m.outcome && <p className="mt-1 rounded-lg bg-emerald-50 px-2 py-1 text-xs text-emerald-700">Outcome: {m.outcome}</p>}
                    {/* Why it is off. The school records a reason when it
                        cancels, and the parent is the person it was for. */}
                    {m.status === "cancelled" && m.cancelled_reason && (
                      <p className="mt-1 text-xs text-rose-600">{m.cancelled_reason}</p>
                    )}
                    {/* The link itself, not only wrapped in the button — a
                        meeting is often joined from a different device than the
                        one the portal is open on. */}
                    {url && (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                        <span className="truncate" title={url}>{url}</span>
                        <button
                          onClick={() => copy(m.id, url)}
                          className="shrink-0 font-semibold text-brand-600 transition hover:text-brand-700"
                        >
                          {copied === m.id ? "Copied" : "Copy"}
                        </button>
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      title={`Join — ${url}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-xs font-semibold text-white transition hover:brightness-95"
                    >
                      <Video className="h-3.5 w-3.5" /> Join
                    </a>
                  )}
                  {/* Still marked scheduled but over: say so, not "scheduled" (PP-134). */}
                  <Badge tone={isUpcoming(m, now) || m.status !== "scheduled" ? statusTone(m.status) : "slate"}>{m.status === "scheduled" && !isUpcoming(m, now) ? "ended" : m.status}</Badge>
                  <button type="button" onClick={() => setOpen(expanded ? null : m.id)} aria-expanded={expanded} aria-label="Details" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100">
                    <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
                  </button>
                </div>
               </div>
                {/* The meeting's details, and what came of it (BUG-071) */}
                {expanded && (
                  <dl className="mt-3 grid gap-x-6 gap-y-1.5 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-2">
                    <div><dt className="text-slate-400">Teacher</dt><dd className="font-medium text-ink-800">{m.teacher_name ?? "—"}</dd></div>
                    <div><dt className="text-slate-400">Child</dt><dd className="font-medium text-ink-800">{m.student_name ?? "—"}</dd></div>
                    <div><dt className="text-slate-400">When</dt><dd className="font-medium text-ink-800">{fmtWhen(m.scheduled_at)}, {m.duration_mins} minutes</dd></div>
                    <div><dt className="text-slate-400">Where</dt><dd className="font-medium text-ink-800">{m.mode === "in_person" ? m.location || "At school" : mode.label}</dd></div>
                    <div className="sm:col-span-2"><dt className="text-slate-400">To discuss</dt><dd className="whitespace-pre-wrap text-ink-800">{m.topic || "—"}</dd></div>
                    {m.status === "completed" && (
                      <div className="sm:col-span-2"><dt className="text-slate-400">What was discussed and agreed</dt><dd className="whitespace-pre-wrap text-ink-800">{m.outcome || "The teacher has not added notes yet."}</dd></div>
                    )}
                    {m.status === "cancelled" && (
                      <div className="sm:col-span-2"><dt className="text-slate-400">Why it was cancelled</dt><dd className="text-ink-800">{m.cancelled_reason || "No reason given."}</dd></div>
                    )}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
