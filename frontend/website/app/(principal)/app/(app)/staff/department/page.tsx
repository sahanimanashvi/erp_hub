"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  { key: "name", label: "Name", required: true, placeholder: "e.g. Education, Administration" },
  // No Address: a department is part of the school, at the school's address
  // (sheet round 9, BUG-74). A stored address is kept - an edit merges.
  { key: "description", label: "Description", type: "textarea" },
  { key: "enabled", label: "Status", type: "select", options: ["Enabled", "Disabled"] },
];

export default function DepartmentPage() {
  return (
    <RecordsModule
      module="departments"
      title="Departments"
      subtitle="The master list of departments staff are grouped under - saved to the school."
      // Staff are filed under a department by its name, so two with one name
      // cannot be told apart anywhere they are picked (HR-005).
      uniqueBy="name"
      addLabel="Add Department"
      fields={FIELDS}
      columns={["name", "enabled"]}
      // A short master list nobody looks up by when it was made (sheet round 9, BUG-75).
      dateFilter={false}
    />
  );
}
