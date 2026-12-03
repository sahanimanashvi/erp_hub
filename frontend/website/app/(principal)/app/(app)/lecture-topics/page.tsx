"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  {
    "key": "date",
    "label": "Date",
    "type": "date",
    "required": true
  },
  {
    "key": "klass",
    "label": "Class"
  },
  {
    "key": "subject",
    "label": "Subject",
    "required": true
  },
  {
    "key": "topic",
    "label": "Topic Covered",
    "required": true
  },
  {
    "key": "teacher",
    "label": "Teacher"
  }
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["klass",  "subject",  "teacher"]} module="lecture-topics" title="Topics Taught" subtitle="Topic covered each period for syllabus tracking." addLabel="Add Topic" fields={FIELDS} columns={["date", "klass", "subject", "topic"]} />
  );
}
