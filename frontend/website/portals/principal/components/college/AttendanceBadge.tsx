import type { AttendanceStanding, CourseAttendance } from "@skolar/api";

export const STANDING: Record<AttendanceStanding, { label: string; tone: string }> = {
  none: { label: "No classes yet", tone: "bg-slate-100 text-slate-500" },
  ok: { label: "Eligible", tone: "bg-emerald-50 text-emerald-700" },
  condoned: { label: "Condoned", tone: "bg-sky-50 text-sky-700" },
  condonable: { label: "Short", tone: "bg-amber-50 text-amber-700" },
  detained: { label: "Detained", tone: "bg-rose-50 text-rose-700" },
  exempt: { label: "Backlog", tone: "bg-slate-100 text-slate-500" },
};

/** A student's attendance in one course, against the minimum-attendance rule. */
export function AttendanceBadge({ a, compact = false }: { a: CourseAttendance | null | undefined; compact?: boolean }) {
  if (!a) return <span className="text-xs text-slate-300">—</span>;
  const s = STANDING[a.status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${s.tone}`}
      title={`${a.attended} of ${a.held} hours${a.condoned_reason ? ` · condoned: ${a.condoned_reason}` : ""}`}>
      {a.percent === null ? (compact ? "—" : s.label) : `${a.percent}%`}{!compact && a.percent !== null ? ` · ${s.label}` : ""}
    </span>
  );
}
