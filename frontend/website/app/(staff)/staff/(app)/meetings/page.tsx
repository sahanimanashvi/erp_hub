"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock, CalendarPlus, Check, Loader2, MapPin, Pencil, Video, Phone, X, XCircle, Users, CheckCircle2, Clock,
} from "lucide-react";
import { api, fmtClock, hoursText, latestMeetingStart, meetingTimeProblem, ptmMeetingLink, schoolToday, type PtmMeeting, type StudentRecord } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@staff/components/ui";
import { useMyClasses, useMyStudents } from "@staff/lib/my-classes";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { useSchoolHours } from "@staff/lib/hooks";

const MODES = [
  { key: "in_person", label: "In person", icon: <MapPin className="h-3.5 w-3.5" /> },
  { key: "online", label: "Online", icon: <Video className="h-3.5 w-3.5" /> },
  { key: "phone", label: "Phone", icon: <Phone className="h-3.5 w-3.5" /> },
];
const modeMeta = (m: string) => MODES.find((x) => x.key === m) ?? MODES[0]!;
/** The link to hand out for one meeting, or null when there is nothing to join.
 *
 *  Null for an in-person or phone meeting, and for one that is cancelled or
 *  already held — a Join button on a meeting that is off or over would send the
 *  teacher into an empty room (PP-137). Resolves to the same value the parent
 *  and the student see, so all three land in the same place. */
function joinUrl(m: PtmMeeting): string | null {
  if (m.status !== "scheduled") return null;
  return ptmMeetingLink(m);
}

/** One predicate per tile, so a tile's number and the rows it reveals are the
 *  same rule run twice rather than two copies that can drift apart.
 *
 *  The three status tiles add up to Total, because every meeting is in exactly
 *  one of them — scheduled, completed or cancelled. Cancelled has its own tile
 *  rather than being folded into Total: a meeting called off is a thing a
 *  teacher looks for on purpose ("did I cancel that, or forget to?"), and
 *  without it those rows were only reachable by scrolling the whole list. */
type Tile = "all" | "upcoming" | "completed" | "cancelled";
/*  "Upcoming" means still to come, not merely un-actioned.
 *
 *  It tested the status alone, so a meeting still marked "scheduled" counted as
 *  upcoming however long ago it was — a meeting dated 1 August was sitting
 *  under Upcoming in September. A meeting that has been and gone without being
 *  marked Done is a loose end, not an appointment, and it belongs in All where
 *  it can be closed off.  */
const TILE_MATCHES: Record<Tile, (m: { status: string; scheduled_at: string }) => boolean> = {
  all: () => true,
  // A family's request waiting for an answer is upcoming work too (Parent BUG-072).
  upcoming: (m) => (m.status === "scheduled" || m.status === "requested") && new Date(m.scheduled_at).getTime() >= Date.now(),
  completed: (m) => m.status === "completed",
  cancelled: (m) => m.status === "cancelled",
};
const TILE_LABEL: Record<Tile, string> = {
  all: "All", upcoming: "Upcoming", completed: "Completed", cancelled: "Cancelled",
};

const statusTone = (s: string): "green" | "amber" | "slate" =>
  s === "completed" ? "green" : s === "scheduled" ? "amber" : "slate";

function fmtWhen(iso: string): string {
  try { return new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
}

export default function MeetingsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [open, setOpen] = useState(false);

  const q = useQuery({ queryKey: ["ptm-meetings"], queryFn: () => api.ptmMeetings() });
  const meetings = useMemo(() => q.data ?? [], [q.data]);

  const upcoming = meetings.filter(TILE_MATCHES.upcoming).length;
  const completed = meetings.filter(TILE_MATCHES.completed).length;
  const cancelled = meetings.filter(TILE_MATCHES.cancelled).length;

  const [tile, setTile] = useState<Tile>("all");
  /** The meeting whose cancellation is waiting on a confirmation. */
  const [cancelling, setCancelling] = useState<PtmMeeting | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  /** The meeting being marked done, or a held one whose outcome is being
   *  written: Done used to complete it on the click, with nowhere to say how it
   *  went, and nothing reopened it afterwards (PP-137). */
  const [completing, setCompleting] = useState<PtmMeeting | null>(null);
  const [outcome, setOutcome] = useState("");
  // Null = not editing. Holds the meeting so the modal opens pre-filled.
  const [editing, setEditing] = useState<PtmMeeting | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  /** Copy a meeting link, so the teacher can send it on to a parent who has no
   *  portal login. Falls back to a toast when the clipboard is unavailable
   *  (http origins other than localhost have no navigator.clipboard). */
  async function copyLink(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      notify("Couldn't copy — select the link and copy it by hand.");
    }
  }
  /** Clicking the tile that is already on clears it. */
  const pickTile = (t: Tile) => setTile((cur) => (cur === t && t !== "all" ? "all" : t));
  const visible = useMemo(() => meetings.filter(TILE_MATCHES[tile]), [meetings, tile]);

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { status?: string; cancelled_reason?: string; outcome?: string } }) => api.updatePtmMeeting(id, body),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["ptm-meetings"] });
      notify(v.body.status === "completed" ? "Marked as completed ✓" : v.body.status === "cancelled" ? "Meeting cancelled" : v.body.status === "scheduled" ? "Meeting confirmed; the family has been told" : "Outcome saved");
    },
    onError: () => notify("Could not update the meeting."),
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load meetings." />;

  const kpis: Array<{ key: Tile; label: string; value: number; icon: React.ReactNode; tile: string; ring: string }> = [
    { key: "upcoming", label: "Upcoming", value: upcoming, icon: <Clock className="h-6 w-6" />, tile: "bg-amber-50 text-amber-600", ring: "ring-amber-400" },
    { key: "completed", label: "Completed", value: completed, icon: <CheckCircle2 className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", ring: "ring-emerald-400" },
    { key: "cancelled", label: "Cancelled", value: cancelled, icon: <XCircle className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600", ring: "ring-rose-400" },
    { key: "all", label: "Total", value: meetings.length, icon: <CalendarClock className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600", ring: "ring-brand-400" },
  ];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Parent Meetings (PTM)" subtitle="Schedule a 1:1 with a parent about a student — they see it on their portal." />
        <button onClick={() => setOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
          <CalendarPlus className="h-4 w-4" /> Schedule Meeting
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <button key={k.label} type="button" onClick={() => pickTile(k.key)} aria-pressed={tile === k.key} className="text-left">
            <Card className={`flex items-center gap-4 transition hover:shadow-md ${tile === k.key ? `ring-2 ${k.ring}` : ""}`}>
              <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
              <div className="min-w-0"><p className="text-2xl font-bold text-ink-900">{k.value}</p><p className="truncate text-sm text-slate-500">{k.label}</p></div>
            </Card>
          </button>
        ))}
      </div>

      <Card className="mt-6 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold text-ink-900">Meetings</h2>
          {tile !== "all" && (
            <button
              onClick={() => setTile("all")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
            >
              {TILE_LABEL[tile]} <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {meetings.length === 0 ? (
          <EmptyState title="No meetings scheduled" hint="Click “Schedule Meeting” to set up a parent-teacher meeting." />
        ) : visible.length === 0 ? (
          <EmptyState title="Nothing matches" hint={`No ${TILE_LABEL[tile].toLowerCase()} meetings. Clear the filter to see the rest.`} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {visible.map((m) => {
              const mode = modeMeta(m.mode);
              return (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><CalendarClock className="h-5 w-5" /></span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink-800">{m.title}</p>
                      <p className="text-xs text-slate-500">
                        {m.student_name ? <>About <span className="font-medium text-slate-700">{m.student_name}</span> · </> : null}
                        {fmtWhen(m.scheduled_at)} · {m.duration_mins}m
                      </p>
                      {m.topic && <p className="mt-0.5 truncate text-xs text-slate-400">{m.topic}</p>}
                      {m.status === "completed" && m.outcome && (
                        <p className="mt-1 rounded-lg bg-emerald-50 px-2 py-1 text-xs text-emerald-700">Outcome: {m.outcome}</p>
                      )}
                      {m.status === "cancelled" && m.cancelled_reason && (
                        <p className="mt-1 text-xs text-rose-600">{m.cancelled_reason}</p>
                      )}
                      {/* The link itself, not just a button around it: a
                          meeting is often joined from another device, and a
                          parent without a portal login needs it pasted to them. */}
                      {joinUrl(m) && (
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                          <span className="truncate" title={joinUrl(m)!}>{joinUrl(m)}</span>
                          <button
                            onClick={() => copyLink(m.id, joinUrl(m)!)}
                            title="Copy link"
                            className="shrink-0 font-semibold text-brand-600 transition hover:text-brand-700"
                          >
                            {copied === m.id ? "Copied" : "Copy"}
                          </button>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500">{mode.icon} {mode.label}</span>
                    <Badge tone={statusTone(m.status)}>{m.status}</Badge>
                    {joinUrl(m) && (
                      <a
                        href={joinUrl(m)!}
                        target="_blank"
                        rel="noreferrer"
                        title={`Join — ${joinUrl(m)}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:brightness-95"
                      >
                        <Video className="h-3.5 w-3.5" /> Join
                      </a>
                    )}
                    {m.status === "scheduled" && (
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => setEditing(m)} disabled={update.isPending} title="Edit meeting" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                        <button onClick={() => { setOutcome(""); setCompleting(m); }} disabled={update.isPending} title="Mark completed" className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Done</button>
                        {/* Asks first. This fired the PATCH on the click — no
                            dialog of any kind — while Assignments, Lesson
                            Plans, Resources and Announcements all confirm. The
                            parent has already been shown this meeting on their
                            portal, so a stray click withdrew an appointment a
                            family may have arranged their day around. */}
                        <button onClick={() => { setCancelReason(""); setCancelling(m); }} disabled={update.isPending} title="Cancel" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"><XCircle className="h-3.5 w-3.5" /> Cancel</button>
                      </div>
                    )}
                    {/* A family's request: confirm the time (they are told), or decline it with a reason (Parent BUG-072). */}
                    {m.status === "requested" && (
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => update.mutate({ id: m.id, body: { status: "scheduled" } })} disabled={update.isPending} title="Confirm this time" className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Confirm</button>
                        <button onClick={() => setEditing(m)} disabled={update.isPending} title="Change the time first" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                        <button onClick={() => { setCancelReason(""); setCancelling(m); }} disabled={update.isPending} title="Decline" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"><XCircle className="h-3.5 w-3.5" /> Decline</button>
                      </div>
                    )}
                    {m.status === "completed" && (
                      <button onClick={() => { setOutcome(m.outcome ?? ""); setCompleting(m); }} disabled={update.isPending} title={m.outcome ? "Edit outcome" : "Add outcome"} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"><Pencil className="h-3.5 w-3.5" /> Outcome</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {(open || editing) && (
        <ScheduleModal
          // Keyed so switching between meetings remounts the form: without it
          // React keeps the previous meeting's state and the second Edit opens
          // showing the first one's details.
          key={editing?.id ?? "new"}
          editing={editing}
          onClose={() => { setOpen(false); setEditing(null); }}
          onDone={(edited) => {
            qc.invalidateQueries({ queryKey: ["ptm-meetings"] });
            notify(edited ? "Meeting updated — the parent sees the new details ✓" : "Meeting scheduled — the parent will see it ✓");
          }}
        />
      )}
      {cancelling && (
        <ConfirmModal
          title="Cancel this meeting?"
          tone="danger"
          confirmLabel="Cancel meeting"
          message={
            `“${cancelling.title}”${cancelling.student_name ? ` with ${cancelling.student_name}'s family` : ""} ` +
            `on ${fmtWhen(cancelling.scheduled_at)} will be withdrawn. ` +
            `They have already been shown it on the parent portal and will be told it is off.`
          }
          onClose={() => setCancelling(null)}
          onConfirm={() => {
            const m = cancelling;
            setCancelling(null);
            update.mutate({ id: m.id, body: { status: "cancelled", cancelled_reason: cancelReason.trim() || "Cancelled by teacher" } });
          }}
        >
          <label className="mt-4 block text-sm font-semibold text-ink-800">
            Reason for the family <span className="font-normal text-slate-400">(optional)</span>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              maxLength={255}
              rows={3}
              placeholder="e.g. I am away that day. I will send a new time."
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
          </label>
        </ConfirmModal>
      )}
      {completing && (
        <ConfirmModal
          title={completing.status === "completed" ? "Meeting outcome" : "Mark this meeting done?"}
          confirmLabel={completing.status === "completed" ? "Save outcome" : "Mark completed"}
          message={
            `“${completing.title}”${completing.student_name ? ` with ${completing.student_name}'s family` : ""} ` +
            `on ${fmtWhen(completing.scheduled_at)}. The family sees the outcome on their portal.`
          }
          onClose={() => setCompleting(null)}
          onConfirm={() => {
            const m = completing;
            setCompleting(null);
            const text = outcome.trim();
            update.mutate({
              id: m.id,
              body: m.status === "completed" ? { outcome: text } : { status: "completed", ...(text ? { outcome: text } : {}) },
            });
          }}
        >
          <label className="mt-4 block text-sm font-semibold text-ink-800">
            Outcome <span className="font-normal text-slate-400">(optional)</span>
            <textarea
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              rows={3}
              placeholder="e.g. Improve reading: 20 minutes at home every day."
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
          </label>
        </ConfirmModal>
      )}
      <Toast message={toast} />
    </>
  );
}

/** Split an ISO instant into the date and time the inputs want, in LOCAL time.
 *  Slicing the ISO string instead would show UTC — an evening meeting in India
 *  would come back into the form on the wrong day. */
function localParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}`,
  };
}

function ScheduleModal({ onClose, onDone, editing }: { onClose: () => void; onDone: (edited: boolean) => void; editing?: PtmMeeting | null }) {
  /*  The teacher's own pupils, all of them.
   *
   *  This asked for `/students` with no filter — the first page of the school,
   *  100 rows out of 391 — and showed them unscoped. Of those 100, 52 were
   *  children this teacher does not teach, while 74 of their own were missing
   *  entirely: a child in their own Class 6 A, whose register they mark and
   *  whom they had already assessed, could not be picked for a meeting, while a
   *  UKG child they had never taught could. Fetching per section fixes both
   *  halves at once — nothing outside their classes, and nothing of theirs left
   *  out.  */
  const { sectionIds, options } = useMyClasses();
  const studentsQ = useMyStudents(sectionIds);
  const sectionLabel = useMemo(
    () => Object.fromEntries(options.map((o) => [o.sectionId, o.label])),
    [options],
  );
  const students: StudentRecord[] = useMemo(() => {
    const name = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
    return [...(studentsQ.data ?? [])].sort((a, b) => name(a).localeCompare(name(b)));
  }, [studentsQ.data]);
  const isEdit = !!editing;
  const initial = editing?.scheduled_at ? localParts(editing.scheduled_at) : null;

  const [title, setTitle] = useState(editing?.title ?? "");
  const [studentId, setStudentId] = useState(editing?.student_id ?? "");
  const [date, setDate] = useState(initial?.date ?? "");
  /*  Inside school hours (Teacher TEST 2 BUG-014): from the school day's start,
   *  ending by its close. It defaulted to 15:30, after most schools have shut,
   *  and took any hour of the night. The server holds the same rule
   *  (ptm.check_in_school_hours); these bounds only say so first.  */
  const hours = useSchoolHours();
  const minutes = editing?.duration_mins || 30;
  const [time, setTime] = useState(initial?.time ?? "");
  const [mode, setMode] = useState(editing?.mode ?? "in_person");
  const [topic, setTopic] = useState(editing?.topic ?? "");
  const [link, setLink] = useState(editing?.meeting_url ?? "");
  const [err, setErr] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const scheduled_at = new Date(`${date}T${time}:00`).toISOString();
      // Sent only for an online meeting — a link on an in-person one would be
      // offered as a Join button for a meeting held in a room.
      const fields = {
        title: title.trim(), scheduled_at, mode,
        topic: topic.trim() || null,
        meeting_url: mode === "online" ? (link.trim() || null) : null,
      };
      // student_id is sent as null rather than omitted when cleared, so the
      // meeting can be detached from a child — omitting it would silently keep
      // the old one.
      return isEdit
        ? api.updatePtmMeeting(editing!.id, { ...fields, student_id: studentId || null })
        // Create takes undefined where update takes null: there is nothing to
        // clear on a row that does not exist yet.
        : api.createPtmMeeting({
            ...fields,
            student_id: studentId || undefined,
            topic: topic.trim() || undefined,
            meeting_url: fields.meeting_url ?? undefined,
          });
    },
    onSuccess: () => { onDone(isEdit); onClose(); },
    // The server's reason when it has one (a time outside school hours, say).
    onError: (e) => setErr(e instanceof Error && e.message ? e.message : isEdit
      ? "Could not save the changes. Check the details and try again."
      : "Could not schedule the meeting. Check the details and try again."),
  });

  function submit() {
    setErr(null);
    if (!title.trim()) return setErr("Please enter a title.");
    if (!date) return setErr("Please pick a date.");
    if (!time) return setErr("Please pick a time.");
    // A meeting kept where it is takes its other edits, as on the server.
    const moved = !isEdit || date !== initial?.date || time !== initial?.time;
    const outside = moved ? meetingTimeProblem(time, minutes, hours) : null;
    if (outside) return setErr(outside);
    save.mutate();
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50" onClick={save.isPending ? undefined : onClose}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{isEdit ? "Edit Meeting" : "Schedule a Meeting"}</h3>
          <button onClick={onClose} disabled={save.isPending} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 px-5 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Discuss Maths progress" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100" />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Student <span className="text-slate-400">(the parent is notified)</span></label>
            <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-400">
              <option value="">
                {studentsQ.isLoading ? "Loading…" : students.length ? `Select a student (${students.length})` : "No students in your classes"}
              </option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.first_name} {s.last_name ?? ""} · {sectionLabel[s.section_id ?? ""] ?? "—"}
                  {s.admission_no ? ` · ${s.admission_no}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Date</label>
              <input type="date" min={schoolToday(hours)} value={date} onChange={(e) => setDate(e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-400" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Time</label>
              <input type="time" value={time} min={hours?.start} max={hours ? latestMeetingStart(hours, minutes) : undefined} onChange={(e) => setTime(e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-400" />
            </div>
            {hours && (
              <p className="col-span-2 -mt-1 text-[11px] text-slate-400">
                School hours are {hoursText(hours)}. A {minutes}-minute meeting starts by {fmtClock(latestMeetingStart(hours, minutes))}.
              </p>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Mode</label>
            <div className="flex gap-2">
              {MODES.map((mo) => (
                <button key={mo.key} onClick={() => setMode(mo.key)} className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium transition ${mode === mo.key ? "border-brand-400 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-ink-700 hover:bg-slate-50"}`}>{mo.icon} {mo.label}</button>
              ))}
            </div>
          </div>
          {mode === "online" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">
                Meeting link <span className="text-slate-400">(optional)</span>
              </label>
              <input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Paste a Zoom / Meet link"
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Leave blank and everyone is given a built-in video room for this meeting — the
                parent and the student see the same link you do.
              </p>
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Topic / notes <span className="text-slate-400">(optional)</span></label>
            <textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={2} placeholder="What will you discuss?" className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100" />
          </div>
          {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{err}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={save.isPending} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {save.isPending
              ? <><Loader2 className="h-4 w-4 animate-spin" /> {isEdit ? "Saving…" : "Scheduling…"}</>
              : isEdit ? <><Check className="h-4 w-4" /> Save changes</> : <><CalendarPlus className="h-4 w-4" /> Schedule</>}
          </button>
        </div>
      </div>
    </div>
  );
}
