"use client";

import {
  BookOpen, CalendarDays, Clock, FileText, GraduationCap, IdCard, MapPin,
  Network, School, StickyNote, User, UserRound,
} from "lucide-react";
import {
  CodeSlot, Crest, PhotoBox, fmtDate, fmtTime, instructionList, weekday,
  type TicketTemplateProps,
} from "./shared";

const NAVY = "#132a5e";

/**
 * Branded admit card — school letterhead, ticket number in a navy plate, iconed
 * identity rows, photo/QR/roll block, a detail strip per paper, instructions
 * beside the office-use and note boxes, three signature lines and a footer bar.
 */
export function BrandedHallTicket({ ticket, school, showSchedule = true }: TicketTemplateProps) {
  const rows: { icon: typeof User; label: string; value: string }[] = [
    { icon: User, label: "Candidate's Name", value: ticket.student_name ?? "—" },
    { icon: UserRound, label: "Father's / Guardian's Name", value: ticket.guardian_name ?? "—" },
    { icon: IdCard, label: "Roll Number", value: ticket.roll_no ?? "—" },
    { icon: FileText, label: "Registration Number", value: ticket.admission_no ?? "—" },
    { icon: GraduationCap, label: "Course / Class", value: ticket.class_name ?? "—" },
    { icon: Network, label: "Branch / Stream", value: ticket.section ? `Section ${ticket.section}` : "—" },
    { icon: BookOpen, label: "Examination", value: ticket.exam },
    { icon: CalendarDays, label: "Semester / Year", value: ticket.semester || "—" },
  ];

  return (
    <div className="hall-ticket break-inside-avoid overflow-hidden rounded-xl border-2 bg-white" style={{ borderColor: NAVY }}>
      {/* Letterhead */}
      <div className="flex items-center gap-4 px-5 py-4">
        <Crest className="h-16 w-16 shrink-0" />
        <div className="min-w-0">
          <p className="text-2xl font-extrabold leading-tight tracking-tight" style={{ color: NAVY }}>{school.name}</p>
          {school.address && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-700"><MapPin className="h-3.5 w-3.5 text-amber-500" /> {school.address}</p>
          )}
          {school.website && (
            <p className="flex items-center gap-1.5 text-xs text-ink-700"><School className="h-3.5 w-3.5" style={{ color: NAVY }} /> {school.website}</p>
          )}
        </div>

        <div className="flex-1 text-center">
          <h1 className="font-serif text-4xl font-extrabold leading-none tracking-tight" style={{ color: NAVY }}>EXAM HALL TICKET</h1>
          <div className="mx-auto mt-2 w-fit px-10 py-1.5 text-sm font-bold tracking-[0.2em] text-white" style={{ backgroundColor: NAVY }}>
            ADMIT CARD
          </div>
        </div>

        <div className="w-60 shrink-0 overflow-hidden rounded border" style={{ borderColor: NAVY }}>
          <p className="py-1 text-center text-xs font-bold uppercase tracking-wide text-white" style={{ backgroundColor: NAVY }}>Hall Ticket No.</p>
          <p className="py-1.5 text-center text-lg font-extrabold tracking-wide text-red-600">{ticket.hall_ticket_no || "—"}</p>
          <CodeSlot value={ticket.hall_ticket_no} className="mx-2 mb-2 h-9 rounded-none border-x-0 border-b-0 border-t" />
        </div>
      </div>

      {/* Identity + photo/QR/roll */}
      <div className="mx-3 flex gap-4 rounded-lg bg-slate-50/70 p-4">
        <div className="min-w-0 flex-1 divide-y divide-slate-200">
          {rows.map(({ icon: Icon, label, value }) => (
            <div key={label} className="flex items-center gap-3 py-2">
              <Icon className="h-4 w-4 shrink-0" style={{ color: NAVY }} />
              <span className="w-56 shrink-0 text-[13px] font-bold uppercase tracking-wide" style={{ color: NAVY }}>{label}</span>
              <span className="shrink-0 text-slate-400">:</span>
              <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink-800">{value}</span>
            </div>
          ))}
        </div>

        <div className="flex w-64 shrink-0 gap-3">
          <div className="flex-1">
            <div className="rounded border-2 border-dashed border-slate-300 p-1.5">
              <PhotoBox url={ticket.photo_url} className="h-40 w-full rounded" />
            </div>
            <p className="mt-1 text-center text-sm font-bold" style={{ color: NAVY }}>PHOTO</p>
            <p className="text-center text-[11px] text-slate-500">(Passport Size)</p>
          </div>
          <div className="flex w-28 flex-col gap-2">
            <CodeSlot value={ticket.hall_ticket_no} label="scan code" className="h-24 rounded" />
            <div className="overflow-hidden rounded border" style={{ borderColor: NAVY }}>
              <p className="py-0.5 text-center text-[10px] font-bold uppercase tracking-wide text-white" style={{ backgroundColor: NAVY }}>Roll Number</p>
              <p className="py-1 text-center text-sm font-extrabold text-ink-900">{ticket.roll_no ?? "—"}</p>
            </div>
            <div className="rounded border border-slate-300 px-1 pb-1 pt-4 text-center">
              <p className="border-t border-slate-300 pt-1 text-[10px] font-semibold text-ink-700">Candidate&apos;s Signature</p>
            </div>
          </div>
        </div>
      </div>

      {/* Exam detail strip — one row per paper */}
      {showSchedule && (
        <div className="mx-3 mt-3 overflow-hidden rounded-lg" style={{ backgroundColor: "#f1f5fb" }}>
          {ticket.papers.length === 0 ? (
            <p className="py-5 text-center text-sm text-slate-400">No datesheet published for this exam.</p>
          ) : ticket.papers.map((p, i) => (
            <div key={i} className="grid grid-cols-2 items-center gap-4 border-b border-white px-4 py-3 last:border-0 lg:grid-cols-5">
              <Detail icon={CalendarDays} label="Exam Date" value={fmtDate(p.paper_date)} sub={weekday(p.paper_date) && `(${weekday(p.paper_date)})`} note={p.subject} />
              <Detail icon={Clock} label="Exam Time" value={`${fmtTime(p.start_time)} – ${fmtTime(p.end_time)}`} />
              <Detail icon={Clock} label="Reporting Time" value={fmtTime(p.reporting_time)} />
              <Detail icon={MapPin} label="Exam Center Code" value={p.room ?? "—"} />
              <Detail icon={School} label="Exam Center" value={ticket.exam_center ?? school.name} sub={school.address ?? undefined} />
            </div>
          ))}
        </div>
      )}

      {/* Instructions · office use · note */}
      <div className="grid gap-3 px-3 py-3 lg:grid-cols-[1.5fr_1fr_0.9fr]">
        <div className="rounded border border-slate-200">
          <p className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-white" style={{ backgroundColor: NAVY }}>
            Important Instructions for Candidates
          </p>
          <ol className="list-decimal space-y-1 px-3 py-2.5 pl-8 text-[12px] leading-relaxed text-slate-700">
            {instructionList(ticket).map((t, i) => <li key={i}>{t}</li>)}
          </ol>
        </div>

        <div className="rounded border border-dashed border-slate-400 p-3">
          <p className="text-center text-xs font-bold uppercase tracking-wide" style={{ color: NAVY }}>— For Office Use Only —</p>
          <div className="mt-3 space-y-2.5 text-[13px]">
            <div className="flex items-baseline gap-2"><span className="w-20 text-slate-700">Verified By</span><span>:</span><span className="flex-1 border-b border-slate-400">&nbsp;</span></div>
            <div className="flex items-baseline gap-2"><span className="w-20 text-slate-700">Date</span><span>:</span><span className="flex-1 border-b border-slate-400">&nbsp;</span></div>
          </div>
          <p className="mx-auto mt-5 w-44 border-t border-slate-400 pt-1 text-center text-xs font-semibold" style={{ color: NAVY }}>Authorized Signature &amp; Seal</p>
        </div>

        <div className="rounded p-3" style={{ backgroundColor: "#eef3fb" }}>
          <span className="inline-flex items-center gap-1.5 rounded bg-white/80 px-2 py-0.5 text-xs font-bold uppercase tracking-wide" style={{ color: NAVY }}>
            <StickyNote className="h-3.5 w-3.5" /> Note
          </span>
          <p className="mt-2 text-[12px] leading-relaxed text-slate-700">
            This hall ticket is valid only for the above mentioned examination. Please keep it safe.
          </p>
        </div>
      </div>

      {/* Signature lines */}
      <div className="grid grid-cols-3 gap-4 px-6 pb-3">
        {["Candidate's Signature", "Invigilator's Signature", "Controller of Examinations"].map((s) => (
          <p key={s} className="mx-auto w-full max-w-[15rem] border-t border-slate-500 pt-1 text-center text-[13px] font-bold" style={{ color: NAVY }}>{s}</p>
        ))}
      </div>

      {/* Footer bar */}
      <div className="flex items-center gap-4 px-5 py-2.5 text-[11px] font-bold uppercase tracking-wide text-white" style={{ backgroundColor: NAVY }}>
        <span>Please check all details carefully.</span>
        <span className="hidden h-4 w-px bg-white/40 sm:block" />
        <span className="hidden sm:block">In case of any discrepancy, contact the examination cell immediately.</span>
        <span className="ml-auto font-serif text-base font-semibold normal-case italic tracking-normal">All the Best!</span>
      </div>
    </div>
  );
}

function Detail({
  icon: Icon, label, value, sub, note,
}: {
  icon: typeof Clock; label: string; value: string; sub?: string; note?: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: NAVY }}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: NAVY }}>{label}</p>
        <p className="text-[13px] font-bold text-ink-900">{value}</p>
        {sub && <p className="text-[11px] text-ink-700">{sub}</p>}
        {note && <p className="text-[11px] font-medium text-slate-500">{note}</p>}
      </div>
    </div>
  );
}
