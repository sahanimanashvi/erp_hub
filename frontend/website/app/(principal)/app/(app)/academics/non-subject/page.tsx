"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  { key: "name", label: "Area name", required: true, placeholder: "e.g. Discipline, Sports, Cleanliness" },
  { key: "category", label: "Category", type: "select", options: ["Discipline", "Sports", "Conduct", "Co-Curricular", "Other"] },
  { key: "max_grade", label: "Grade scale", placeholder: "e.g. A–E" },
  { key: "description", label: "Description", type: "textarea" },
];

export default function Page() {
  return (
    <RecordsModule
      module="non-subjects"
      title="Co-Scholastic Areas"
      addLabel="Add Area"
      fields={FIELDS}
      columns={["name", "category", "max_grade"]}
    />
  );
}
