"use client";

import { Award, CalendarCheck, FileCheck2, GraduationCap, History, Sparkles, Star } from "lucide-react";
import type { ReactNode } from "react";

/** The shape of GET /api/erp/students/{id}/portfolio. Declared here rather than imported from @skolar/api, so this
 * package stays free of the API client (as holiday-calendar and attachment-viewer are). */
export interface StudentPortfolio {
  student: { id: string; name: string; admission_no: string; class_name: string | null; section_name: string | null; gender: string | null; date_of_birth: string | null; status: string; photo: string | null };
  history: Array<{ session: string | null; class_name: string | null; section_name: string | null; status: string; enrolled_on: string | null; left_on: string | null }>;
  attendance: Array<{ session: string; days: number; present: number; late: number; absent: number; percent: number }>;
  exams: Array<{
    exam_id: string; name: string; term: string | null; date: string | null; percentage: number; grade: string | null; rank: number | null; of: number; passed: boolean; published: boolean;
    subjects: Array<{ subject: string; marks: number | null; max: number; grade: string | null; absent: boolean }>;
  }>;
  achievements: Array<{ kind: string; title: string; category: string | null; points: number | null; date: string | null; note: string | null }>;
  activities: Array<{ kind: string; title: string; category: string | null; points: number | null; date: string | null; note: string | null }>;
  ratings: Array<{ category: string; average: number; count: number; latest_term: string | null }>;
  documents: { verified: number; on_file: number };
}

/**
 * One student's portfolio: class history, attendance each session, every formal exam with its standing, the
 * achievements and activities on record, and the teachers' ratings. Shared by the principal's and the parents'
 * pages, and laid out to print on A4.
 */

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w.charAt(0)).slice(0, 2).join("").toUpperCase();
const RATING_LABEL: Record<string, string> = { academics: "Academics", sports: "Sports", co_curricular: "Co-curricular", behaviour: "Behaviour" };

function Section({ icon, title, children, empty }: { icon: ReactNode; title: string; children: ReactNode; empty?: string | false }) {
  return (
    <section className="break-inside-avoid rounded-2xl border border-slate-100 bg-white p-5 shadow-sm print:shadow-none">
      <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-ink-900">
        <span className="text-brand-600">{icon}</span> {title}
      </h2>
      {empty ? <p className="text-sm text-slate-400">{empty}</p> : children}
    </section>
  );
}

export function StudentPortfolioView({ data, school }: { data: StudentPortfolio; school?: string }) {
  const s = data.student;
  const best = [...data.exams].sort((a, b) => b.percentage - a.percentage)[0];
  const avg = data.exams.length ? data.exams.reduce((t, e) => t + e.percentage, 0) / data.exams.length : null;
  const att = data.attendance.length ? data.attendance[data.attendance.length - 1] : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm print:shadow-none">
        {s.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.photo} alt="" className="h-20 w-20 rounded-2xl object-cover" />
        ) : (
          // Two initials, as every other avatar in the portals (Parent BUG-039).
          <div className="grid h-20 w-20 place-items-center rounded-2xl bg-brand-50 text-2xl font-bold text-brand-700">{initials(s.name)}</div>
        )}
        <div className="min-w-0 flex-1">
          {school && <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{school} · Student Portfolio</p>}
          <h1 className="text-2xl font-bold text-ink-900">{s.name}</h1>
          <p className="text-sm text-slate-500">
            {[s.class_name && `${s.class_name}${s.section_name ? ` - ${s.section_name}` : ""}`, `Adm. no. ${s.admission_no}`, s.date_of_birth && `Born ${day(s.date_of_birth)}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          {[
            ["Exams", String(data.exams.length)],
            ["Average", avg !== null ? `${avg.toFixed(1)}%` : "—"],
            ["Attendance", att ? `${att.percent}%` : "—"],
            ["Achievements", String(data.achievements.length)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-slate-400">{k}</dt>
              <dd className="text-lg font-bold text-ink-900">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section icon={<GraduationCap className="h-4 w-4" />} title="Exams" empty={!data.exams.length && "No exam results yet."}>
          <ul className="space-y-3">
            {data.exams.map((e) => (
              <li key={e.exam_id} className="rounded-xl bg-slate-50 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-ink-900">
                    {e.name}
                    {e === best && data.exams.length > 1 && <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">Best</span>}
                  </p>
                  <p className="text-sm">
                    <b className="text-ink-900">{e.percentage}%</b>
                    {e.grade && <span className="text-slate-500"> · {e.grade}</span>}
                    {e.rank && <span className="text-slate-500"> · rank {e.rank} of {e.of}</span>}
                  </p>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {e.subjects.map((x) => `${x.subject} ${x.absent ? "absent" : x.marks !== null ? `${x.marks}/${x.max}` : "—"}`).join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </Section>

        <Section icon={<CalendarCheck className="h-4 w-4" />} title="Attendance" empty={!data.attendance.length && "No attendance recorded yet."}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-400">
                <th className="py-1">Session</th><th className="py-1 text-right">Days</th><th className="py-1 text-right">Present</th><th className="py-1 text-right">Absent</th><th className="py-1 text-right">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {data.attendance.map((a) => (
                <tr key={a.session}>
                  <td className="py-1.5 font-medium text-ink-800">{a.session}</td>
                  <td className="py-1.5 text-right tabular-nums">{a.days}</td>
                  <td className="py-1.5 text-right tabular-nums">{a.present + a.late}</td>
                  <td className="py-1.5 text-right tabular-nums">{a.absent}</td>
                  <td className={`py-1.5 text-right font-semibold tabular-nums ${a.percent < 75 ? "text-rose-600" : "text-ink-900"}`}>{a.percent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section icon={<Award className="h-4 w-4" />} title="Achievements" empty={!data.achievements.length && "No achievements recorded yet."}>
          <ul className="space-y-2">
            {data.achievements.map((a, i) => (
              <li key={i} className="text-sm">
                <p className="font-medium text-ink-900">{a.title}</p>
                <p className="text-xs text-slate-500">{[a.category, day(a.date), a.points ? `${a.points} points` : null, a.note].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section icon={<Sparkles className="h-4 w-4" />} title="Activities" empty={!data.activities.length && "No activities recorded yet."}>
          <ul className="space-y-2">
            {data.activities.map((a, i) => (
              <li key={i} className="text-sm">
                <p className="font-medium text-ink-900">{a.title}</p>
                <p className="text-xs text-slate-500">{[a.category, day(a.date), a.note].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section icon={<Star className="h-4 w-4" />} title="Teachers' ratings" empty={!data.ratings.length && "No ratings yet."}>
          <ul className="grid grid-cols-2 gap-3">
            {data.ratings.map((r) => (
              <li key={r.category} className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{RATING_LABEL[r.category] ?? r.category}</p>
                {/* Out of 10, as Assessment shows the same ratings (Parent BUG-037). */}
                <p className="text-lg font-bold text-ink-900">{(r.average * 2).toFixed(1)} <span className="text-xs font-normal text-slate-400">/ 10 from {r.count}</span></p>
              </li>
            ))}
          </ul>
        </Section>

        <Section icon={<History className="h-4 w-4" />} title="Class history" empty={!data.history.length && "No enrollment history recorded."}>
          <ol className="space-y-1.5 text-sm">
            {data.history.map((h, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="font-medium text-ink-800">{h.session ?? "—"}: {h.class_name ?? "—"}{h.section_name ? ` - ${h.section_name}` : ""}</span>
                <span className="text-xs capitalize text-slate-500">{h.status}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <FileCheck2 className="h-3.5 w-3.5" /> {data.documents.verified} of {data.documents.on_file} documents verified
          </p>
        </Section>
      </div>
    </div>
  );
}
