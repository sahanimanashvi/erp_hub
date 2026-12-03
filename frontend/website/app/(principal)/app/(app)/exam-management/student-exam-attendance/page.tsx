"use client";

import { ExamFilterCard } from "@principal/components/ExamFilterCard";
import { ExamAttendanceSheetView } from "@principal/components/ExamAttendanceSheet";
import { usePermissions } from "@principal/lib/permissions";

/**
 * Student Exam Attendance: the hall register, marked paper by paper. It took
 * over View Exam Attendance (the same filters and table, read-only); anyone
 * who cannot mark attendance sees it read-only here (Principal BUG-98).
 */
export default function StudentExamAttendancePage() {
  const canEdit = usePermissions().can("exams.edit");
  return (
    <ExamFilterCard
      heading="Student Exam Attendance"
      cardTitle="Exam Attendance"
      note={canEdit ? "[Mark each candidate present or absent, paper by paper]" : "[View only]"}
      fields={[
        { kind: "select", key: "session", label: "Session", source: "sessions", required: true },
        { kind: "select", key: "class", label: "Class", source: "classes", required: true },
        { kind: "select", key: "section", label: "Section", source: "sections", required: true },
        { kind: "select", key: "exam", label: "Exam", source: "exams", required: true },
      ]}
    >
      {({ values }) => <ExamAttendanceSheetView examId={String(values.exam ?? "")} sectionId={String(values.section ?? "")} readOnly={!canEdit} />}
    </ExamFilterCard>
  );
}
