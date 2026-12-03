"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { api, type AcademicYear } from "@skolar/api";
import { AcademicList, type CrudField, type CrudColumn } from "@principal/components/AcademicList";
import { sessionNameProblem } from "@principal/lib/name-rules";

const fmtDate = (d?: string | null) => {
  if (!d) return "—";
  const t = new Date(d);
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** "2026-2027" for the session starting in 2026: three years back to three ahead. */
function sessionNames(): string[] {
  const y = new Date().getFullYear();
  return Array.from({ length: 7 }, (_, i) => `${y - 3 + i}-${y - 2 + i}`);
}

const COLUMNS: CrudColumn<AcademicYear>[] = [
  { key: "name", label: "Name" },
  { key: "code", label: "Session Code", render: (r) => r.code || "N/A" },
  { key: "created_at", label: "Create Date", render: (r) => fmtDate(r.created_at) },
  { key: "start_date", label: "Start Date", render: (r) => fmtDate(r.start_date) },
  { key: "end_date", label: "End Date", render: (r) => fmtDate(r.end_date) },
  { key: "is_current", label: "Active Session", render: (r) => (r.is_current ? "Yes" : "No") },
];

export default function Page() {
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const sessions = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);

  // The name is picked, not typed, so every session is named the same way. A
  // session saved earlier under another name stays on the list, so editing it
  // still shows its name.
  const nameOptions = useMemo(() => {
    const names = new Set(sessionNames());
    for (const s of sessions) names.add(s.name);
    return [...names].sort().map((n) => ({ value: n, label: n }));
  }, [sessions]);

  // "Timetable Session" is gone: nothing ever read it, so picking one changed
  // nothing. "Enabled" is gone for the same reason — no screen or report looked
  // at it — which leaves the one switch that does something: Active Session.
  const FIELDS: CrudField[] = [
    { key: "name", label: "Name", type: "select", required: true, options: nameOptions },
    { key: "code", label: "Session Code", placeholder: "Enter batch code" },
    { key: "start_date", label: "Start Date", type: "date", required: true },
    { key: "end_date", label: "End Date", type: "date", required: true },
    { key: "description", label: "Description", type: "textarea", placeholder: "Enter description" },
    { key: "is_current", label: "Active Session", type: "checkbox" },
  ];

  // Caught here so the form says what to change rather than sending it to fail.
  const validate = (v: Record<string, string>, editingId: string | null): string | null => {
    const name = (v.name ?? "").trim().toLowerCase();
    // Named by its years; a name an edit leaves alone is not re-judged (BUG-258).
    const was = editingId ? sessions.find((s) => s.id === editingId) : undefined;
    if (!was || was.name.trim().toLowerCase() !== name) {
      const why = sessionNameProblem(v.name ?? "");
      if (why) return why;
    }
    if (sessions.some((s) => s.id !== editingId && s.name.trim().toLowerCase() === name)) {
      return `There is already a session called ${v.name}.`;
    }
    if (v.start_date && v.end_date && v.end_date <= v.start_date) {
      return "The end date must be after the start date.";
    }
    return null;
  };

  return (
    <div className="w-full space-y-4">
      {/* The system resolves "the current session" to a single row, so two rows
          flagged active is a real misconfiguration, not a cosmetic one. */}
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <p className="text-sm font-medium text-amber-800">
          Please enter session details carefully. Only one session is the active session: marking
          another one active takes the mark off the old one.
        </p>
      </div>

      <AcademicList<AcademicYear>
        qkey="academic-years"
        title="Academic Sessions"
        addLabel="Add Session"
        layout="inline"
        list={() => api.academicYears()}
        create={(body) => api.createAcademicYear(body)}
        remove={(id) => api.deleteAcademicYear(id)}
        nouns={{ one: "session", many: "sessions" }}
        // Enrolments RESTRICT the delete (the server answers 409 "in use");
        // otherwise students lose their session and its teaching assignments go.
        deleteConsequence="Each session is deleted permanently, and its teaching assignments with it; students filed under it are left without a session. A session students are enrolled in is refused and kept."
        update={(id, body) => api.updateAcademicYear(id, body)}
        validate={validate}
        fields={FIELDS}
        columns={COLUMNS}
      />
    </div>
  );
}
