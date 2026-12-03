"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  { key: "class_name", label: "Class", required: true, placeholder: "e.g. Class 10" },
  { key: "subject", label: "Subject", required: true, placeholder: "e.g. Mathematics" },
  { key: "unit", label: "Unit / Chapter", required: true, placeholder: "e.g. Unit 1 — Algebra" },
  { key: "status", label: "Status", type: "select", options: ["Planned", "In Progress", "Completed"] },
  { key: "completed_on", label: "Completed on", type: "date" },
  { key: "remarks", label: "Remarks", type: "textarea" },
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["class_name",  "subject"]}
      module="syllabus-progress"
      title="Syllabus Progress"
      addLabel="Add Progress"
      fields={FIELDS}
      columns={["class_name", "subject", "unit", "status"]}
      extraKpis={(rows) => {
        const done = rows.filter((r) => r.data.status === "Completed").length;
        const inprog = rows.filter((r) => r.data.status === "In Progress").length;
        return [{ label: "Completed", value: done }, { label: "In Progress", value: inprog }];
      }}
    />
  );
}
