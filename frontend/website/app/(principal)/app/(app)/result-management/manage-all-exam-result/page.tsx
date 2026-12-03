"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ExamFilterCard, SORT_BY } from "@principal/components/ExamFilterCard";
import { AllMarksSheet } from "@principal/components/AllMarksSheet";
import { SubjectMarksSheet } from "@principal/components/SubjectMarksSheet";
import { MarksUpload } from "@principal/components/MarksUpload";
import { usePermissions } from "@principal/lib/permissions";

/**
 * The one page where an exam's marks are entered, corrected and uploaded
 * (Principal BUG-104, BUG-107). Subject on "All subjects" opens the whole exam
 * on one sheet; one subject opens that paper's sheet with absent and remarks,
 * as Manage Exam Result had. Marks from Excel (template, upload, check, save)
 * sits above the sheet. Anyone who cannot enter marks sees the sheets
 * read-only and no upload. Manage Exam Result, Add Exam Result and Upload
 * Marks from Excel redirect here; View All Exam Result stays the read-only
 * report.
 */
function MarksWork({ examId, sectionId, sessionId, subject, sortBy, canEdit }: {
  examId: string; sectionId: string; sessionId: string; subject: string; sortBy: string; canEdit: boolean;
}) {
  // Same key and fetch as the filter card's exam list, so this is a cache hit.
  const examsQ = useQuery({
    queryKey: ["exams", sectionId, sessionId],
    queryFn: () => api.formalExams({ section_id: sectionId, academic_year_id: sessionId || undefined }),
    enabled: !!sectionId,
  });
  const examName = examsQ.data?.items.find((e) => e.id === examId)?.name ?? "";
  return (
    <div className="space-y-5">
      {canEdit && <MarksUpload examId={examId} examName={examName} />}
      {subject
        ? <SubjectMarksSheet examId={examId} subjectValue={subject} sortBy={sortBy} readOnly={!canEdit} />
        : <AllMarksSheet examId={examId} sortBy={sortBy} readOnly={!canEdit} />}
    </div>
  );
}

export default function ManageAllExamResultPage() {
  const canEdit = usePermissions().can("exams.edit");
  return (
    <ExamFilterCard
      heading="Enter Marks"
      cardTitle="Exam Result"
      note={canEdit ? undefined : "[View only]"}
      fields={[
        { kind: "select", key: "session", label: "Session", source: "sessions", required: true },
        { kind: "select", key: "class", label: "Class", source: "classes", required: true },
        { kind: "select", key: "section", label: "Section", source: "sections", required: true },
        { kind: "select", key: "exam", label: "Exam", source: "exams", required: true },
        { kind: "select", key: "subject", label: "Subject", source: "subjects", placeholder: "All subjects" },
        { kind: "select", key: "sortBy", label: "Sort By", options: SORT_BY, required: true, default: "Name" },
      ]}
    >
      {({ values, ready }) =>
        ready ? (
          <MarksWork
            examId={String(values.exam ?? "")}
            sectionId={String(values.section ?? "")}
            sessionId={String(values.session ?? "")}
            subject={String(values.subject ?? "")}
            sortBy={String(values.sortBy ?? "Name")}
            canEdit={canEdit}
          />
        ) : (
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <p className="px-4 py-10 text-center text-sm text-slate-400">
              Choose a session, class, section and exam to open its marks; pick a subject to work on one paper.
            </p>
          </section>
        )
      }
    </ExamFilterCard>
  );
}
