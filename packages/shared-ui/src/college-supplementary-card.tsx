import { CalendarClock } from "lucide-react";

/** The supplementary exams a college student is registered for: their outstanding courses' re-exam sittings. */
export interface SupplementarySitting {
  id: string; session: string; code: string; title: string; exam_date: string; start_time: string | null; end_time: string | null; venue: string | null;
}

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

export function CollegeSupplementaryCard({ sittings }: { sittings: SupplementarySitting[] }) {
  if (!sittings.length) return null;
  return (
    <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-5">
      <h2 className="flex items-center gap-2 text-base font-bold text-ink-900"><CalendarClock className="h-5 w-5 text-amber-600" /> Supplementary exams</h2>
      <p className="mt-0.5 text-xs text-slate-500">Re-exams for courses still to clear. Internal marks are carried over; only the exam is taken again.</p>
      <ul className="mt-3 divide-y divide-amber-100 text-sm">
        {sittings.map((s) => (
          <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
            <span className="text-ink-800"><b className="font-mono text-xs">{s.code}</b> {s.title}</span>
            <span className="text-slate-600">{day(s.exam_date)}{s.start_time ? ` · ${s.start_time}${s.end_time ? `–${s.end_time}` : ""}` : ""}{s.venue ? ` · ${s.venue}` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
