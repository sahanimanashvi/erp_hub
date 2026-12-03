"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  {
    "key": "name",
    "label": "Activity",
    "required": true
  },
  {
    "key": "category",
    "label": "Category",
    "type": "select",
    "options": [
      "Club",
      "Sports",
      "Music",
      "Dance",
      "Art",
      "Drama",
      "Debate",
      "Other"
    ]
  },
  {
    "key": "schedule",
    "label": "Schedule"
  },
  {
    "key": "incharge",
    "label": "In-charge"
  }
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["incharge"]} module="activities" title="Activities" addLabel="Add Activity" fields={FIELDS} columns={["name", "category", "schedule", "incharge"]} />
  );
}
