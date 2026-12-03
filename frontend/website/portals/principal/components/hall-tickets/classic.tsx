"use client";

import {
  Crest, PhotoBox, fmtDate, fmtTime, instructionList, type TicketTemplateProps,
} from "./shared";

/**
 * Classic admit card — navy on white, crest and title, ruled identity block,
 * one exam-detail strip, instructions beside an office-use box.
 *
 * Multi-paper exams get one strip row per subject; the design assumes a single
 * sitting, so the subject is added as the first column rather than repeating the
 * whole card.
 */
export function ClassicHallTicket({ ticket, school, showSchedule = true }: TicketTemplateProps) {
  const rows: [string, string][] = [
    ["Candidate's Name", ticket.student_name ?? ""],
    ["Father's / Guardian's Name", ticket.guardian_name ?? ""],
    ["Roll Number", ticket.roll_no ?? ""],
    ["Registration Number", ticket.admission_no ?? ""],
    ["Course / Class", ticket.class_name ?? ""],
    ["Branch / Stream", ticket.section ? `Section ${ticket.section}` : ""],
    ["Examination", ticket.exam],
    ["Semester / Year", ticket.semester || ""],
  ];

  return (
    <div className="hall-ticket break-inside-avoid border-2 border-[#1e3a8a] bg-white p-1">
      <div className="border border-[#1e3a8a]/40">
        {/* Header */}
        <div className="flex items-center gap-4 border-b-2 border-[#1e3a8a] px-5 py-4">
          <Crest className="h-16 w-16 shrink-0" />
          <div className="flex-1 text-center">
            <h1 className="font-serif text-3xl font-bold tracking-wide text-[#1e3a8a]">EXAM HALL TICKET</h1>
            <p className="mt-0.5 text-lg font-semibold text-[#1e3a8a]">(ADMIT CARD)</p>
            <div className="mx-auto mt-2 flex items-center justify-center gap-2">
              <span className="h-px w-24 bg-[#1e3a8a]/50" />
              <span className="h-1.5 w-1.5 rounded-full bg-[#1e3a8a]" />
              <span className="h-px w-24 bg-[#1e3a8a]/50" />
            </div>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{school.name}</p>
          </div>
          <div className="w-56 shrink-0 rounded-lg border border-[#1e3a8a] p-3 text-center">
            <p className="text-sm font-bold text-[#1e3a8a]">Hall Ticket No.</p>
            <p className="mt-3 border-t border-slate-400 pt-1 font-mono text-sm font-bold tracking-wider text-ink-900">
              {ticket.hall_ticket_no || "—"}
            </p>
          </div>
        </div>

        {/* Identity + photo */}
        <div className="flex gap-6 px-6 py-5">
          <div className="flex-1 space-y-2.5">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-baseline gap-3 text-[15px]">
                <span className="w-56 shrink-0 text-slate-700">{label}</span>
                <span className="shrink-0 text-slate-700">:</span>
                <span className="min-w-0 flex-1 border-b border-slate-400 pb-0.5 font-medium text-ink-900">{value || " "}</span>
              </div>
            ))}
          </div>
          <div className="w-40 shrink-0">
            <div className="rounded-lg border border-[#1e3a8a] p-2">
              <PhotoBox url={ticket.photo_url} className="h-36 w-full rounded" />
              <p className="mt-2 text-center text-sm font-semibold text-[#1e3a8a]">PHOTO</p>
              <p className="text-center text-xs text-slate-500">(Passport Size)</p>
            </div>
          </div>
        </div>

        {/* Exam detail strip */}
        {showSchedule && (
          <div className="mx-6 mb-5 overflow-hidden rounded-lg border border-[#1e3a8a]">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-[#1e3a8a]">
                  <th className="border-r border-[#1e3a8a]/30 px-3 py-2 text-center font-semibold">Subject</th>
                  <th className="border-r border-[#1e3a8a]/30 px-3 py-2 text-center font-semibold">Exam Date</th>
                  <th className="border-r border-[#1e3a8a]/30 px-3 py-2 text-center font-semibold">Exam Time</th>
                  <th className="border-r border-[#1e3a8a]/30 px-3 py-2 text-center font-semibold">Reporting Time</th>
                  <th className="border-r border-[#1e3a8a]/30 px-3 py-2 text-center font-semibold">Exam Center Code</th>
                  <th className="px-3 py-2 text-center font-semibold">Exam Center</th>
                </tr>
              </thead>
              <tbody>
                {ticket.papers.length === 0 ? (
                  <tr><td colSpan={6} className="px-3 py-5 text-center text-slate-400">No datesheet published for this exam.</td></tr>
                ) : ticket.papers.map((p, i) => (
                  <tr key={i} className="border-t border-[#1e3a8a]/20">
                    <td className="border-r border-[#1e3a8a]/20 px-3 py-2.5 text-center font-medium text-ink-900">{p.subject}</td>
                    <td className="border-r border-[#1e3a8a]/20 px-3 py-2.5 text-center text-slate-700">{fmtDate(p.paper_date)}</td>
                    <td className="border-r border-[#1e3a8a]/20 px-3 py-2.5 text-center text-slate-700">{fmtTime(p.start_time)} – {fmtTime(p.end_time)}</td>
                    <td className="border-r border-[#1e3a8a]/20 px-3 py-2.5 text-center text-slate-700">{fmtTime(p.reporting_time)}</td>
                    <td className="border-r border-[#1e3a8a]/20 px-3 py-2.5 text-center text-slate-700">{p.room ?? "—"}</td>
                    <td className="px-3 py-2.5 text-center text-slate-700">{ticket.exam_center ?? school.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Instructions + office use */}
        <div className="grid gap-5 px-6 pb-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="rounded-lg border border-[#1e3a8a]/40 p-3">
            <span className="inline-block bg-[#1e3a8a] px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-white">
              Instructions for Candidates
            </span>
            <ol className="mt-2.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-slate-700">
              {instructionList(ticket).map((t, i) => <li key={i}>{t}</li>)}
            </ol>
          </div>
          <div className="rounded-lg border border-dashed border-[#1e3a8a]/60 p-4">
            <p className="text-center text-sm font-semibold text-[#1e3a8a]">For Office Use Only</p>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-baseline gap-2"><span className="w-24 text-slate-700">Verified By</span><span>:</span><span className="flex-1 border-b border-slate-400">&nbsp;</span></div>
              <div className="flex items-baseline gap-2"><span className="w-24 text-slate-700">Date</span><span>:</span><span className="flex-1 border-b border-slate-400">&nbsp;</span></div>
            </div>
            <p className="mt-6 border-t border-slate-400 pt-1 text-center text-sm font-semibold text-[#1e3a8a]">Authorized Signature</p>
          </div>
        </div>

        {/* Signatures */}
        <div className="flex items-end justify-between px-6 pb-5 pt-2">
          <p className="w-56 border-t border-slate-500 pt-1 text-center text-sm font-bold text-[#1e3a8a]">Candidate&apos;s Signature</p>
          <p className="w-64 border-t border-slate-500 pt-1 text-center text-sm font-bold text-[#1e3a8a]">Controller of Examinations</p>
        </div>
      </div>
    </div>
  );
}
