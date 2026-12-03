"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChevronDown, Loader2, Printer } from "lucide-react";
import { Card, ErrorState, PageHeader } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { HALL_TICKET_TEMPLATES, templateById } from "@principal/components/hall-tickets";
import { useAuth } from "@principal/lib/auth";
import { printIsolated } from "@principal/lib/print";
import { compareClasses } from "@principal/lib/class-order";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Gap left between two tickets on the printed page, in millimetres. */
const MARGINS = ["0", "5", "10", "15", "20"];

function Sel({ value, onChange, options, placeholder, disabled }: {
  value: string; onChange: (v: string) => void;
  options: { id: string; name: string }[]; placeholder: string; disabled?: boolean;
}) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${inp} appearance-none pr-9 disabled:bg-slate-50 disabled:text-slate-400 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.id} value={o.id} className="text-ink-800">{o.name}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function HallTicketPage() {
  const [toast, notify] = useToast();
  const { activeSchool } = useAuth();

  const [sessionId, setSessionId] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [examId, setExamId] = useState("");
  const [scheduleInclude, setScheduleInclude] = useState(true);
  const [margin, setMargin] = useState("10");
  const [templateId, setTemplateId] = useState<string>(HALL_TICKET_TEMPLATES[0].id);
  const [q, setQ] = useState("");

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const years = useMemo(() => (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, name: y.is_current ? `${y.name} (current)` : y.name })), [yearsQ.data]);
  const classes = useMemo(
    () => [...(classesQ.data?.items ?? [])].sort(compareClasses).map((c) => ({ id: c.id, name: c.name })),
    [classesQ.data],
  );
  const sections = useMemo(
    () => (sectionsQ.data?.items ?? []).filter((s) => !classId || s.class_id === classId).map((s) => ({ id: s.id, name: `Section ${s.name}` })),
    [sectionsQ.data, classId],
  );

  const examsQ = useQuery({
    queryKey: ["exams", sectionId, sessionId],
    queryFn: () => api.formalExams({ section_id: sectionId, academic_year_id: sessionId || undefined }),
    enabled: !!sectionId,
  });
  const exams = useMemo(() => (examsQ.data?.items ?? []).map((e) => ({ id: e.id, name: e.name })), [examsQ.data]);

  // The roster behind the student picker — the box used to be free text, so a
  // typo silently produced "no students match" with nothing to correct against.
  const rosterQ = useQuery({ queryKey: ["roster", sectionId], queryFn: () => api.students(sectionId), enabled: !!sectionId });
  const roster = useMemo(
    () => (rosterQ.data?.items ?? [])
      .map((st) => ({
        id: st.id,
        name: `${st.first_name} ${st.last_name ?? ""}`.trim() + (st.roll_no ? ` · Roll ${st.roll_no}` : ""),
        admission_no: st.admission_no,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [rosterQ.data],
  );

  const ticketsQ = useQuery({ queryKey: ["hall-tickets", examId], queryFn: () => api.hallTickets(examId), enabled: !!examId });
  const tickets = useMemo(() => {
    const all = ticketsQ.data ?? [];
    if (!q) return all;
    // The picker's value is the student's admission number, which is what the
    // ticket carries — matching on that rather than on a typed name.
    const picked = roster.find((r) => r.id === q);
    return picked ? all.filter((t) => t.admission_no === picked.admission_no) : all;
  }, [ticketsQ.data, q, roster]);

  // The letterhead the branded template prints. Address and website aren't on
  // the membership record yet, so they stay blank until school settings carry them.
  const school = {
    name: activeSchool?.school_name ?? "School",
    address: null as string | null,
    website: null as string | null,
  };

  return (
    <div className="w-full space-y-6">
      {/* Only the tickets go on paper. They flow down the page, never split
          across a page break, and sit the chosen number of millimetres apart —
          the "Margin Between 2 Hall Ticket" setting. (A forced page break per
          ticket used to make that setting a no-op: nothing followed a ticket on
          its page for the gap to separate it from.) */}
      {/* Printing goes through the shell's print isolation (lib/print), so the
          tickets start at the top of the sheet instead of where the app shell
          left them. They are laid out at the width they were designed at on
          screen and scaled to the A4 column, so a ticket keeps its design and
          fits one page; hiding the rest of the page while it still took up
          space spread one ticket over three pages (Principal BUG-84). */}
      <style>{`@media print {
        @page { size: A4; margin: 10mm; }
        body.print-isolate .print-root.hall-tickets { display: block !important; width: 1000px !important; zoom: 0.72; }
        .hall-ticket { break-inside: avoid; page-break-inside: avoid; margin: 0 0 ${margin}mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }`}</style>

      <PageHeader title="Admit Cards" />

      <Card className="print:hidden">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          Hall Ticket Print
          <span className="ml-2 text-sm font-normal text-slate-400">[This process may take several time to process student images]</span>
        </h2>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Lbl req>Session</Lbl>
            <Sel value={sessionId} onChange={(v) => { setSessionId(v); setExamId(""); }} options={years} placeholder="Select…" />
          </div>
          <div>
            <Lbl req>Class</Lbl>
            <Sel value={classId} onChange={(v) => { setClassId(v); setSectionId(""); setExamId(""); setQ(""); }} options={classes} placeholder="Select…" />
          </div>
          <div>
            <Lbl req>Section</Lbl>
            <Sel value={sectionId} onChange={(v) => { setSectionId(v); setExamId(""); setQ(""); }} options={sections} placeholder={classId ? "Select…" : "Pick a class first"} disabled={!classId} />
          </div>
          <label className="inline-flex h-11 cursor-pointer items-center gap-2 self-end text-sm font-medium text-slate-700">
            <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${scheduleInclude ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
              {scheduleInclude && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
            </span>
            <input type="checkbox" checked={scheduleInclude} onChange={() => setScheduleInclude((v) => !v)} className="sr-only" />
            Schedule Include
          </label>

          <div>
            <Lbl>Margin Between 2 Hall Ticket</Lbl>
            <Sel value={margin} onChange={setMargin} options={MARGINS.map((m) => ({ id: m, name: m }))} placeholder="Select…" />
          </div>
          <div>
            <Lbl req>Exam</Lbl>
            <Sel value={examId} onChange={setExamId} options={exams} placeholder={!sectionId ? "Pick a section first" : examsQ.isError ? "Couldn't load exams" : exams.length ? "Select…" : "No exams for this section"} disabled={!sectionId} />
          </div>
          <div>
            <Lbl>Template</Lbl>
            <Sel value={templateId} onChange={setTemplateId} options={HALL_TICKET_TEMPLATES.map((t) => ({ id: t.id, name: t.name }))} placeholder="Select…" />
          </div>
          <div>
            <Lbl>Student</Lbl>
            <Sel
              value={q}
              onChange={setQ}
              options={roster.map((r) => ({ id: r.id, name: r.name }))}
              placeholder={!sectionId ? "Pick a section first" : rosterQ.isLoading ? "Loading…" : roster.length ? "All students" : "No students in this section"}
              disabled={!sectionId}
            />
          </div>
          <div className="flex items-end">
            <button
              onClick={() => { if (!tickets.length) return notify("Nothing to print"); printIsolated(); }}
              disabled={!examId}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" /> Print {tickets.length ? `(${tickets.length})` : ""}
            </button>
          </div>
        </div>

        {!scheduleInclude && (
          <p className="mt-4 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-ink-700">
            The datesheet is left off the ticket — students get the identity block only.
          </p>
        )}
      </Card>

      {!examId ? (
        <Card className="print:hidden"><p className="py-12 text-center text-sm text-slate-400">Pick an exam to build its hall tickets.</p></Card>
      ) : ticketsQ.isError ? (
        // Never fold a failed request into "no results" — the two look the same
        // on screen and mean completely different things.
        <div className="print:hidden">
          <ErrorState message={`Couldn't build the hall tickets: ${ticketsQ.error instanceof Error ? ticketsQ.error.message : "the server rejected the request"}. If this module was just deployed, the backend may still be running the previous build.`} />
        </div>
      ) : ticketsQ.isLoading ? (
        <Card className="print:hidden"><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Building tickets…</p></Card>
      ) : tickets.length === 0 ? (
        <Card className="print:hidden"><p className="py-12 text-center text-sm text-slate-400">{q ? "That student has no ticket for this exam." : "This section has no students enrolled."}</p></Card>
      ) : (
        <div className="hall-tickets print-root grid" style={{ rowGap: `${margin}mm` }} data-testid="hall-tickets" data-margin={margin}>
          {tickets.map((t) => {
            const Template = templateById(templateId);
            return (
              <Template
                key={`${t.admission_no}-${t.roll_no}`}
                ticket={t}
                school={school}
                showSchedule={scheduleInclude}
              />
            );
          })}
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
