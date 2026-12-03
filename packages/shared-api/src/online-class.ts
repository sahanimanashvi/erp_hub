/**
 * The Online Class module's shape and helpers.
 *
 * Backed by `online_classes` — a real table with a Zoom meeting behind each row.
 * It began life on the generic JSONB record store, which could not hold the
 * integration: booking a meeting needs the school's Zoom secret, and a secret
 * cannot reach a browser.
 *
 * Rows keep BOTH the ids they were scheduled with and the labels shown at the
 * time, so a past class stays readable after a teacher leaves or a subject is
 * renamed. Three screens across two portals read this, so the status rule and
 * the link live here rather than in any one of them.
 */

/** How the booking went. `none` = Zoom is not connected for this school. */
export type ZoomStatus = "none" | "booked" | "error";

export type OnlineClassRow = {
  id: string;
  title: string;
  academic_year_id: string | null;
  class_id: string | null;
  section_id: string | null;
  subject_id: string | null;
  teacher_id: string | null;
  session_name: string;
  class_name: string;
  section_name: string;
  subject_name: string;
  teacher_name: string;
  class_date: string;   // YYYY-MM-DD
  start_time: string;   // HH:MM[:SS], 24h
  end_time: string;
  zoom_status: ZoomStatus;
  zoom_meeting_id: string | null;
  zoom_join_url: string | null;
  zoom_error: string | null;
  manual_link: string | null;
  created_by: string | null;
  created_at: string | null;
  // ---- The live classroom (the school's own LiveKit) ----
  /** classroom = our live room; external = Zoom / a pasted link. */
  platform?: "classroom" | "external";
  status?: LiveStatus;
  timetable_slot_id?: string | null;
  period_no?: number | null;
  started_at?: string | null;
  ended_at?: string | null;
  record?: boolean;
  recording_status?: RecordingStatus;
  recording_seconds?: number | null;
  recording_error?: string | null;
  board_material_id?: string | null;
  /** What the class was told, newest last. */
  notices?: ClassNotice[];
};

export type LiveStatus = "scheduled" | "live" | "ended" | "cancelled";
export type RecordingStatus = "none" | "recording" | "processing" | "ready" | "failed";

export type ClassNotice = {
  kind: "scheduled" | "rescheduled" | "reminder" | "live" | "cancelled";
  at: string;
  app: number;
  whatsapp: { sent: number; failed: number; no_number?: number; errors: string[]; note?: string } | null;
  note?: string;
};

/** Who you are in a class. */
export type ClassRole = "teacher" | "admin" | "student" | "parent";

export type ClassJoin = {
  url: string; token: string; room: string; identity: string;
  role: ClassRole; name: string; can_record: boolean;
};

export type ClassAttendee = {
  user_id: string | null; student_id: string | null; role: string; name: string;
  roll_no: string | null; first_joined_at: string | null; last_left_at: string | null;
  seconds: number; joins: number; in_room: boolean; present: boolean;
};

export type ClassroomConfig = { live: boolean; recording: boolean; reminder_minutes: number };

/** One sentence on what the class was last told, and on which channels. */
export function noticeSummary(n: ClassNotice | undefined): string | null {
  if (!n) return null;
  const what = { scheduled: "Scheduled", rescheduled: "Change", reminder: "Reminder", live: "Live", cancelled: "Cancellation" }[n.kind];
  const parts = [`${n.app} in the app`];
  if (n.whatsapp?.sent) parts.push(`${n.whatsapp.sent} on WhatsApp`);
  const why = n.whatsapp?.errors?.[0] || (n.whatsapp?.sent ? null : n.whatsapp?.note);
  return `${what} notice: ${parts.join(", ")}.${n.whatsapp?.failed ? ` ${n.whatsapp.failed} WhatsApp failed${why ? `: ${why}` : ""}.` : why ? ` ${why}` : ""}`;
}

/** What the create/edit forms send. Labels travel with the ids on purpose. */
export type OnlineClassInput = {
  title: string;
  academic_year_id?: string | null;
  class_id?: string | null;
  section_id?: string | null;
  subject_id?: string | null;
  teacher_id?: string | null;
  session_name?: string;
  class_name?: string;
  section_name?: string;
  subject_name?: string;
  teacher_name?: string;
  class_date: string;
  start_time: string;
  end_time: string;
  manual_link?: string | null;
  /** Record the live class for the class to watch later. */
  record?: boolean;
  timetable_slot_id?: string | null;
  period_no?: number | null;
};

/**
 * The room a class falls back to when Zoom has not booked one.
 *
 * Keyed on the section, so it is the SAME room the student portal's Live Classes
 * button opens — a link shared from here drops the recipient in beside students
 * who joined from their own portal. A class with no section falls back to its
 * own id, which still gives everyone holding that one link a shared room.
 *
 * Jitsi needs no account, no credential and no booking call, which is exactly
 * why it can stand in: unlike a fabricated Zoom number, this URL genuinely opens
 * a working room the moment it is clicked.
 */
export function builtInRoom(row: { id: string; section_id?: string | null }) {
  const room = row.section_id ? `skolar-live-${row.section_id}` : `skolar-class-${row.id}`;
  return `https://meet.jit.si/${encodeURIComponent(room)}`;
}

/**
 * The URL to hand out for one class, best available first.
 *
 * A link entered by hand wins, then the meeting Zoom booked, then the built-in
 * room. Nothing is ever fabricated: the placeholder zoom.us numbers this module
 * once generated were links that always failed, which is worse than no link —
 * the fallback below is a room that actually opens.
 */
export function meetingLink(row: {
  id: string; section_id?: string | null;
  manual_link?: string | null; zoom_join_url?: string | null;
}) {
  return row.manual_link?.trim() || row.zoom_join_url?.trim() || builtInRoom(row);
}

/** Where a class's link came from — worth saying, since they behave differently. */
export function linkNote(row: { manual_link?: string | null; zoom_status?: ZoomStatus; zoom_error?: string | null }) {
  if (row.manual_link?.trim()) return "Entered by hand.";
  if (row.zoom_status === "booked") return "Booked on Zoom.";
  if (row.zoom_status === "error") {
    return `Zoom booking failed, so this is the built-in room. ${row.zoom_error ?? ""}`.trim();
  }
  return "Built-in video room — connect a Zoom account to book Zoom meetings instead.";
}

/** True when the link is the fallback rather than a booked Zoom meeting. */
export function isBuiltInRoom(row: { manual_link?: string | null; zoom_join_url?: string | null }) {
  return !row.manual_link?.trim() && !row.zoom_join_url?.trim();
}

export type ClassStatus = "scheduled" | "ongoing" | "completed";

export const STATUS_LABEL: Record<ClassStatus, string> = {
  scheduled: "Scheduled",
  ongoing: "Ongoing",
  completed: "Completed",
};

export const STATUS_BADGE: Record<ClassStatus, string> = {
  scheduled: "bg-sky-50 text-sky-700",
  ongoing: "bg-emerald-50 text-emerald-700",
  completed: "bg-slate-100 text-slate-600",
};

/**
 * A class's window as real Date objects, or null when either end is missing.
 *
 * `new Date("2026-08-20T12:30")` — no zone suffix — is parsed as LOCAL time,
 * which is what a school means by "12:30". Appending a Z would shift every class
 * by the machine's offset and make an afternoon class read as morning.
 */
export function classWindow(row: { class_date: string; start_time: string; end_time: string }) {
  if (!row.class_date || !row.start_time || !row.end_time) return null;
  const start = new Date(`${row.class_date}T${row.start_time.slice(0, 5)}`);
  const end = new Date(`${row.class_date}T${row.end_time.slice(0, 5)}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return { start, end };
}

/**
 * Where a class sits relative to `now`. Derived, never stored — a stored status
 * would need something to keep writing it, and would be wrong in between.
 */
export function classStatus(
  row: { class_date: string; start_time: string; end_time: string },
  now: Date = new Date(),
): ClassStatus {
  const win = classWindow(row);
  if (!win) return "scheduled";
  if (now < win.start) return "scheduled";
  if (now > win.end) return "completed";
  return "ongoing";
}

/** "14:30" or "14:30:00" -> "02:30 PM", whatever the browser's locale does. */
export function fmtClassTime(t: string) {
  const [h, m] = (t || "").split(":");
  const hh = Number(h);
  const mm = Number(m);
  if (!Number.isInteger(hh) || !Number.isInteger(mm)) return t || "—";
  const suffix = hh < 12 ? "AM" : "PM";
  const hour = hh % 12 === 0 ? 12 : hh % 12;
  return `${String(hour).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${suffix}`;
}

export function fmtClassDate(d: string) {
  if (!d) return "—";
  try {
    return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  } catch { return d; }
}

/**
 * How a live-classroom class reads in a list, from the server's own status:
 * the badge, and what its button says. Live classes come first.
 */
export function classroomState(r: Pick<OnlineClassRow, "status" | "recording_status">): {
  label: string; badge: string; action: string; hot: boolean; rank: number;
} {
  switch (r.status) {
    case "live":
      return { label: "Live now", badge: "bg-rose-50 text-rose-700", action: "Join", hot: true, rank: 0 };
    case "ended":
      return r.recording_status === "ready"
        ? { label: "Ended", badge: "bg-slate-100 text-slate-600", action: "Watch recording", hot: false, rank: 2 }
        : { label: "Ended", badge: "bg-slate-100 text-slate-600", action: "Details", hot: false, rank: 2 };
    case "cancelled":
      return { label: "Cancelled", badge: "bg-slate-100 text-slate-500", action: "Details", hot: false, rank: 3 };
    default:
      return { label: "Scheduled", badge: "bg-sky-50 text-sky-700", action: "Open", hot: false, rank: 1 };
  }
}

/**
 * How any class reads in a family's list at `now`: live, still to come, or over.
 *
 * A live-classroom class goes by the server's status, which moves only when
 * somebody starts or ends the room, so one nobody opened would read Scheduled
 * days later; once its time has gone it reads Ended. A Zoom or pasted link has
 * no room to report on and goes by the clock alone, and `open` is false once it
 * is over: the link of a finished meeting leads nowhere (PP-082).
 */
export function listedClassState(
  r: Pick<OnlineClassRow, "platform" | "status" | "recording_status" | "class_date" | "start_time" | "end_time">,
  now: Date = new Date(),
): { label: string; badge: string; action: string; hot: boolean; rank: number; open: boolean } {
  const clock = classStatus(r, now);
  const ended = { label: "Ended", badge: STATUS_BADGE.completed, hot: false, rank: 2, open: false };
  if (r.platform === "classroom") {
    const state = classroomState(r);
    return state.rank === 1 && clock === "completed"
      ? { ...ended, action: "Details", open: true }
      : { ...state, open: true };
  }
  if (clock === "completed") return { ...ended, action: "Open link" };
  return clock === "ongoing"
    ? { label: "On now", badge: STATUS_BADGE.ongoing, action: "Open link", hot: true, rank: 0, open: true }
    : { label: "Scheduled", badge: STATUS_BADGE.scheduled, action: "Open link", hot: false, rank: 1, open: true };
}
