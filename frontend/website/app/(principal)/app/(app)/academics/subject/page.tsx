"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Subject } from "@skolar/api";
import { AcademicList, type CrudField, type CrudColumn } from "@principal/components/AcademicList";
import { SearchSelect } from "@principal/components/SearchSelect";
import { useInstitutionType } from "@principal/lib/plan-modules";

const fmtDate = (d?: string | null) => {
  if (!d) return "—";
  const t = new Date(d);
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const num = (v?: number | null) => (v == null ? "—" : String(v));

const COUNTS = Array.from({ length: 21 }, (_, i) => ({ value: String(i), label: String(i) }));

const FIELDS: CrudField[] = [
  { key: "name", label: "Name", required: true, placeholder: "e.g. Mathematics" },
  { key: "code", label: "Subject Code", required: true, placeholder: "e.g. 002" },
  { key: "sort_order", label: "Order", type: "number", placeholder: "0", default: 0 },
  { key: "total_marks", label: "Total Marks", type: "number", placeholder: "e.g. 100" },
  { key: "passing_marks", label: "Passing Marks", type: "number", placeholder: "e.g. 35" },
  { key: "is_elective", label: "Elective", type: "checkbox" },
  { key: "is_enabled", label: "Enabled", type: "checkbox", default: true },
];

export default function Page() {
  const [sessionId, setSessionId] = useState("");
  const [classId, setClassId] = useState("");
  const [yearId, setYearId] = useState("");

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  // Scoped to the chosen session: classes belong to one, so an unscoped list
  // offered last year's Class 1 alongside this year's under the same label,
  // and picking the wrong one filed the subject against the wrong session.
  const classesQ = useQuery({
    queryKey: ["classes", sessionId],
    queryFn: () => api.classes(sessionId || undefined),
  });
  // Class (Year/Semester) is the per-year row from Add Class Details, so the
  // third picker only has options once a class is chosen.
  const detailsQ = useQuery({
    queryKey: ["class-details", classId, sessionId],
    queryFn: () => api.classDetails(classId, sessionId || undefined),
    enabled: !!classId,
  });

  const sessions = yearsQ.data?.items ?? [];
  const classes = classesQ.data?.items ?? [];
  const years = detailsQ.data ?? [];
  // Year/Semester is how a college divides a programme. A school's class is one
  // year, so the picker showed a college idea on a school's form; it appears for
  // a college, or for a class that has year details set up on Add Class Details.
  const college = useInstitutionType() === "college";
  const showYears = college || years.length > 0;
  const sessionName = useMemo(() => new Map(sessions.map((y) => [y.id, y.name])), [sessions]);
  const classNameById = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);

  // Which session and class a subject belongs to, on the row itself. Without
  // them a subject added under the wrong scope looked identical to one added
  // under the right scope — right up until the list was filtered and it was
  // nowhere to be found.
  const COLUMNS: CrudColumn<Subject>[] = [
    { key: "sort_order", label: "Order", render: (r) => String(r.sort_order ?? 0) },
    { key: "name", label: "Name" },
    { key: "academic_year_id", label: "Session", render: (r) => (r.academic_year_id ? sessionName.get(r.academic_year_id) ?? "—" : "—") },
    { key: "class_id", label: "Class", render: (r) => (r.class_id ? classNameById.get(r.class_id) ?? "—" : "All classes") },
    { key: "created_at", label: "Create Date", render: (r) => fmtDate(r.created_at) },
    { key: "code", label: "Subject Code" },
    { key: "total_marks", label: "Total Marks", render: (r) => num(r.total_marks) },
    { key: "passing_marks", label: "Passing Marks", render: (r) => num(r.passing_marks) },
    { key: "is_elective", label: "Elective", render: (r) => (r.is_elective ? "Yes" : "—") },
    { key: "is_enabled", label: "Enabled", render: (r) => (r.is_enabled === false ? "No" : "Yes") },
  ];

  const scope = useMemo(
    () => ({
      ...(sessionId ? { academic_year_id: sessionId } : {}),
      ...(classId ? { class_id: classId } : {}),
      ...(yearId ? { class_year_detail_id: yearId } : {}),
    }),
    [sessionId, classId, yearId],
  );

  return (
    <AcademicList<Subject>
      // The scope is part of the cache key, so switching class refetches rather
      // than showing the previous class's subjects.
      qkey={["subjects", sessionId, classId, yearId]}
      title="Subjects"
      addLabel="Add New Subject"
      filtersTitle="Search Subject"
      // The search bar IS the new subject's scope, so an empty bar used to
      // file it under no session at all — it disappeared the moment a session
      // was picked, which read as the add having silently failed.
      addDisabledReason={sessionId ? undefined : "Pick a session above to add a subject to it"}
      paginate
      filters={
        <div className={`grid gap-4 sm:grid-cols-2 ${showYears ? "lg:grid-cols-3" : ""}`}>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Session</label>
            <SearchSelect
              value={sessionId}
              onChange={(v) => { setSessionId(v); setClassId(""); setYearId(""); }}
              options={sessions.map((s) => ({ value: s.id, label: s.is_current ? `${s.name} (current)` : s.name }))}
              placeholder="Select…"
              emptyText="No session matches"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Class</label>
            <SearchSelect
              value={classId}
              onChange={(v) => { setClassId(v); setYearId(""); }}
              options={sessionId ? classes.map((c) => ({ value: c.id, label: c.name })) : []}
              disabled={!sessionId}
              placeholder={sessionId ? "Select…" : "Pick a session first"}
              emptyText={sessionId ? "This session has no classes yet — add them under Class Details" : "Pick a session first"}
            />
          </div>
          {showYears && <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">{college ? "Year / Semester" : "Class year"}</label>
            <SearchSelect
              value={yearId}
              onChange={setYearId}
              options={years.map((y) => ({ value: y.id, label: y.name || `Year ${y.year_no}` }))}
              disabled={!classId}
              placeholder={classId ? "Select…" : "Pick a class first"}
              emptyText="No year configured — add it under Classes & Sections"
            />
          </div>}
        </div>
      }
      list={() => api.subjects(scope)}
      // A subject added while a class is filtered belongs to that class — the
      // search bar is the scope, so the form does not ask for it twice.
      create={(body) => api.createSubject({ ...body, ...scope } as { name: string; code: string })}
      remove={(id) => api.deleteSubject(id)}
      nouns={{ one: "subject", many: "subjects" }}
      // Timetable periods and teaching assignments for it CASCADE; homework,
      // exam papers, online exams and online classes keep their rows (SET NULL).
      deleteConsequence="Each subject is deleted permanently, with its timetable periods and teaching assignments. Homework, exam papers, online exams and online classes that used it are kept but no longer name a subject. This cannot be undone."
      update={(id, body) => api.updateSubject(id, body)}
      fields={FIELDS}
      columns={COLUMNS}
    />
  );
}
