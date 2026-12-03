"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  { key: "class_name", label: "Class", required: true, placeholder: "e.g. Class 10" },
  { key: "subject", label: "Subject", required: true, placeholder: "e.g. Mathematics" },
  { key: "unit", label: "Unit / Chapter", required: true, placeholder: "e.g. Unit 1 — Algebra" },
  { key: "description", label: "Topics covered", type: "textarea" },
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["class_name",  "subject"]}
      module="syllabus"
      title="Syllabus"
      addLabel="Add Unit"
      fields={FIELDS}
      columns={["class_name", "subject", "unit"]}
    />
  );
}
