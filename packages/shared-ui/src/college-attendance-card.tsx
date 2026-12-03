/**
 * A college student's attendance in each course of the current semester, against the minimum-attendance rule,
 * so a shortage is seen while there is still time to make it up. Read-only; the data is passed in.
 */

export interface AttendanceCardData {
  semester_no: number | null;
  rule: { minimum: number; condonable_from: number; enforce: boolean };
  courses: Array<{ code: string; title: string; held: number; attended: number; percent: number | null; status: string; blocked: boolean }>;
}

const LABEL: Record<string, { text: string; tone: string; bar: string }> = {
  none: { text: "No classes yet", tone: "text-slate-500", bar: "bg-slate-300" },
  ok: { text: "Eligible", tone: "text-emerald-700", bar: "bg-emerald-500" },
  condoned: { text: "Shortage condoned", tone: "text-sky-700", bar: "bg-sky-500" },
  condonable: { text: "Short: may be condoned", tone: "text-amber-700", bar: "bg-amber-500" },
  detained: { text: "Detained", tone: "text-rose-700", bar: "bg-rose-500" },
  exempt: { text: "Backlog attempt", tone: "text-slate-500", bar: "bg-slate-300" },
};

export function CollegeAttendanceCard({ data }: { data: AttendanceCardData }) {
  if (!data.semester_no || data.courses.length === 0) return null;
  const { minimum } = data.rule;
  const short = data.courses.filter((c) => c.status === "condonable" || c.status === "detained");
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-ink-900">Attendance · semester {data.semester_no}</h2>
        <p className="text-xs text-slate-500">At least {minimum}% in each course{data.rule.enforce ? " to sit its end-semester exam" : ""}</p>
      </div>
      {short.length > 0 && data.rule.enforce && (
        <p className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
          Below {minimum}% in {short.map((c) => c.code).join(", ")}. Unless the college condones it, the exam in {short.length > 1 ? "these courses" : "this course"} cannot be taken.
        </p>
      )}
      <ul className="space-y-3">
        {data.courses.map((c) => {
          const l = LABEL[c.status] ?? LABEL.none!;
          return (
            <li key={c.code}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-ink-800"><b className="font-mono text-xs">{c.code}</b> {c.title}</span>
                <span className="shrink-0 tabular-nums"><b className="text-ink-900">{c.percent === null ? "—" : `${c.percent}%`}</b> <span className={`text-xs ${l.tone}`}>{l.text}</span></span>
              </div>
              <div className="relative mt-1.5 h-2 rounded-full bg-slate-100" title={`${c.attended} of ${c.held} hours`}>
                <div className={`h-2 rounded-full ${l.bar}`} style={{ width: `${Math.min(100, c.percent ?? 0)}%` }} />
                <div className="absolute inset-y-[-3px] w-px bg-slate-400" style={{ left: `${minimum}%` }} aria-hidden />
              </div>
              <p className="mt-0.5 text-xs text-slate-400">{c.attended} of {c.held} hours</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
