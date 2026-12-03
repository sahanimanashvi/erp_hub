"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { ruleTime } from "@principal/lib/attendance-rules";

/**
 * Attendance Rules. A rule names who it is for, the time it turns on (late after
 * 09:15, early out before 15:30) and what happens past it: Mark Late, or Block
 * attendance (the day counts as Absent). Late / Early Management reads these
 * when it records a staff member's arrival or departure (lib/attendance-rules).
 *
 * The time used to be typed into a free-text Value or the Notes, which nothing
 * could act on (Principal BUG-59); rules saved that way still show their time.
 */
const FIELDS: Field[] = [
  { key: "rule", label: "Rule", required: true, placeholder: "e.g. Staff late arrival" },
  { key: "appliesTo", label: "Applies To", type: "select", options: ["Students", "Employees", "Both"], required: true },
  { key: "kind", label: "Rule Type", type: "select", options: ["Late arrival", "Early departure"], required: true },
  { key: "time", label: "Late after / early before", type: "time", required: true },
  { key: "action", label: "Action", type: "select", options: ["Mark Late", "Block attendance"], required: true },
  { key: "notes", label: "Notes", type: "textarea", placeholder: "Optional details" },
];

export default function Page() {
  return (
    <RecordsModule
      module="attendance-settings"
      title="Attendance Rules"
      subtitle="When an arrival counts as late (or a departure as early), and what happens then. Late Arrivals & Early Leaves applies these."
      addLabel="Add Rule"
      fields={FIELDS}
      columns={["rule", "appliesTo", "kind", "time", "action"]}
      cell={(r, key) => (key === "time" ? ruleTime(r.data) || "—" : undefined)}
      dateFilter={false}
    />
  );
}
