"use client";

import { ExamFilterCard, SORT_BY } from "@principal/components/ExamFilterCard";
import { NonSubjectResultCard } from "@principal/components/NonSubjectResult";
import { usePermissions } from "@principal/lib/permissions";

/**
 * Co-scholastic grades for a section and term. It took over View NonSubject
 * Result (the same filters and table, read-only): anyone who cannot enter
 * grades sees them view-only here, with Sort By, Export and Print either way
 * (Principal BUG-108, BUG-109).
 */
export default function ManageNonSubjectResultPage() {
  const canEdit = usePermissions().can("exams.edit");
  return (
    <ExamFilterCard
      heading="Co-Scholastic Grades"
      cardTitle="NonSubject Exam Result"
      note={canEdit ? undefined : "[View only]"}
      fields={[
        { kind: "select", key: "session", label: "Session", source: "sessions", required: true },
        { kind: "select", key: "class", label: "Class", source: "classes", required: true },
        { kind: "select", key: "section", label: "Section", source: "sections", required: true },
        { kind: "select", key: "term", label: "Term", source: "terms", required: true },
        { kind: "select", key: "sortBy", label: "Sort By", options: SORT_BY, required: true, default: "Name" },
      ]}
    >
      {({ values, ready }) =>
        ready ? (
          <NonSubjectResultCard
            mode={canEdit ? "manage" : "view"}
            sectionId={String(values.section ?? "")}
            term={String(values.term ?? "")}
            sortBy={String(values.sortBy ?? "Name")}
          />
        ) : (
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <p className="px-4 py-10 text-center text-sm text-slate-400">
              Choose a session, class, section and term to {canEdit ? "record" : "see"} co-scholastic grades.
            </p>
          </section>
        )
      }
    </ExamFilterCard>
  );
}
