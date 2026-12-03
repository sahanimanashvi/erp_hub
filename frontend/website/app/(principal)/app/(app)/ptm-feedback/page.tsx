"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  {
    "key": "parent",
    "label": "Parent",
    "required": true
  },
  {
    "key": "teacher",
    "label": "Teacher",
    "required": true
  },
  {
    "key": "rating",
    "label": "Rating (1-5)",
    "type": "number",
    "min": 1,
    "max": 5,
    "integer": true,
    "required": true
  },
  {
    "key": "comment",
    "label": "Comment",
    "type": "textarea"
  }
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["teacher",  "rating"]} module="ptm-feedback" title="PTM Feedback" addLabel="Add Feedback" fields={FIELDS} columns={["parent", "teacher", "rating"]} />
  );
}
